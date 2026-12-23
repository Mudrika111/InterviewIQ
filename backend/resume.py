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
]


def pdf_to_text(data: bytes) -> str:
    reader = PdfReader(io.BytesIO(data))
    pages = [(page.extract_text() or "") for page in reader.pages[:6]]
    text = "\n".join(pages)
    return re.sub(r"[ \t]+", " ", text).strip()


def keyword_profile(text: str) -> dict:
    lowered = text.lower()
    skills = [s for s in SKILL_VOCAB if re.search(rf"(?<![a-z]){re.escape(s)}(?![a-z])", lowered)]
    return {"summary": "", "skills": skills, "projects": [], "experience": [], "education": "",
            "parsed_by": "keywords"}


SYSTEM = ("You extract structured data from resumes. Only use information present in the resume text. "
          "Never invent skills, projects or employers.")


async def build_profile(text: str) -> dict:
    fallback = keyword_profile(text)
    data = await llm.chat_json(SYSTEM, (
        "Extract this resume into JSON with keys: summary (1 sentence), skills (list of strings, "
        "technical skills only), projects (list of {name, description (1 sentence), tech (list)}), "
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
