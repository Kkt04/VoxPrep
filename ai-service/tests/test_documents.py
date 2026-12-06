import io
import json
import zipfile

import httpx

from app.services.llm.groq_service import GroqService
from app.services.workspace.documents import contact_details, extract_docx_text, extract_profile, redact_contacts

RESUME = """Priya Sharma
Bengaluru | priya.sharma@example.com | +91 98765 43210 | linkedin.com/in/priya-s | github.com/priyas

Summary
Backend engineer who builds reliable Python services and enjoys data-heavy problems.

Education
B.Tech in Computer Science, National Institute of Technology Trichy, 2019 - 2023

Experience
Software Engineer, Acme Corp (2023 - present): built FastAPI services on PostgreSQL and Docker
Backend Intern, Beta Labs (Summer 2022): wrote REST API endpoints in Node.js

Projects
Realtime chat app with React and Redis pub/sub

Certifications
AWS Certified Cloud Practitioner

Languages
English, Hindi

Interests
Chess, trekking
"""


def _docx(paragraphs):
    body = "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paragraphs)
    xml = f'<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("word/document.xml", xml)
    return buf.getvalue()


def test_docx_text_extraction():
    assert extract_docx_text(_docx(["Jane Doe", "Python developer"])) == "Jane Doe\nPython developer"


def test_contacts_and_redaction():
    c = contact_details(RESUME)
    assert c["email"] == "priya.sharma@example.com"
    assert c["phone"].replace(" ", "") == "+919876543210"
    assert c["linkedin_url"] == "https://linkedin.com/in/priya-s" and c["github_url"] == "https://github.com/priyas"
    red = redact_contacts(RESUME)
    assert "priya.sharma@example.com" not in red and "98765" not in red and "github.com" not in red
    assert "2019 - 2023" in red  # years are not phone numbers


def test_heuristic_profile_extraction():
    p = extract_profile(RESUME, use_llm=False)
    assert p["extraction_mode"] == "heuristic"
    assert p["full_name"] == "Priya Sharma"
    assert p["graduation_year"] == 2023
    assert "National Institute of Technology Trichy" in p["university"]
    assert p["education"].lower().startswith("b.tech")
    assert "Python" in p["programming_languages"] and "FastAPI" in p["frameworks"]
    assert any("Intern" in x for x in p["internships"])
    assert p["certifications"] == ["AWS Certified Cloud Practitioner"]
    assert set(p["spoken_languages"]) == {"English", "Hindi"}
    assert p["location"] == ""  # never guessed by the heuristic


def test_llm_profile_receives_redacted_text_only(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "k")
    monkeypatch.setenv("GROQ_MODEL", "openai/gpt-oss-120b")
    seen = []
    out = {"full_name": "Priya Sharma", "location": "Bengaluru", "headline": "", "summary": "", "education": "B.Tech CS",
           "university": "NIT Trichy", "graduation_year": 2023, "years_experience": None, "programming_languages": ["Python"],
           "frameworks": ["FastAPI"], "skills": ["PostgreSQL"], "spoken_languages": ["English"], "experience": [],
           "internships": [], "projects": [], "certifications": [], "achievements": [], "interests": []}

    def handler(req):
        seen.append(json.loads(req.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(out)}}]})

    monkeypatch.setattr(GroqService, "default_transport", httpx.MockTransport(handler))
    p = extract_profile(RESUME)
    assert p["extraction_mode"].startswith("llm:groq")
    assert p["location"] == "Bengaluru" and p["email"] == "priya.sharma@example.com"
    sent = json.dumps(seen)
    assert "priya.sharma@example.com" not in sent and "98765" not in sent and "github.com/priyas" not in sent
    assert seen[0]["response_format"]["type"] == "json_schema"
    # LLM left certifications empty -> heuristic value kept
    assert p["certifications"] == ["AWS Certified Cloud Practitioner"]


def test_resume_endpoint_accepts_docx(client, auth):
    files = {"file": ("cv.docx", _docx(RESUME.splitlines()), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")}
    r = client.post("/v1/text/resume", files=files, headers=auth)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["profile"]["email"] == "priya.sharma@example.com"
    assert "priya.sharma@example.com" not in j["summary"]


def test_document_endpoint(client, auth):
    r = client.post("/v1/text/document", files={"file": ("jd.txt", b"Backend role needing Python and Docker.", "text/plain")}, headers=auth)
    assert r.status_code == 200 and "Python" in r.json()["text"]
    bad = client.post("/v1/text/document", files={"file": ("jd.docx", b"not a zip", "application/octet-stream")}, headers=auth)
    assert bad.status_code == 422


def test_interviewer_plan_probes_jd_gaps():
    from app.services.interviewer.engine import heuristic_plan

    cand = {"target_role": "Backend Engineer", "skills": ["Python"], "job": {"title": "Platform Engineer", "required_skills": ["Python", "Kubernetes"], "missing_skills": ["Kubernetes"]}}
    topics = heuristic_plan(cand, {"interview_type": "technical", "difficulty": "intermediate", "duration_minutes": 15})
    tech = [t for t in topics if t["kind"] == "technical"]
    assert tech[0]["title"] == "Kubernetes" and tech[0]["source"] == "jd"
    assert "not shown on your resume" in tech[0]["grounded_in"]
