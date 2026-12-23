"""ATS (Applicant Tracking System) check: how well a resume matches a job description.

Two parts:
  * deterministic checks that always run (keyword overlap, sections, contact info, length, numbers),
    so the score is stable and explainable;
  * an AI review (when a key is set) that understands synonyms and context, and writes specific advice.
The final score blends the two, so it never swings wildly between runs.
"""
import re
from collections import Counter

from . import llm
from .resume import ALIASES, SKILL_VOCAB, find_skills, has_skill

STOPWORDS = set("""
a about above across after again against all also am an and any are as at be because been before being below
between both but by can could did do does doing down during each etc few for from further get had has have having
he her here hers him his how i if in into is it its itself just know like make many may me more most must my no nor
not now of off on once only or other our ours out over own per plus same she should so some such than that the their
them then there these they this those through to too under until up us very via was we well were what when where
which while who whom why will with within without would you your yours able ability across work working works job
role team teams candidate candidates looking seeking join company opportunity years year experience experienced
strong good great excellent knowledge understanding skills skill required requirements preferred responsibilities
responsible including include includes using use used new related relevant across environment based least plus
bonus nice familiarity familiar proficiency proficient demonstrated proven hands etc ensure help develop
design build building write writing deploy deploying scalable services service tests testing maintain support
collaborate communication communicate solutions solution products product systems system develop developing
customer customers business people
""".split())

SECTIONS = {
    "experience": r"\b(experience|employment|work history|internships?)\b",
    "education": r"\b(education|academic|qualifications?|degree|b\.?tech|b\.?e\.?|bachelor|master)\b",
    "skills": r"\b(skills|technical skills|technologies|tech stack|competencies)\b",
    "projects": r"\b(projects?|portfolio)\b",
}


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", text.lower())


def jd_keywords(jd: str, limit: int = 25) -> list[str]:
    """Important terms in the JD: known skills first, then other repeated / technical-looking words."""
    found = find_skills(jd)
    known = {*SKILL_VOCAB, *(a for names in ALIASES.values() for a in names)}
    counts: Counter = Counter()
    forms: dict[str, set[str]] = {}
    for raw in re.findall(r"[A-Za-z][A-Za-z0-9+#.\-]{2,}", jd):
        raw = raw.strip(".-")
        counts[raw.lower()] += 1
        forms.setdefault(raw.lower(), set()).add(raw)

    def is_requirement(w: str, n: int) -> bool:
        if len(w) < 3 or w in STOPWORDS or w in known or any(w in f or f in w for f in found):
            return False
        if re.search(r"[+#]", w) or w.endswith(".js"):
            return True
        if n < 2 or "." in w:  # "e.g", "acme.com"
            return False
        # Repeated but only ever written "Acme": a company name or a heading, not a requirement.
        return not all(f.istitle() for f in forms[w])

    return (found + [w for w, n in counts.most_common() if is_requirement(w, n)])[:limit]


def _has_phone(text: str) -> bool:
    # Date ranges such as "2019 - 2023" must not pass as phone numbers.
    text = re.sub(r"\b(?:19|20)\d\d[ \t]*[-\u2013\u2014][ \t]*(?:19|20)\d\d\b", "|", text)
    return any(10 <= len(re.sub(r"\D", "", m)) <= 15
               for m in re.findall(r"\+?\(?\d[\d \t\-().]{8,}\d", text))


def heuristic_check(resume_text: str, jd: str) -> dict:
    resume = _norm(resume_text)
    keywords = jd_keywords(jd)
    matched = [k for k in keywords if has_skill(k, resume_text)]
    missing = [k for k in keywords if k not in matched]
    keyword_pct = round(100 * len(matched) / len(keywords)) if keywords else 50

    sections = {name: bool(re.search(rx, resume)) for name, rx in SECTIONS.items()}
    words = len(resume.split())
    has_email = bool(re.search(r"[\w.+-]+@[\w-]+\.[\w.]+", resume_text))
    has_phone = _has_phone(resume_text)
    numbers = len(re.findall(r"\b\d+(\.\d+)?\s?(%|x|\+|k|users|ms|hrs?|hours|days)", resume))

    format_pct = round(
        25 * sum(sections.values()) / len(sections)
        + 25 * (has_email and has_phone) + 10 * (has_email != has_phone)
        + 25 * (1 if 300 <= words <= 1100 else 0.5 if 150 <= words <= 1600 else 0)
        + 25 * min(numbers, 4) / 4
    )
    format_pct = min(format_pct, 100)

    issues = []
    for name, ok in sections.items():
        if not ok:
            issues.append(f"Add a clearly titled \"{name.title()}\" section; ATS parsers look for standard headings.")
    if not has_email or not has_phone:
        issues.append("Put your email and phone number in plain text at the top.")
    if words < 300:
        issues.append(f"Your resume is short ({words} words). Describe your projects and impact in more detail.")
    elif words > 1100:
        issues.append(f"Your resume is long ({words} words). Trim it to 1-2 pages of the most relevant work.")
    if numbers < 2:
        issues.append("Quantify achievements (e.g. \"reduced load time by 40%\", \"served 2k users\").")

    return {
        "keyword_match": keyword_pct,
        "formatting": format_pct,
        "matched_keywords": matched,
        "missing_keywords": missing,
        "sections": sections,
        "word_count": words,
        "issues": issues,
    }


SYSTEM = """You are an expert ATS (Applicant Tracking System) and senior technical recruiter.
You compare a resume against a job description exactly the way an ATS plus a human screener would.
Be honest and calibrated: 85+ = excellent match likely to be shortlisted, 70-84 = good, 50-69 = partial, below 50 = weak.
Only use facts present in the resume. Never invent experience the candidate does not have.
Never advise the candidate to claim a tool, project change or experience they do not have. For a missing skill,
suggest learning it and adding a small real project that uses it, or surfacing it only if they have actually used it.
Treat synonyms and equivalent technologies sensibly (e.g. "Postgres" = "PostgreSQL", "JS" = "JavaScript")."""

SCHEMA = """Return JSON:
{
 "score": int 0-100 (overall ATS match),
 "breakdown": {"keywords": int 0-100, "skills": int 0-100, "experience": int 0-100, "education": int 0-100, "formatting": int 0-100},
 "summary": "2-3 sentences, second person: how well this resume fits this job and the main gap",
 "matched_keywords": ["important JD terms the resume clearly covers (max 15)"],
 "missing_keywords": ["important JD terms/skills absent from the resume, most important first (max 12)"],
 "strengths": ["2-4 short strings"],
 "improvements": ["4-6 specific, actionable edits, each naming what to add or change and where"],
 "bullet_rewrites": [{"before": "an existing weak line from the resume", "after": "a stronger, keyword-rich, quantified version that stays truthful"}] (2-3 items)
}"""


def _clamp(v, default: int = 0) -> int:
    try:
        return max(0, min(100, round(float(v))))
    except (TypeError, ValueError):
        return default


def _verdict(score: int) -> str:
    if score >= 85:
        return "Excellent match"
    if score >= 70:
        return "Good match"
    if score >= 50:
        return "Partial match"
    return "Weak match"


def _strs(v, n: int) -> list[str]:
    return [str(x).strip() for x in v if str(x).strip()][:n] if isinstance(v, list) else []


async def check(resume_text: str, jd: str) -> dict:
    h = heuristic_check(resume_text, jd)
    result = {
        "score": round(0.7 * h["keyword_match"] + 0.3 * h["formatting"]),
        "breakdown": {"keywords": h["keyword_match"], "formatting": h["formatting"]},
        "summary": (f"Your resume covers {len(h['matched_keywords'])} of the {len(h['matched_keywords']) + len(h['missing_keywords'])} "
                    "key terms found in this job description."
                    + (" Adding the missing ones (where they are true for you) will raise your match." if h["missing_keywords"] else "")),
        "matched_keywords": h["matched_keywords"],
        "missing_keywords": h["missing_keywords"],
        "strengths": [],
        "improvements": h["issues"] or ["Mirror the job description's wording for skills you genuinely have."],
        "bullet_rewrites": [],
        "checks": {"sections": h["sections"], "word_count": h["word_count"], "keyword_match": h["keyword_match"]},
        "analysed_by": "keywords",
    }
    if not llm.is_available():
        result["verdict"] = _verdict(result["score"])
        return result

    data = await llm.chat_json(SYSTEM, (
        f"JOB DESCRIPTION:\n{jd[:6000]}\n\nRESUME:\n{resume_text[:12000]}\n\n"
        f"Automated checks (for reference): exact keyword match {h['keyword_match']}%, "
        f"sections found {h['sections']}, word count {h['word_count']}.\n\n{SCHEMA}"
    ))
    if isinstance(data, dict) and data.get("score") is not None:
        bd = data.get("breakdown") if isinstance(data.get("breakdown"), dict) else {}
        breakdown = {k: _clamp(bd.get(k), h["formatting"] if k == "formatting" else h["keyword_match"])
                     for k in ("keywords", "skills", "experience", "education", "formatting")}
        # Blend the AI's judgement with the exact-match checks for a stable, explainable score.
        score = round(0.75 * _clamp(data["score"]) + 0.15 * h["keyword_match"] + 0.10 * h["formatting"])
        rewrites = [{"before": str(r.get("before", ""))[:300], "after": str(r.get("after", ""))[:300]}
                    for r in (data.get("bullet_rewrites") or []) if isinstance(r, dict) and r.get("after")][:3]
        result.update({
            "score": score,
            "breakdown": breakdown,
            "summary": str(data.get("summary", ""))[:800] or result["summary"],
            "matched_keywords": _strs(data.get("matched_keywords"), 15) or h["matched_keywords"],
            "missing_keywords": _strs(data.get("missing_keywords"), 12) or h["missing_keywords"],
            "strengths": _strs(data.get("strengths"), 4),
            "improvements": _strs(data.get("improvements"), 6) or result["improvements"],
            "bullet_rewrites": rewrites,
            "analysed_by": f"{llm.provider_name()}:{llm.model_name()}",
        })
    result["verdict"] = _verdict(result["score"])
    return result
