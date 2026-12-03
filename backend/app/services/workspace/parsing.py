"""Resume text extraction and deterministic skill / JD matching utilities."""
import io
import os
import re
from pypdf import PdfReader

SKILL_CATALOG = [
    "Python", "TypeScript", "JavaScript", "Java", "Go", "Rust", "C++", "SQL",
    "FastAPI", "Django", "Flask", "Next.js", "React", "Node.js", "Tailwind CSS",
    "PostgreSQL", "MySQL", "Redis", "MongoDB", "SQLAlchemy", "Alembic",
    "Docker", "Kubernetes", "AWS", "GCP", "Azure", "CI/CD", "Terraform",
    "PyTorch", "TensorFlow", "Scikit-learn", "Hugging Face", "Whisper", "Vosk",
    "ASR", "NLP", "LLM", "RAG", "LangChain", "Signal Processing", "Audio Analysis",
    "WebRTC", "REST API", "GraphQL", "gRPC", "Microservices", "System Design",
    "Distributed Systems", "Testing", "Pytest", "Playwright", "Observability",
]


def extract_resume_text(raw: bytes, filename: str) -> str:
    ext = os.path.splitext(filename or "")[1].lower()
    if ext == ".pdf":
        reader = PdfReader(io.BytesIO(raw))
        pages = [p.extract_text() or "" for p in reader.pages]
        text = "\n".join(pages).strip()
        if not text:
            raise ValueError("PDF contains no extractable text.")
        return text
    if ext in (".txt", ".md"):
        try:
            text = raw.decode("utf-8").strip()
        except UnicodeDecodeError:
            text = raw.decode("latin-1", errors="ignore").strip()
        if not text:
            raise ValueError("Resume file is empty.")
        return text
    raise ValueError(f"Unsupported resume file type '{ext}'. Allowed: .pdf, .txt, .md")


def extract_skills_from_text(text: str) -> list[str]:
    lowered = text or ""
    found = []
    for skill in SKILL_CATALOG:
        escaped = re.escape(skill)
        pattern = rf"(?<![A-Za-z0-9]){escaped}(?![A-Za-z0-9])"
        if re.search(pattern, lowered, flags=re.IGNORECASE):
            found.append(skill)
    return found


def summarize_text(text: str, max_chars: int = 420) -> str:
    cleaned = re.sub(r"\s+", " ", (text or "")).strip()
    if len(cleaned) <= max_chars:
        return cleaned
    return cleaned[: max_chars - 3].rstrip() + "..."


def analyze_jd_heuristic(jd_text: str, resume_skills: list[str]) -> dict:
    """Deterministic fallback JD skill & gap analysis when Groq is not configured."""
    jd_skills = extract_skills_from_text(jd_text)
    resume_lower = {s.lower() for s in resume_skills}
    matched = [s for s in jd_skills if s.lower() in resume_lower]
    missing = [s for s in jd_skills if s.lower() not in resume_lower]
    match_score = round((len(matched) / len(jd_skills)) * 100.0, 1) if jd_skills else None

    lines = [ln.strip("-•* \t") for ln in (jd_text or "").splitlines() if len(ln.strip()) > 20]
    requirements = lines[:6]

    if jd_skills:
        summary = (
            f"Extracted {len(jd_skills)} target technical skills from the job description. "
            f"Matched {len(matched)} with your resume/profile"
            + (f"; priority gaps: {', '.join(missing[:5])}." if missing else ".")
        )
    else:
        summary = "Analyzed job description requirements. Add specific technical keywords or configure Groq for deeper extraction."

    return {
        "extracted_skills": jd_skills,
        "key_requirements": requirements,
        "matched_skills": matched,
        "missing_skills": missing,
        "match_score": match_score,
        "analysis_summary": summary,
        "analysis_mode": "heuristic_fallback",
    }
