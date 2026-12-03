"""Resume text extraction, claim extraction, and deterministic skill / JD matching utilities."""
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


def extract_resume_structure_and_claims(text: str) -> dict:
    """Extract grounded sections and verifiable claims strictly from resume text."""
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    section = "experience"
    projects: list[str] = []
    experience: list[str] = []
    education: list[str] = []
    achievements: list[str] = []
    claims: list[dict] = []

    metric_re = re.compile(r"(\d+(?:\.\d+)?\s*(?:%|x|ms|s|sec|hrs?|k|m|\+)|reduced|improved|increased|scaled|built|designed|optimized)", re.I)

    for raw_line in lines:
        clean = raw_line.lstrip("-•*0123456789. \t")
        low = clean.lower().rstrip(":")
        if low in ("projects", "key projects", "selected projects"):
            section = "project"
            continue
        if low in ("experience", "work experience", "employment"):
            section = "experience"
            continue
        if low in ("education", "academic background"):
            section = "education"
            continue
        if low in ("achievements", "awards", "certifications", "publications"):
            section = "achievement"
            continue
        if low in ("skills", "technical skills", "summary"):
            section = "skills"
            continue

        if len(clean) < 12:
            continue

        if section == "project":
            projects.append(clean)
        elif section == "experience":
            experience.append(clean)
        elif section == "education":
            education.append(clean)
        elif section == "achievement":
            achievements.append(clean)

        # Capture concrete technical or quantified claims grounded directly in this line
        techs = extract_skills_from_text(clean)
        has_metric = bool(metric_re.search(clean))
        if (section in ("project", "experience", "achievement") or has_metric or len(techs) >= 1) and len(clean) >= 20:
            impact_match = re.search(r"(\d+(?:\.\d+)?\s*(?:%|x|ms|s|users|req/s|rps|k|m))", clean, re.I)
            claims.append({
                "claim_type": section if section in ("project", "experience", "achievement", "education") else "experience",
                "title": clean[:72] + ("..." if len(clean) > 72 else ""),
                "claim_text": clean,
                "technologies": techs,
                "quantified_impact": impact_match.group(1) if impact_match else "",
            })

    # If resume was a single dense paragraph with no line breaks, split by sentences
    if not claims and text:
        for sent in re.split(r"(?<=[.!?])\s+", text.strip()):
            sent = sent.strip()
            if len(sent) >= 25:
                techs = extract_skills_from_text(sent)
                if techs or metric_re.search(sent):
                    claims.append({
                        "claim_type": "experience",
                        "title": sent[:72] + ("..." if len(sent) > 72 else ""),
                        "claim_text": sent,
                        "technologies": techs,
                        "quantified_impact": "",
                    })

    return {
        "parsed_projects": projects[:12],
        "parsed_experience": experience[:15],
        "parsed_education": education[:8],
        "parsed_achievements": achievements[:10],
        "claims": claims[:20],
    }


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
