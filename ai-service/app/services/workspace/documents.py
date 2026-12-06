"""Document text extraction (PDF / DOCX / TXT / MD) and structured extraction for resumes and job descriptions.

Privacy
  Contact details (email, phone, profile URLs) are extracted locally with regular expressions and are REDACTED
  from the text before any LLM call. The LLM only sees the redacted resume body, truncated, and is asked to leave
  a field empty rather than guess. When no LLM provider is configured (or it fails) a deterministic heuristic is
  used and the result is labelled `extraction_mode: "heuristic"`.

Job descriptions contain no candidate data; skill matching against the candidate is done in code, so resume
content is never sent to the provider for JD analysis.
"""
from __future__ import annotations

import io
import logging
import re
import zipfile
from xml.etree import ElementTree as ET

from pydantic import BaseModel, Field

from app.services.llm.providers import LLMChainFailed, chat_json_chain, evaluation_providers
from app.services.workspace.parsing import SKILL_CATALOG, extract_skills_from_text

log = logging.getLogger("voxprep.documents")

DOC_EXT = {".pdf", ".docx", ".txt", ".md"}
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
MAX_DOCX_XML = 8 * 1024 * 1024  # zip-bomb guard for word/document.xml

PROGRAMMING_LANGUAGES = {"Python", "TypeScript", "JavaScript", "Java", "Go", "Rust", "C++", "SQL", "C", "C#", "Kotlin", "Swift", "Ruby", "PHP", "Scala", "R", "Dart"}
FRAMEWORKS = {"FastAPI", "Django", "Flask", "Next.js", "React", "Node.js", "Tailwind CSS", "SQLAlchemy", "PyTorch", "TensorFlow", "Scikit-learn", "LangChain", "Hugging Face", "Express", "Spring", "Angular", "Vue", "Pytest", "Playwright"}


def extract_docx_text(raw: bytes) -> str:
    """Paragraph text from a .docx (Office Open XML) without extra dependencies."""
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile as e:
        raise ValueError("Not a valid .docx file.") from e
    try:
        info = zf.getinfo("word/document.xml")
    except KeyError as e:
        raise ValueError("Not a valid .docx file (word/document.xml missing).") from e
    if info.file_size > MAX_DOCX_XML:
        raise ValueError("The .docx document is too large to parse.")
    root = ET.fromstring(zf.read(info))
    paras: list[str] = []
    for p in root.iter(f"{_W}p"):
        parts = []
        for node in p.iter():
            if node.tag == f"{_W}t" and node.text:
                parts.append(node.text)
            elif node.tag == f"{_W}tab":
                parts.append("\t")
            elif node.tag in (f"{_W}br", f"{_W}cr"):
                parts.append("\n")
        line = "".join(parts).strip()
        if line:
            paras.append(line)
    text = "\n".join(paras).strip()
    if not text:
        raise ValueError("The .docx document contains no text.")
    return text


def extract_document_text(raw: bytes, filename: str) -> str:
    from app.services.workspace.parsing import extract_resume_text  # PDF / TXT / MD

    ext = ("." + filename.rsplit(".", 1)[-1].lower()) if "." in (filename or "") else ""
    if ext == ".docx":
        return extract_docx_text(raw)
    if ext in (".pdf", ".txt", ".md"):
        return extract_resume_text(raw, filename)
    raise ValueError(f"Unsupported file type '{ext}'. Allowed: .pdf, .docx, .txt, .md")


# ---------------------------------------------------------------- resume -> profile

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(?<![\w])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\d{3,5}[\s.-]?\d{3,5}(?:[\s.-]?\d{2,4})?(?![\w])")
LINKEDIN_RE = re.compile(r"(?:https?://)?(?:[a-z]{2,3}\.)?linkedin\.com/(?:in|pub)/[A-Za-z0-9_%-]+/?", re.I)
GITHUB_RE = re.compile(r"(?:https?://)?(?:www\.)?github\.com/[A-Za-z0-9_-]+/?", re.I)
URL_RE = re.compile(r"(?:https?://|www\.)\S+", re.I)
YEAR_RE = re.compile(r"\b(19[89]\d|20[0-4]\d)\b")

SECTION_ALIASES = {
    "education": ("education", "academic background", "academics", "qualifications"),
    "experience": ("experience", "work experience", "professional experience", "employment", "work history"),
    "internships": ("internships", "internship", "internship experience"),
    "projects": ("projects", "key projects", "selected projects", "personal projects", "academic projects"),
    "certifications": ("certifications", "certificates", "licenses", "courses", "certifications & courses"),
    "achievements": ("achievements", "awards", "honors", "honours", "accomplishments"),
    "interests": ("interests", "hobbies", "hobbies & interests", "extracurricular", "extra-curricular activities"),
    "skills": ("skills", "technical skills", "core skills", "tech stack", "key skills"),
    "languages": ("languages", "spoken languages", "languages known"),
    "summary": ("summary", "profile", "about", "about me", "objective", "career objective", "professional summary"),
}
SPOKEN_LANGUAGES = {"English", "Hindi", "Tamil", "Telugu", "Kannada", "Malayalam", "Marathi", "Bengali", "Gujarati", "Punjabi", "Urdu", "Spanish", "French", "German", "Japanese", "Mandarin", "Chinese", "Arabic", "Portuguese", "Italian", "Korean", "Russian"}
DEGREE_RE = re.compile(r"\b(B\.?\s?Tech|B\.?\s?E\.?|B\.?\s?Sc|B\.?\s?S\.?|BCA|MCA|M\.?\s?Tech|M\.?\s?Sc|M\.?\s?S\.?|MBA|Ph\.?\s?D|Bachelor[^,\n]*|Master[^,\n]*|Diploma[^,\n]*)", re.I)
UNI_RE = re.compile(r"([A-Z][\w.&'-]*(?:\s+(?:of|and|for|&|[A-Z][\w.&'-]*))*\s+(?:University|Institute|College|School|Academy|IIT|NIT|IIIT)(?:\s+of\s+[A-Z][\w-]*(?:\s+[A-Z][\w-]*)*)?|(?:IIT|NIT|IIIT|BITS)\s+[A-Z][a-z]+)")


def _section_of(line: str) -> str | None:
    low = re.sub(r"[^a-z& -]", "", line.lower()).strip()
    if len(low) > 40:
        return None
    for key, aliases in SECTION_ALIASES.items():
        if low in aliases:
            return key
    return None


def _guess_name(lines: list[str]) -> str:
    for ln in lines[:4]:
        cand = ln.strip()
        if EMAIL_RE.search(cand) or any(ch.isdigit() for ch in cand) or _section_of(cand):
            continue
        words = cand.split()
        if 2 <= len(words) <= 4 and all(w[:1].isupper() and w.replace(".", "").replace("-", "").isalpha() for w in words):
            return cand
    return ""


def contact_details(text: str) -> dict:
    email = EMAIL_RE.search(text or "")
    linkedin = LINKEDIN_RE.search(text or "")
    github = GITHUB_RE.search(text or "")
    phone = ""
    for m in PHONE_RE.finditer(text or ""):
        digits = re.sub(r"\D", "", m.group(0))
        if 10 <= len(digits) <= 13 and not YEAR_RE.fullmatch(m.group(0).strip()):
            phone = m.group(0).strip()
            break

    def url(m):
        if not m:
            return ""
        u = m.group(0).rstrip("/.,)")
        return u if u.lower().startswith("http") else "https://" + u

    return {
        "email": email.group(0) if email else "",
        "phone": phone,
        "linkedin_url": url(linkedin),
        "github_url": url(github),
    }


def redact_contacts(text: str) -> str:
    text = EMAIL_RE.sub("[email]", text or "")
    text = URL_RE.sub("[link]", text)
    text = LINKEDIN_RE.sub("[link]", text)
    text = GITHUB_RE.sub("[link]", text)

    def phone_sub(m: re.Match) -> str:
        digits = re.sub(r"\D", "", m.group(0))
        return "[phone]" if 10 <= len(digits) <= 13 else m.group(0)

    return PHONE_RE.sub(phone_sub, text)


def heuristic_profile(text: str) -> dict:
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    sections: dict[str, list[str]] = {k: [] for k in SECTION_ALIASES}
    current = "summary"
    for ln in lines:
        sec = _section_of(ln)
        if sec:
            current = sec
            continue
        sections[current].append(ln.lstrip("-•*▪◦· \t"))

    skills = extract_skills_from_text(text)
    edu_text = "\n".join(sections["education"])
    degree = DEGREE_RE.search(edu_text)
    uni = UNI_RE.search(edu_text) or UNI_RE.search(text or "")
    years = [int(y) for y in YEAR_RE.findall(edu_text)]
    internships = sections["internships"] + [ln for ln in sections["experience"] if re.search(r"\bintern(ship)?\b", ln, re.I)]
    spoken = [lang for lang in SPOKEN_LANGUAGES if re.search(rf"\b{lang}\b", "\n".join(sections["languages"]), re.I)]
    summary_lines = [ln for ln in sections["summary"] if not EMAIL_RE.search(ln) and len(ln) > 40]
    return {
        "full_name": _guess_name(lines),
        "location": "",
        "headline": "",
        "summary": " ".join(summary_lines)[:600],
        "education": (degree.group(0).strip() if degree else (sections["education"][0] if sections["education"] else ""))[:200],
        "university": (uni.group(0).strip() if uni else "")[:200],
        "graduation_year": max(years) if years else None,
        "years_experience": None,
        "programming_languages": [s for s in skills if s in PROGRAMMING_LANGUAGES],
        "frameworks": [s for s in skills if s in FRAMEWORKS],
        "skills": [s for s in skills if s not in PROGRAMMING_LANGUAGES and s not in FRAMEWORKS],
        "spoken_languages": spoken,
        "experience": sections["experience"][:10],
        "internships": internships[:6],
        "projects": sections["projects"][:10],
        "certifications": sections["certifications"][:10],
        "achievements": sections["achievements"][:10],
        "interests": sections["interests"][:10],
    }


class ProfileOut(BaseModel):
    full_name: str = ""
    location: str = ""
    headline: str = ""
    summary: str = ""
    education: str = ""
    university: str = ""
    graduation_year: int | None = None
    years_experience: float | None = Field(default=None, ge=0, le=60)
    programming_languages: list[str] = []
    frameworks: list[str] = []
    skills: list[str] = []
    spoken_languages: list[str] = []
    experience: list[str] = []
    internships: list[str] = []
    projects: list[str] = []
    certifications: list[str] = []
    achievements: list[str] = []
    interests: list[str] = []


def _profile_schema() -> dict:
    strs = {"type": "array", "items": {"type": "string"}}
    s = {"type": "string"}
    props = {
        "full_name": s, "location": s, "headline": s, "summary": s, "education": s, "university": s,
        "graduation_year": {"anyOf": [{"type": "integer"}, {"type": "null"}]},
        "years_experience": {"anyOf": [{"type": "number"}, {"type": "null"}]},
        **{k: strs for k in ("programming_languages", "frameworks", "skills", "spoken_languages", "experience", "internships", "projects", "certifications", "achievements", "interests")},
    }
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


PROFILE_SYSTEM = (
    "You extract a candidate profile from resume text. Use ONLY information explicitly present in the text. "
    "If a field is not stated or you are not sure, return an empty string, empty list or null: never guess or infer "
    "(for example do not guess a location from a university, or years of experience from graduation year). "
    "Contact details were replaced by [email], [phone] and [link]; ignore them. "
    "education: highest degree and major as written. headline: a short professional title only if the resume states "
    "one. experience/internships/projects: one concise line each (role or project, organisation, dates if given). "
    "Keep list items short. Return JSON only."
)


def _clean_list(xs, limit: int, max_len: int = 220) -> list[str]:
    out, seen = [], set()
    for x in xs or []:
        v = " ".join(str(x).split())[:max_len]
        if v and v.lower() not in seen:
            seen.add(v.lower())
            out.append(v)
    return out[:limit]


def extract_profile(text: str, use_llm: bool = True) -> dict:
    """Profile fields extracted from resume text. Contact fields always come from local regexes."""
    contacts = contact_details(text)
    base = heuristic_profile(text)
    mode = "heuristic"
    if use_llm and evaluation_providers():
        try:
            out, spec = chat_json_chain(
                PROFILE_SYSTEM,
                "RESUME (redacted):\n" + redact_contacts(text)[:9000],
                ProfileOut,
                json_schema=_profile_schema(),
            )
            llm = out.model_dump()
            # Keep a heuristic value only where the LLM left the field empty.
            for k, v in llm.items():
                if v not in ("", None, []):
                    base[k] = v
            mode = f"llm:{spec.label}"
        except LLMChainFailed as e:
            log.warning("profile extraction LLM failed; heuristic used: %s", str(e)[:200])
    profile = {
        **base,
        **contacts,
        "full_name": " ".join(str(base.get("full_name") or "").split())[:120],
        "location": str(base.get("location") or "")[:120],
        "headline": str(base.get("headline") or "")[:200],
        "summary": str(base.get("summary") or "")[:1500],
        "education": str(base.get("education") or "")[:200],
        "university": str(base.get("university") or "")[:200],
    }
    gy = profile.get("graduation_year")
    profile["graduation_year"] = gy if isinstance(gy, int) and 1980 <= gy <= 2045 else None
    for k, lim in (("programming_languages", 20), ("frameworks", 25), ("skills", 40), ("spoken_languages", 10), ("experience", 10), ("internships", 8), ("projects", 10), ("certifications", 12), ("achievements", 12), ("interests", 12)):
        profile[k] = _clean_list(profile.get(k), lim)
    profile["extraction_mode"] = mode
    return profile


# ---------------------------------------------------------------- job description

class JdOut(BaseModel):
    title: str = ""
    company: str = ""
    required_skills: list[str] = []
    preferred_skills: list[str] = []
    experience_required: str = ""
    responsibilities: list[str] = []
    tools: list[str] = []
    competencies: list[str] = []
    qualifications: list[str] = []
    keywords: list[str] = []
    role_expectations: str = ""
    seniority: str = ""


def _jd_schema() -> dict:
    strs = {"type": "array", "items": {"type": "string"}}
    s = {"type": "string"}
    props = {
        "title": s, "company": s, "experience_required": s, "role_expectations": s, "seniority": s,
        **{k: strs for k in ("required_skills", "preferred_skills", "responsibilities", "tools", "competencies", "qualifications", "keywords")},
    }
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


JD_SYSTEM = (
    "You extract structured requirements from a job description. Use only what the text states; leave a field empty "
    "if it is not stated. required_skills: must-have technical skills. preferred_skills: nice-to-have. tools: named "
    "tools/platforms. competencies: soft or behavioural competencies. responsibilities: concise one-line duties. "
    "experience_required: e.g. '3+ years backend'. seniority: intern, entry, mid, senior, staff, or ''. "
    "role_expectations: 1-2 sentences on what success looks like. Keep items short. Return JSON only."
)

_REQ_HDR = re.compile(r"^(requirements|required|must have|qualifications|what you('| wi)ll need|you have|minimum qualifications)", re.I)
_PREF_HDR = re.compile(r"^(preferred|nice to have|bonus|good to have|preferred qualifications|plus)", re.I)
_RESP_HDR = re.compile(r"^(responsibilities|what you('| wi)ll do|the role|your role|duties|key responsibilities)", re.I)
_EXP_RE = re.compile(r"(\d+\s*\+?\s*(?:-\s*\d+\s*)?years?[^.\n]{0,60})", re.I)


def heuristic_jd(text: str) -> dict:
    lines = [ln.strip().lstrip("-•*▪◦· \t") for ln in (text or "").splitlines() if ln.strip()]
    section = ""
    req, pref, resp = [], [], []
    for ln in lines:
        if len(ln) < 60 and _REQ_HDR.match(ln):
            section = "req"; continue
        if len(ln) < 60 and _PREF_HDR.match(ln):
            section = "pref"; continue
        if len(ln) < 60 and _RESP_HDR.match(ln):
            section = "resp"; continue
        if len(ln) < 12:
            continue
        {"req": req, "pref": pref, "resp": resp}.get(section, []).append(ln)
    pref_skills = extract_skills_from_text("\n".join(pref))
    all_skills = extract_skills_from_text(text)
    exp = _EXP_RE.search(text or "")
    return {
        "title": "",
        "company": "",
        "required_skills": [s for s in all_skills if s not in pref_skills] or all_skills,
        "preferred_skills": pref_skills,
        "experience_required": exp.group(1).strip() if exp else "",
        "responsibilities": resp[:10],
        "tools": [s for s in all_skills if s in {"Docker", "Kubernetes", "AWS", "GCP", "Azure", "Terraform", "CI/CD", "Redis", "PostgreSQL", "MySQL", "MongoDB"}],
        "competencies": [],
        "qualifications": req[:10],
        "keywords": all_skills[:20],
        "role_expectations": "",
        "seniority": "",
    }


def extract_jd(text: str, use_llm: bool = True) -> dict:
    out = heuristic_jd(text)
    mode = "heuristic"
    if use_llm and evaluation_providers():
        try:
            res, spec = chat_json_chain(JD_SYSTEM, "JOB DESCRIPTION:\n" + (text or "")[:9000], JdOut, json_schema=_jd_schema())
            out = res.model_dump()
            mode = f"llm:{spec.label}"
        except LLMChainFailed as e:
            log.warning("JD extraction LLM failed; heuristic used: %s", str(e)[:200])
    for k in ("required_skills", "preferred_skills", "responsibilities", "tools", "competencies", "qualifications", "keywords"):
        out[k] = _clean_list(out.get(k), 25, 200)
    for k, n in (("title", 180), ("company", 140), ("experience_required", 160), ("role_expectations", 600), ("seniority", 20)):
        out[k] = " ".join(str(out.get(k) or "").split())[:n]
    out["extraction_mode"] = mode
    return out


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9+#]", "", s.lower())


def match_skills(jd: dict, candidate_skills: list[str]) -> dict:
    """Deterministic match of JD skills against the candidate's skill list (no candidate data leaves the server)."""
    have = {_norm(s) for s in candidate_skills if s}
    wanted = _clean_list([*jd.get("required_skills", []), *jd.get("tools", [])], 40)
    preferred = [s for s in jd.get("preferred_skills", []) if _norm(s) not in {_norm(w) for w in wanted}]
    matched = [s for s in wanted + preferred if _norm(s) in have]
    missing_required = [s for s in wanted if _norm(s) not in have]
    missing_pref = [s for s in preferred if _norm(s) not in have]
    score = round(100.0 * sum(1 for s in wanted if _norm(s) in have) / len(wanted), 1) if wanted else None
    return {"matched_skills": matched, "missing_skills": missing_required + missing_pref, "match_score": score}


__all__ = ["DOC_EXT", "SKILL_CATALOG", "extract_document_text", "extract_profile", "extract_jd", "match_skills", "redact_contacts", "contact_details"]
