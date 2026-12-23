"""Interview orchestrator.

The backend owns the interview flow (a small state machine); the LLM is only
called for three well-defined jobs:
  1. personalise questions from the resume / job description  (1 call at start)
  2. evaluate each answer + decide the next move               (1 call per answer)
  3. write the final report summary                            (1 call at end)
Each job has a rule-based fallback, so the app works with no AI key at all.
"""
import json
import math
import random
from pathlib import Path

from . import analysis, llm

BANK = json.loads((Path(__file__).parent / "question_bank.json").read_text(encoding="utf-8"))
QUESTIONS = BANK["questions"]
ROLES = BANK["roles"]

PERSONAS = {
    "friendly": "a warm, encouraging interviewer at a fast-growing startup",
    "neutral": "a professional, neutral interviewer at a mid-size tech company",
    "strict": "a demanding senior interviewer at a top tech company who probes for depth and precision",
}

MODE_LABELS = {"technical": "technical", "behavioral": "behavioral", "mixed": "mixed technical and behavioral",
               "hr": "HR"}


def persona_text(persona: str, mode: str) -> str:
    base = PERSONAS.get(persona, PERSONAS["neutral"])
    if mode == "hr":
        style = {"friendly": "warm, encouraging", "neutral": "professional, neutral",
                 "strict": "sharp, probing"}.get(persona, "professional")
        return f"an experienced HR manager with a {style} interviewing style, running the HR round"
    return base


INTRO_QUESTION = {
    "qtype": "behavioral",
    "question": "Let's start with a quick introduction. Tell me about yourself and why you're interested in this role.",
    "key_points": ["Current background or education", "Relevant skills or projects",
                   "Why this role interests you", "Concise, about one minute"],
    "meta": {"intro": True},
    "difficulty": 1,
    "source": "bank",
    "bank_id": "intro",
}


# --------------------------------------------------------------------------- planning

def _bank_item(q: dict) -> dict:
    item = {
        "qtype": q["type"],
        "question": q["question"],
        "key_points": q.get("key_points", []),
        "meta": {},
        "difficulty": q["difficulty"],
        "source": "bank",
        "bank_id": q["id"],
    }
    if q["type"] == "coding":
        item["meta"] = {k: q[k] for k in ("function", "starter", "tests", "language") if k in q}
    return item


def _candidates(role: str, qtype: str, used: set[str]) -> list[dict]:
    return [q for q in QUESTIONS
            if q["type"] == qtype and q["id"] not in used
            and (role in q["roles"] or "any" in q["roles"])]


def _pick(role: str, qtype: str, difficulty: int, skills: list[str], used: set[str]) -> dict | None:
    pool = _candidates(role, qtype, used)
    if not pool:
        return None
    skills_l = {s.lower() for s in skills}

    def rank(q):
        skill_bonus = len(skills_l & {t.lower() for t in q.get("tags", [])})
        return abs(q["difficulty"] - difficulty) - 0.6 * skill_bonus + random.random() * 0.9

    choice = min(pool, key=rank)
    used.add(choice["id"])
    return _bank_item(choice)


def _pending(qtype: str, difficulty: int) -> dict:
    """An empty slot in the plan that the AI fills in (used when the bank has run out of questions)."""
    return {"qtype": qtype, "question": "", "key_points": [], "meta": {}, "difficulty": difficulty,
            "source": "pending", "bank_id": None}


def build_plan(role: str, mode: str, difficulty: int, n: int, include_coding: bool,
               skills: list[str], placeholders: bool = False) -> list[dict]:
    """Lay out the interview: intro, then a realistic mix that ends with HR / wrap-up questions.

    With placeholders=True (AI available) the plan always has n questions: slots the bank
    can't fill are left for the AI to write.
    """
    used: set[str] = set()
    plan: list[dict] = []
    slots = n
    if n >= 4:
        plan.append(dict(INTRO_QUESTION))
        slots -= 1

    n_hr = 0
    if mode == "technical":
        n_tech, n_beh = slots, 0
    elif mode == "behavioral":
        n_tech, n_beh = 0, slots
    elif mode == "hr":
        n_tech = 0
        n_hr = math.ceil(slots * 0.7)
        n_beh = slots - n_hr
    else:  # mixed: a full loop; long interviews close with a short HR segment
        n_hr = round(slots * 0.15) if n >= 12 else 0
        n_tech = math.ceil((slots - n_hr) * 0.6)
        n_beh = slots - n_hr - n_tech
    n_code = 0
    if include_coding and n_tech > 0:
        n_code = 2 if n >= 15 else 1
    n_tech -= n_code

    def pick_many(qtype: str, count: int) -> list[dict]:
        out = []
        for i in range(count):
            # long interviews ramp up: warm-up questions first, harder ones later
            level = difficulty if count < 6 else max(1, min(3, difficulty - 1 + (3 * i) // count))
            q = _pick(role, qtype, level, skills, used)
            if q is None and placeholders and qtype != "coding":
                q = _pending(qtype, level)
            if q:
                out.append(q)
        return out

    tech = sorted(pick_many("technical", n_tech), key=lambda q: q["difficulty"])
    beh = pick_many("behavioral", n_beh)
    hr = pick_many("hr", n_hr)
    code = pick_many("coding", n_code)
    # "Do you have any questions for us?" always closes the interview.
    hr.sort(key=lambda q: q.get("bank_id") == "hr22")

    body: list[dict] = []
    if mode == "hr":
        while hr or beh:
            for _ in range(2):
                if hr and not (len(hr) == 1 and beh):
                    body.append(hr.pop(0))
            if beh:
                body.append(beh.pop(0))
        body.extend(hr)
    else:
        while tech or beh:
            if tech:
                body.append(tech.pop(0))
            if tech:
                body.append(tech.pop(0))
            if beh:
                body.append(beh.pop(0))
        for i, c in enumerate(code):  # coding rounds spread through the middle
            body.insert(min(len(body), max(1, len(body) * (i + 1) // (len(code) + 1))), c)
        body.extend(hr)
    plan.extend(body)
    return plan


DIFFICULTY_WORDS = {1: "easy (fresher / entry level)", 2: "medium (1-3 years experience)",
                    3: "hard (senior-level depth)"}


def _ai_item(item: dict, qtype: str, difficulty: int, personalised: bool) -> dict | None:
    if not isinstance(item, dict) or not str(item.get("question", "")).strip():
        return None
    return {
        "qtype": qtype,
        "question": str(item["question"]).strip()[:500],
        "key_points": [str(k) for k in item.get("key_points", []) if str(k).strip()][:5],
        "meta": {"personalised": personalised},
        "difficulty": difficulty,
        "source": "ai",
        "bank_id": None,
    }


def _profile_text(profile: dict | None) -> str:
    if not profile:
        return "not provided"
    return json.dumps({k: profile.get(k) for k in ("summary", "skills", "projects", "experience")},
                      ensure_ascii=False)[:4000]


async def personalise(plan: list[dict], role: str, difficulty: int, profile: dict | None,
                      jd: str, persona: str = "neutral", mode: str = "mixed") -> list[dict]:
    """Have the AI write every spoken question (technical + behavioral) for this candidate.

    The intro and the coding exercise (which needs runnable test cases) stay from the bank.
    Any slot the AI fails to fill keeps its bank question, so the interview always has a full plan.
    """
    if not llm.is_available():
        return [q for q in plan if q["source"] != "pending"]
    slots = [i for i, q in enumerate(plan)
             if q["qtype"] in ("technical", "behavioral", "hr") and not q["meta"].get("intro")]
    if not slots:
        return plan
    has_context = bool(profile) or bool(jd.strip())
    wanted = [plan[i]["qtype"] for i in slots]
    data = await llm.chat_json(
        f"You are {persona_text(persona, mode)}. You design realistic, high-quality "
        "interview question sets, like a real hiring panel would.",
        f"Write {len(slots)} interview questions for a {role} candidate. Difficulty: "
        f"{DIFFICULTY_WORDS.get(difficulty, 'medium')}.\n"
        f"Produce them in exactly this order of types: {json.dumps(wanted)}.\n"
        "Rules:\n"
        "- Technical questions test core concepts a real interviewer for this role would ask, and probe "
        "understanding (why / how / trade-offs / a concrete scenario), not trivia or definitions.\n"
        "- Behavioral questions ask for a specific past situation (STAR-friendly), relevant to this role.\n"
        "- HR questions are what an HR round really asks: motivation, why this company/role, strengths and "
        "weaknesses, career goals, culture fit, handling pressure or conflict, expectations (salary, notice period, "
        "relocation), and ending with whether the candidate has questions for us.\n"
        + (f"- This is a long interview ({len(slots)} questions): structure it like a real loop, from warm-up to "
           "deep-dive to wrap-up, and go progressively deeper on the topics.\n" if len(slots) >= 10 else "")
        + ("- Ground at least half of the questions in something concrete from the resume (a named project, "
           "tool or experience) or in the job description's requirements. Quote the project/tool by name.\n"
           if has_context else "")
        + "- Cover different topics: no two questions about the same thing. Progress from warm-up to deeper.\n"
        "- Spoken style: one or two sentences each, no bullet lists, no code blocks.\n"
        f"RESUME PROFILE: {_profile_text(profile)}\nJOB DESCRIPTION: {jd[:2500] or 'not provided'}\n"
        'Return JSON: {"questions": [{"type": "technical" | "behavioral" | "hr", "question": str, '
        '"from_resume_or_jd": bool, "key_points": [3-4 short strings an ideal answer covers]}]}'
    )
    items = (data or {}).get("questions") or []
    for slot, item in zip(slots, items):
        new = _ai_item(item, plan[slot]["qtype"], difficulty,
                       has_context and bool(isinstance(item, dict) and item.get("from_resume_or_jd")))
        if new:
            plan[slot] = new
    return [q for q in plan if q["source"] != "pending"]


def _history(turns: list[dict], limit: int = 4) -> list[dict]:
    done = [t for t in turns if t.get("eval")]
    return [{"question": t["question"][:300], "answer": (t.get("answer") or "")[:400],
             "score": t["eval"].get("overall")} for t in done[-limit:]]


async def adapt_next(plan: list[dict], next_index: int, interview: dict, action: str,
                     turns: list[dict] | None = None, profile: dict | None = None) -> None:
    """Go with the flow: (re)write the upcoming question from how the conversation has actually gone.

    With AI, every next question is written live: it bridges naturally from the candidate's last answer,
    picks up on things they mentioned, and adjusts difficulty (harder / easier). The planned question is
    used as the topic guide so the interview still covers everything. Without AI, a bank question at the
    new difficulty is swapped in when the candidate is doing very well or struggling.
    """
    if next_index >= len(plan):
        return
    upcoming = plan[next_index]
    if upcoming["qtype"] == "coding" or upcoming["meta"].get("intro"):
        return
    role = interview["role"]
    target = upcoming["difficulty"] + {"harder": 1, "easier": -1}.get(action, 0)
    target = max(1, min(3, target))

    if llm.is_available():
        asked = [t["question"] for t in (turns or [])]
        remaining = [q["question"][:120] for q in plan[next_index + 1:]]
        mood = {"harder": "The candidate is doing very well: make this question noticeably more demanding "
                          "(edge cases, scale, trade-offs, design decisions).",
                "easier": "The candidate is struggling: make this question more approachable and "
                          "confidence-building, still on a useful topic."}.get(action, "Keep a similar level.")
        data = await llm.chat_json(
            f"You are {persona_text(interview['persona'], interview['mode'])}, conducting a live "
            f"{MODE_LABELS.get(interview['mode'], 'mixed')} interview for a {role} role. You speak naturally, "
            "like a real person in a conversation, not like someone reading from a list.",
            f"Question {next_index + 1} of {len(plan)}. Write the next thing you say.\n"
            f"Planned topic for this question ({upcoming['qtype']}): {upcoming['question']}\n"
            f"Conversation so far (most recent last): {json.dumps(_history(turns or [], 6), ensure_ascii=False)}\n"
            f"Candidate's skills: {json.dumps((profile or {}).get('skills', [])[:20])}\n"
            f"{mood} Difficulty: {DIFFICULTY_WORDS[target]}.\n"
            "Rules:\n"
            f"- Ask exactly ONE {upcoming['qtype']} question. You may adapt the planned topic to build on something "
            "the candidate actually said (a tool, project or decision they mentioned), as long as it stays a "
            f"{upcoming['qtype']} question that's useful to assess.\n"
            "- Start with a short, natural spoken bridge (max 15 words) from the last answer, e.g. referencing "
            "what they said. Don't praise or reveal how well they did. Don't say 'next question'.\n"
            f"- Don't repeat or rephrase anything already asked: {json.dumps(asked, ensure_ascii=False)[:3000]}\n"
            f"- Don't steal topics planned for later: {json.dumps(remaining, ensure_ascii=False)[:1500]}\n"
            '- Return JSON: {"bridge": str, "question": str, "key_points": [3-4 short strings an ideal answer covers]}'
        )
        new = _ai_item(data or {}, upcoming["qtype"], target, bool(upcoming["meta"].get("personalised")))
        if new:
            bridge = str((data or {}).get("bridge", "")).strip()
            if bridge and not new["question"].lower().startswith(bridge.lower()[:20]):
                new["question"] = f"{bridge} {new['question']}"[:600]
            new["meta"]["flow"] = True
            if action in ("harder", "easier") and target != upcoming["difficulty"]:
                new["meta"]["adapted"] = action
            plan[next_index] = new
            return

    if action not in ("harder", "easier") or target == upcoming["difficulty"]:
        return
    used = {q["bank_id"] for q in plan if q.get("bank_id")}
    pool = [q for q in _candidates(role, upcoming["qtype"], used) if q["difficulty"] == target]
    if pool:
        new = _bank_item(random.choice(pool))
        new["meta"]["adapted"] = action
        plan[next_index] = new


# --------------------------------------------------------------------------- evaluation

EVAL_SYSTEM = """You are {persona}, interviewing a candidate for a {role} position.
Evaluate the candidate's answer fairly, using this rubric (integer 1-5 each):
- correctness: technically accurate (behavioral: follows Situation-Task-Action-Result with real substance; coding: works and is sound;
  hr: honest, professional, well-judged answer an HR manager would be happy with, no red flags)
- depth: goes beyond the surface: reasoning, trade-offs, examples, edge cases
- clarity: well structured, concise, easy to follow when spoken
- relevance: actually answers the question that was asked
Calibration: 3 = acceptable for a fresher, 4 = strong, 5 = exceptional. An empty or off-topic answer is 1.
Ground every judgement in the candidate's own words. Never credit things they did not say.
Answers are speech-to-text transcripts: ignore spelling/transcription errors and missing punctuation.
Address the candidate as "you" in feedback.
If this is a follow-up, judge it together with the earlier answer it follows (given in earlier_in_this_interview).
Follow-up questions must sound like a real interviewer reacting to what was just said: reference the candidate's
own words, never ask something they already answered."""

EVAL_SCHEMA = """Return JSON:
{
 "scores": {"correctness": int, "depth": int, "clarity": int, "relevance": int},
 "evidence": "a short exact quote (max 20 words) from the answer that most influenced the score",
 "feedback": "2-3 specific, actionable sentences",
 "strengths": ["0-3 short strings"],
 "missing_points": ["0-4 short strings: important things the answer left out"],
 "model_answer": "a concise ideal answer, 3-6 sentences (for coding: the approach and complexity)",
 "star": {"situation": bool, "task": bool, "action": bool, "result": bool} or null if not behavioral,
 "action": "follow_up" | "next" | "harder" | "easier",
 "follow_up_question": "if action is follow_up: one probing question about the weakest part of the answer; else empty",
 "acknowledgement": "a short neutral spoken reaction (max 8 words) that does NOT reveal the score"
}
Choose action: "follow_up" if the answer is vague or misses something important AND a follow-up is allowed;
"harder" if the answer is strong (average >= 4); "easier" if the candidate clearly struggled (average < 2.2); else "next"."""


def _valid_eval(data: dict | None) -> dict | None:
    if not isinstance(data, dict) or not isinstance(data.get("scores"), dict):
        return None
    scores = {}
    for d in analysis.DIMENSIONS:
        try:
            scores[d] = float(max(1, min(5, round(float(data["scores"].get(d, 0))))))
        except (TypeError, ValueError):
            return None
    action = data.get("action") if data.get("action") in ("follow_up", "next", "harder", "easier") else "next"
    as_list = lambda v: [str(x) for x in v][:4] if isinstance(v, list) else []
    star = data.get("star") if isinstance(data.get("star"), dict) else None
    if star:
        star = {k: bool(star.get(k)) for k in ("situation", "task", "action", "result")}
    return {
        "scores": scores,
        "overall": round(sum(scores.values()) / 4, 2),
        "evidence": str(data.get("evidence", ""))[:300],
        "feedback": str(data.get("feedback", ""))[:1200],
        "strengths": as_list(data.get("strengths")),
        "missing_points": as_list(data.get("missing_points")),
        "model_answer": str(data.get("model_answer", ""))[:2000],
        "star": star,
        "action": action,
        "follow_up_question": str(data.get("follow_up_question", ""))[:400],
        "acknowledgement": str(data.get("acknowledgement", "") or random.choice(analysis.ACKS))[:120],
        "evaluator": f"{llm.provider_name()}:{llm.model_name()}",
    }


async def evaluate(interview: dict, turn: dict, answer: str, metrics: dict, coding: dict | None,
                   follow_up_allowed: bool, turns: list[dict] | None = None) -> dict:
    key_points = turn.get("key_points") or []
    if not answer.strip() and not (coding or {}).get("code", "").strip():
        return analysis.skipped_evaluation(key_points)

    result = None
    if llm.is_available():
        payload = {
            "question": turn["question"],
            "question_type": turn["qtype"],
            "is_follow_up": turn["kind"] == "followup",
            "follow_up_allowed": follow_up_allowed,
            "expected_key_points": key_points,
            "candidate_answer": answer[:6000],
            "speaking_metrics": {k: metrics.get(k) for k in ("word_count", "wpm", "filler_count")},
            "earlier_in_this_interview": _history([t for t in (turns or []) if t["idx"] < turn["idx"]], 3),
        }
        if coding:
            payload["code"] = coding.get("code", "")[:6000]
            payload["tests_passed"] = f"{coding.get('tests_passed', 0)}/{coding.get('tests_total', 0)}"
        system = EVAL_SYSTEM.format(persona=persona_text(interview["persona"], interview.get("mode", "mixed")),
                                    role=interview["role"])
        result = _valid_eval(await llm.chat_json(system, json.dumps(payload, ensure_ascii=False) + "\n\n" + EVAL_SCHEMA))

    if result is None:
        result = analysis.heuristic_evaluate(turn["question"], turn["qtype"], key_points, answer, metrics, coding)
    if turn["qtype"] == "behavioral" and not result.get("star"):
        result["star"] = analysis.star_analysis(answer)
    if not follow_up_allowed and result["action"] == "follow_up":
        result["action"] = "next"
    if result["action"] == "follow_up" and not result["follow_up_question"].strip():
        result["action"] = "next"
    return result


# --------------------------------------------------------------------------- report

def _verdict(score: float) -> str:
    if score >= 80:
        return "Interview-ready"
    if score >= 65:
        return "Almost there"
    if score >= 45:
        return "Developing"
    return "Needs practice"


async def build_report(interview: dict, turns: list[dict]) -> dict:
    answered = [t for t in turns if t.get("eval")]
    dims = {d: round(sum(t["eval"]["scores"][d] for t in answered) / len(answered), 2) for d in analysis.DIMENSIONS} \
        if answered else {d: 0 for d in analysis.DIMENSIONS}
    overall = round(sum(t["eval"]["overall"] for t in answered) / len(answered) * 20, 1) if answered else 0.0

    wpms = [t["metrics"]["wpm"] for t in answered if t.get("metrics", {}).get("wpm")]
    filler_totals: dict[str, int] = {}
    words = 0
    for t in answered:
        m = t.get("metrics") or {}
        words += m.get("word_count", 0)
        for f, n in (m.get("fillers") or {}).items():
            filler_totals[f] = filler_totals.get(f, 0) + n
    filler_count = sum(filler_totals.values())
    delivery = {
        "avg_wpm": round(sum(wpms) / len(wpms)) if wpms else None,
        "total_words": words,
        "filler_count": filler_count,
        "filler_rate": round(100 * filler_count / words, 1) if words else 0.0,
        "top_fillers": sorted(filler_totals.items(), key=lambda kv: -kv[1])[:5],
    }
    by_type: dict[str, list[float]] = {}
    for t in answered:
        by_type.setdefault(t["qtype"], []).append(t["eval"]["overall"] * 20)
    type_scores = {k: round(sum(v) / len(v), 1) for k, v in by_type.items()}

    behavioral = [t for t in answered if t["qtype"] == "behavioral" and t["eval"].get("star")]
    star_rate = None
    if behavioral:
        star_rate = {p: round(100 * sum(t["eval"]["star"][p] for t in behavioral) / len(behavioral))
                     for p in ("situation", "task", "action", "result")}

    report = {
        "overall_score": overall,
        "verdict": _verdict(overall),
        "dimensions": dims,
        "type_scores": type_scores,
        "delivery": delivery,
        "star_rate": star_rate,
        "questions_answered": len([t for t in answered if t["eval"]["evaluator"] != "skipped"]),
        "questions_total": len(turns),
    }
    report.update(_heuristic_summary(report, answered))

    if llm.is_available() and answered:
        digest = [{"q": t["question"][:200], "type": t["qtype"], "score": t["eval"]["overall"],
                   "missing": t["eval"]["missing_points"][:3], "feedback": t["eval"]["feedback"][:300]}
                  for t in answered]
        data = await llm.chat_json(
            "You are an interview coach writing a short, honest, encouraging debrief for a candidate.",
            f"Role: {interview['role']}. Overall score {overall}/100. Rubric averages (1-5): {dims}. "
            f"Delivery: {delivery}. Per-question results: {json.dumps(digest, ensure_ascii=False)}\n"
            'Return JSON: {"summary": "3-4 sentences, second person", "strengths": [3 short strings], '
            '"improvements": [3 specific, actionable strings], "next_steps": [3 concrete practice tasks]}'
        )
        if isinstance(data, dict) and data.get("summary"):
            for key in ("strengths", "improvements", "next_steps"):
                if isinstance(data.get(key), list) and data[key]:
                    report[key] = [str(x) for x in data[key]][:4]
            report["summary"] = str(data["summary"])[:1500]
    return report


def _heuristic_summary(report: dict, answered: list[dict]) -> dict:
    dims = report["dimensions"]
    names = {"correctness": "accuracy", "depth": "depth", "clarity": "clarity", "relevance": "relevance"}
    ranked = sorted(dims.items(), key=lambda kv: -kv[1])
    strengths = [f"Good {names[d]} (avg {v}/5)" for d, v in ranked[:2] if v >= 3]
    improvements = [f"Improve {names[d]} (avg {v}/5)" for d, v in ranked[-2:] if v < 4]
    missing = [m for t in answered for m in t["eval"].get("missing_points", [])]
    if missing:
        improvements.append("Revisit: " + "; ".join(list(dict.fromkeys(missing))[:3]))
    d = report["delivery"]
    if d["filler_rate"] > 3:
        improvements.append(f"Reduce filler words ({d['filler_rate']} per 100 words)")
    if d["avg_wpm"] and d["avg_wpm"] > 170:
        improvements.append(f"Slow down a little ({d['avg_wpm']} words/min; aim for 120–160)")
    elif d["avg_wpm"] and d["avg_wpm"] < 100:
        improvements.append(f"Speak a bit more fluently ({d['avg_wpm']} words/min; aim for 120–160)")
    summary = (f"You scored {report['overall_score']}/100 ({report['verdict'].lower()}). "
               f"Your strongest area was {names[ranked[0][0]]} and the weakest was {names[ranked[-1][0]]}. "
               "Review the model answers for the questions where you scored below 3, then retake a similar interview.")
    return {
        "summary": summary,
        "strengths": strengths or ["You completed the interview. Consistency is the first step."],
        "improvements": improvements[:4] or ["Add more concrete examples and trade-offs to every answer"],
        "next_steps": ["Re-answer your two lowest-scoring questions out loud",
                       "Prepare 3 STAR stories (a challenge, a conflict, a failure)",
                       "Take another interview at the same difficulty within 3 days"],
    }
