"""Resume parsing: PDF -> text -> structured profile (AI, with a keyword fallback)."""
import io
import re

from pypdf import PdfReader

from . import llm

SKILL_VOCAB = [
    "python", "java", "javascript", "typescript", "c++", "c#", "go", "rust", "kotlin", "swift", "php", "ruby",
    "sql", "mysql", "postgresql", "mongodb", "redis", "sqlite", "firebase",
    "react", "next.js", "angular", "vue", "html", "css", "tailwind", "node.js", "express", "django", "flask",
    "fastapi", "spring", "spring boot", ".net", "rest", "graphql",
    "docker", "kubernetes", "aws", "azure", "gcp", "linux", "git", "ci/cd", "jenkins",
    "machine learning", "deep learning", "nlp", "computer vision", "tensorflow", "pytorch", "scikit-learn",
    "pandas", "numpy", "matplotlib", "power bi", "tableau", "excel", "statistics", "data analysis",
    "data structures", "algorithms", "oop", "system design", "microservices", "android", "flutter",
    "kafka", "rabbitmq", "terraform", "ansible", "elasticsearch", "snowflake", "spark", "hadoop", "airflow",
    "keras", "opencv", "langchain", "playwright", "selenium", "bootstrap", "figma", "jira", "postman",
]

# Other ways people write the same skill. Matching any of them counts as the skill.
ALIASES = {
    "javascript": ["js", "ecmascript"], "typescript": ["ts"], "c++": ["cpp"], "c#": ["csharp"], "go": ["golang"],
    "postgresql": ["postgres"], "mongodb": ["mongo"], "kubernetes": ["k8s"], "sql": ["mysql", "postgresql", "sqlite"],
    "react": ["reactjs", "react.js"], "next.js": ["nextjs"], "vue": ["vuejs", "vue.js"], "angular": ["angularjs"],
    "node.js": ["nodejs", "node"], "express": ["expressjs", "express.js"], "html": ["html5"], "css": ["css3"],
    "tailwind": ["tailwindcss"], ".net": ["dotnet"], "rest": ["restful", "rest api", "rest apis"],
    "spring": ["spring boot", "spring framework", "spring mvc"], "spring boot": ["springboot"],
    "aws": ["amazon web services"], "gcp": ["google cloud"], "ci/cd": ["ci cd", "ci-cd", "cicd", "continuous integration"],
    "machine learning": ["ml"], "nlp": ["natural language processing"], "scikit-learn": ["sklearn", "scikit learn"],
    "power bi": ["powerbi"], "excel": ["ms excel", "microsoft excel"], "spark": ["pyspark", "apache spark"],
    "oop": ["object oriented programming", "object-oriented programming", "object oriented", "object-oriented"],
    "data structures": ["dsa"], "algorithms": ["dsa"], "microservices": ["microservice"],
}

# Skills that are also everyday English words ("go the extra mile"). Their plain name only counts when it is
# written like a skill: capitalised and next to a list separator, a linking word or a technical noun.
AMBIGUOUS = {"go": "Go", "rest": "REST", "express": "Express", "excel": "Excel", "swift": "Swift", "rust": "Rust",
             "spring": "Spring", "react": "React", "spark": "Spark"}
_TECH_NOUN = (r"(?:developers?|engineers?|programming|language|framework|library|apis?|services?|backend|"
              r"microservices|native|hooks|spreadsheets?|macros|streaming)")


def _has_term(term: str, lowered: str) -> bool:
    # "." before the term is excluded so that "js" does not match inside "node.js".
    return re.search(rf"(?<![a-z0-9.]){re.escape(term)}(?![a-z0-9+#])", lowered) is not None


def _has_ambiguous(name: str, text: str) -> bool:
    n = re.escape(name)
    if name.isupper():
        return re.search(rf"\b{n}\b", text) is not None
    word = rf"\b{n}\b(?!-|[ \t]+to\b|[ \t]+(?:19|20)\d\d)"
    any_case = rf"\b(?i:{n})\b"
    return any(re.search(p, text, re.MULTILINE) for p in (
        rf"[,/(|&][ \t]*{word}",
        rf"\b(?:in|with|using|and|or|like|of|know)[ \t]+{word}",
        rf"{word}[ \t]*[,/)|&]",
        rf"{word}[ \t]+(?:(?:and|or)[ \t]+[A-Z]|(?i:{_TECH_NOUN})\b)",
        rf"(?:^|:)\W*{word}\W*$",            # alone on its line, or "Tools: Excel"
        rf"[,/|][ \t]*{any_case}[ \t]*(?:[,/|]|$)",  # an item inside a list, in any case
    ))


def has_skill(skill: str, text: str) -> bool:
    """Does the text (in its original case) mention this skill, under any of its usual names?"""
    skill = skill.lower()
    lowered = re.sub(r"\s+", " ", text.lower())
    if any(_has_term(a, lowered) for a in ALIASES.get(skill, [])):
        return True
    if skill in AMBIGUOUS:
        return _has_ambiguous(AMBIGUOUS[skill], text)
    return _has_term(skill, lowered)


def find_skills(text: str) -> list[str]:
    return [s for s in SKILL_VOCAB if has_skill(s, text)]


def pdf_to_text(data: bytes) -> str:
    reader = PdfReader(io.BytesIO(data))
    pages = [(page.extract_text() or "") for page in reader.pages[:6]]
    text = "\n".join(pages)
    return re.sub(r"[ \t]+", " ", text).strip()


def keyword_profile(text: str) -> dict:
    return {"summary": "", "skills": find_skills(text), "projects": [], "experience": [], "education": "",
            "parsed_by": "keywords"}


SYSTEM = ("You extract structured data from resumes. Only use information present in the resume text. "
          "Never invent skills, projects or employers.")


async def build_profile(text: str) -> dict:
    fallback = keyword_profile(text)
    data = await llm.chat_json(SYSTEM, (
        "Extract this resume into JSON with keys: summary (1 sentence), skills (list of strings, "
        "technical skills only), projects (every project listed, list of {name, description (1 sentence), tech (list)}), "
        "experience (list of {title, org, duration}), education (string).\n\nRESUME:\n" + text[:12000]
    ))
    if not data or not isinstance(data.get("skills"), list):
        return fallback
    profile = {
        "summary": str(data.get("summary", ""))[:300],
        "skills": [str(s) for s in data.get("skills", [])][:40],
        "projects": [p for p in data.get("projects", []) if isinstance(p, dict)][:8],
        "experience": [e for e in data.get("experience", []) if isinstance(e, dict)][:8],
        "education": str(data.get("education", ""))[:300],
        "parsed_by": "ai",
    }
    if not profile["skills"]:
        profile["skills"] = fallback["skills"]
    return profile
