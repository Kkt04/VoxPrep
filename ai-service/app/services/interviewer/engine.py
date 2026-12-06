"""Conversational AI interviewer: interview plan, next turn and final report. Pure functions, no database.

Two engines share one contract:
- "groq":      the LLM reasons over the candidate's context and answers (validated JSON output)
- "heuristic": a deterministic, rule-based interviewer used when Groq is not configured or fails

Whichever engine runs, the guards in guards.py are applied afterwards, and the decision about *what happens
next* (follow up, move on, close) is made here deterministically from the analysis, the topic's follow-up
budget and the remaining time. The LLM proposes; this module disposes.
"""
from __future__ import annotations

import logging
import re

from pydantic import BaseModel, Field

from app.services.interviewer import guards as G
from app.services.llm.groq_service import GroqService, LLMUnavailable
from app.services.workspace.parsing import extract_skills_from_text

log = logging.getLogger("voxprep.interviewer")

INTERVIEWER_NAME = "Ava"
TYPE_LABELS = {
    "hr": "HR",
    "technical": "technical",
    "behavioral": "behavioral",
    "project": "project deep-dive",
    "mixed": "mixed-format",
}
LEVELS = {"beginner": 1, "intermediate": 2, "advanced": 3}

REPEAT_RE = re.compile(
    r"\b(repeat|say (that|it) again|come again|didn'?t (catch|hear|get) (that|it|the question)|"
    r"rephrase|one more time|pardon)\b",
    re.IGNORECASE,
)
SKIP_RE = re.compile(r"^\s*(i (really )?(don'?t|do not) know|no idea|pass|skip|next question|i'?m not sure)\b[\s.!,]*$", re.IGNORECASE)

ACKS = [
    "Thanks for walking me through that.",
    "Okay, got it.",
    "Thank you, that's useful context.",
    "Alright, thanks.",
    "I appreciate the detail.",
    "Understood.",
]
TRANSITIONS = ["Let's switch gears.", "Let's move to something different.", "Next, I'd like to talk about {title}.", "Let's turn to {title}."]

GENERIC_PROBES = {
    "trade-offs": "what trade-offs did you weigh, and why did you choose this approach over the alternatives?",
    "measurable outcome": "how did you measure whether it actually worked?",
    "measurable impact": "how did you measure whether it actually worked?",
    "measurable result": "what was the measurable result?",
    "your role": "which part of that were you personally responsible for?",
    "architecture": "how were the main components structured, and how did data flow between them?",
    "situation": "could you set the scene a little — what was the context?",
    "task": "what exactly were you responsible for?",
    "action": "what specific steps did you take yourself?",
    "result": "how did it turn out, and what did you learn from it?",
    "concrete example": "can you give me a specific example from your own work?",
    "problem context": "what problem were you trying to solve in the first place?",
    "motivation": "what is drawing you to that?",
    "reflection": "looking back, what would you do differently?",
}
FALLBACK_PROBES = [
    "can you walk me through a specific example of that?",
    "what was the hardest part of that, and how did you handle it?",
    "what would you change if you had to do it again?",
    "how would that approach hold up at ten times the scale?",
]

BEHAVIORAL_BANK = [
    ("Teamwork and conflict", "Tell me about a time you disagreed with a teammate about a technical decision. How did you handle it?"),
    ("Handling failure", "Describe a situation where something you built or planned didn't go as expected. What happened, and what did you do?"),
    ("Ownership under pressure", "Tell me about a time you had a tight deadline. How did you prioritise, and what was the outcome?"),
    ("Learning quickly", "Give me an example of a time you had to learn a new technology or domain quickly. How did you approach it?"),
    ("Leadership and influence", "Tell me about a time you influenced a decision without having formal authority."),
]
HR_BANK = [
    ("Introduction", "To start, could you give me a short introduction — your background and what you're working on right now?"),
    ("Motivation for the role", "What draws you to a {role} role, and why now?"),
    ("Strengths", "What would you say is your strongest professional skill, and where have you used it recently?"),
    ("Growth areas", "What is one area you're actively working to improve, and what are you doing about it?"),
    ("Career goals", "Where would you like your career to be in the next two to three years?"),
]


# ---------------------------------------------------------------------------------------------------------------
# Context helpers
# ---------------------------------------------------------------------------------------------------------------

def _first_name(name: str) -> str:
    n = (name or "").strip().split()
    return n[0] if n else "there"


def _excerpt(text: str, n: int = 90) -> str:
    t = G.norm_ws(text).strip(" -•*·")
    return t if len(t) <= n else t[: n - 1].rsplit(" ", 1)[0] + "…"


def _corpus(c: dict) -> str:
    parts: list[str] = [c.get("target_role", ""), c.get("education", ""), c.get("goals", ""), c.get("resume_summary", "")]
    for k in ("skills", "projects", "experience", "achievements", "interests", "focus_skills", "weak_topics", "education_items"):
        parts += [str(x) for x in (c.get(k) or [])]
    for cl in c.get("claims") or []:
        parts += [str(cl.get("title", "")), str(cl.get("claim_text", "")), " ".join(cl.get("technologies") or [])]
    parts.append(c.get("resume_text", "")[:8000])
    job = c.get("job") or {}
    parts += [str(job.get("title", "")), str(job.get("company", ""))]
    for k in ("required_skills", "preferred_skills", "responsibilities", "competencies", "tools", "missing_skills"):
        parts += [str(x) for x in (job.get(k) or [])]
    return "\n".join(p for p in parts if p)


def _topic(id_: str, title: str, kind: str, grounded_in: str, source: str, question: str, expected: list[str],
           max_followups: int, variants: dict[str, str] | None = None) -> dict:
    return {
        "id": id_,
        "title": title[:120],
        "kind": kind,
        "grounded_in": grounded_in[:240],
        "source": source,
        "opening_question": question,
        "variants": variants or {},
        "expected_concepts": list(dict.fromkeys(e for e in expected if e))[:8],
        "max_followups": max_followups,
    }


def _skill_variants(skill: str) -> dict[str, str]:
    return {
        "1": f"How would you explain {skill} to a teammate who hasn't used it before, and where have you used it yourself?",
        "2": f"Tell me about a real situation where you used {skill}. What problem did it solve, and what trade-offs did you run into?",
        "3": f"Suppose something you built with {skill} suddenly had to handle ten times the load. What would break first, and how would you redesign it?",
    }


def _bank_question(bank: list[dict], skill: str, level: int, used: set[str]) -> dict | None:
    want = {1: "easy", 2: "intermediate", 3: "hard"}[level]
    s = skill.lower()
    scored = []
    for q in bank or []:
        text = str(q.get("question_text") or "").strip()
        if not text or text.lower() in used:
            continue
        tags = {str(t).lower() for t in (q.get("tags") or [])} | {str(q.get("topic") or "").lower()}
        if s in tags or any(s in t for t in tags):
            scored.append((1 if q.get("difficulty") == want else 0, q))
    if not scored:
        return None
    scored.sort(key=lambda x: x[0], reverse=True)
    return scored[0][1]


# ---------------------------------------------------------------------------------------------------------------
# Plan
# ---------------------------------------------------------------------------------------------------------------

def _n_topics(duration_minutes: int) -> int:
    return max(2, min(10, round(duration_minutes / 3.5)))


def heuristic_plan(c: dict, cfg: dict, bank: list[dict] | None = None) -> list[dict]:
    """Deterministic topic list built strictly from the candidate's real context."""
    itype = cfg.get("interview_type", "mixed")
    level = LEVELS.get(cfg.get("difficulty", "intermediate"), 2)
    n = _n_topics(int(cfg.get("duration_minutes", 15)))
    fu = 2 if level >= 2 else 1
    role = c.get("target_role") or "software engineering"
    used: set[str] = set()

    project_topics: list[dict] = []
    for i, cl in enumerate(c.get("claims") or []):
        text = str(cl.get("claim_text") or "").strip()
        if not text:
            continue
        title = str(cl.get("title") or "").strip() or _excerpt(text, 60)
        techs = [str(t) for t in (cl.get("technologies") or [])]
        kind_label = "internship" if str(cl.get("claim_type")) == "experience" else "project"
        if kind_label == "internship":
            q = f"I noticed this on your resume: {_excerpt(title, 70)}. What was the biggest technical challenge you faced there, and how did you approach it?"
        else:
            q = f"I'd like to start with {_excerpt(title, 70)}, from your resume. Can you walk me through how it works and what your role was?"
        project_topics.append(_topic(
            f"claim-{i}", title, "project", f"Resume {kind_label}: {_excerpt(text, 160)}", "resume", q,
            techs + ["architecture", "your role", "trade-offs", "measurable outcome"], fu,
        ))
    for i, p in enumerate(c.get("projects") or []):
        p = str(p).strip()
        if len(p) < 8 or any(G.grounded_in_context(p[:60], t["grounded_in"]) for t in project_topics):
            continue
        project_topics.append(_topic(
            f"project-{i}", _excerpt(p, 60), "project", f"Resume project: {_excerpt(p, 160)}", "resume",
            f"Your resume mentions {_excerpt(p, 70)}. Can you walk me through its architecture and the decisions you made?",
            extract_skills_from_text(p) + ["architecture", "trade-offs", "measurable outcome"], fu,
        ))
    for i, e in enumerate(c.get("experience") or []):
        e = str(e).strip()
        if len(e) < 8:
            continue
        project_topics.append(_topic(
            f"exp-{i}", _excerpt(e, 60), "experience", f"Resume experience: {_excerpt(e, 160)}", "resume",
            f"Let's talk about your experience: {_excerpt(e, 70)}. What was the most difficult problem you worked on there?",
            extract_skills_from_text(e) + ["problem context", "your role", "result"], fu,
        ))

    # Technical topics: selected focus skills first, then weak topics from previous interviews, then resume skills.
    skill_order: list[tuple[str, str, str]] = []
    job = c.get("job") or {}
    job_label = job.get("title") or "the target job"
    for s in c.get("focus_skills") or []:
        skill_order.append((str(s), f"Focus skill you selected: {s}", "focus"))
    # Target job: skills it requires that the resume/profile does not show come first (gap probing), then the rest.
    for s in (job.get("missing_skills") or [])[:4]:
        skill_order.append((str(s), f"Required for {job_label}; not shown on your resume: {s}", "jd"))
    for s in [*(job.get("required_skills") or []), *(job.get("tools") or [])][:6]:
        skill_order.append((str(s), f"Required for {job_label}: {s}", "jd"))
    for s in c.get("weak_topics") or []:
        skill_order.append((str(s), f"Weaker area in your previous interviews: {s}", "history"))
    for s in c.get("interests") or []:
        skill_order.append((str(s), f"Area of interest you listed: {s}", "profile"))
    for s in c.get("skills") or []:
        skill_order.append((str(s), f"Skill on your resume/profile: {s}", "resume"))
    tech_topics: list[dict] = []
    seen_skills: set[str] = set()
    for skill, why, source in skill_order:
        k = skill.strip().lower()
        if not k or k in seen_skills:
            continue
        seen_skills.add(k)
        bq = _bank_question(bank or [], skill, level, used)
        if bq:
            used.add(str(bq["question_text"]).lower())
            tech_topics.append(_topic(
                f"skill-{len(tech_topics)}", skill, "technical", why, source, str(bq["question_text"]),
                [str(p) for p in (bq.get("expected_points") or [])] or [skill, "trade-offs", "concrete example"], fu,
            ))
        else:
            v = _skill_variants(skill)
            tech_topics.append(_topic(f"skill-{len(tech_topics)}", skill, "technical", why, source, v[str(level)],
                                      [skill, "trade-offs", "concrete example"], fu, v))
    role_tech = _topic("role-tech", f"{role} fundamentals", "technical", f"Target role: {role}", "role",
                       f"Which technical skill do you rely on most as a {role}, and can you describe a problem you solved with it?",
                       ["concrete example", "trade-offs"], fu)
    if not tech_topics:
        tech_topics.append(role_tech)

    behavioral = [
        _topic(f"beh-{i}", t, "behavioral", f"Behavioral competency: {t.lower()}", "competency", q,
               ["situation", "task", "action", "result"], 1)
        for i, (t, q) in enumerate(BEHAVIORAL_BANK)
    ]
    hr = []
    for i, (t, q) in enumerate(HR_BANK):
        if t == "Career goals" and c.get("goals"):
            hr.append(_topic(f"hr-{i}", t, "hr", f"Career goals on your profile: {_excerpt(c['goals'], 120)}", "profile",
                             f"Your profile mentions your goal: \"{_excerpt(c['goals'], 110)}\". What is drawing you in that direction?",
                             ["motivation", "concrete example"], 1))
        else:
            # The opener is a warm-up: no follow-ups, nothing to "miss".
            hr.append(_topic(f"hr-{i}", t, "hr" if i else "intro", "Standard HR competency" if i else "Interview opener", "competency",
                             q.format(role=role), ["concrete example", "motivation"] if i else [], 1 if i else 0))

    if itype == "technical":
        pools = [tech_topics, project_topics]
    elif itype == "project":
        pools = [project_topics, tech_topics]
    elif itype == "behavioral":
        pools = [behavioral, hr[1:]]
    elif itype == "hr":
        pools = [hr, behavioral]
    else:  # mixed: opener, then alternate project / technical / behavioral
        pools = [[hr[0]], project_topics, tech_topics, behavioral]

    out: list[dict] = []
    if itype == "mixed":
        out.append(hr[0])
        rest = [p[:] for p in pools[1:]]
        while len(out) < n and any(rest):
            for p in rest:
                if p and len(out) < n:
                    out.append(p.pop(0))
    else:
        for p in pools:
            for t in p:
                if len(out) >= n:
                    break
                out.append(t)
    # A sparse profile can leave the plan short of its time budget: pad with role-level, then
    # behavioral and HR topics (each still labelled with what it is grounded in).
    if len(out) < n:
        if itype in ("behavioral", "hr"):
            padding = behavioral + hr[1:] + [role_tech]
        else:
            padding = [role_tech] + behavioral + hr[1:]
        for t in padding:
            if len(out) >= n:
                break
            if all(t["opening_question"] != x["opening_question"] for x in out):
                out.append(t)
    # Dedupe by opening question
    final: list[dict] = []
    for t in out:
        if not G.is_repeat(t["opening_question"], [x["opening_question"] for x in final], 0.85):
            final.append(t)
    return final[:n]


class _LlmTopic(BaseModel):
    title: str
    kind: str = "technical"
    grounded_in: str
    source: str = "role"
    opening_question: str
    expected_concepts: list[str] = []


class _LlmPlan(BaseModel):
    topics: list[_LlmTopic]


def _llm_plan(c: dict, cfg: dict, n: int) -> list[dict]:
    system = (
        "You are a senior interviewer preparing a personalised spoken interview. Build an ordered list of topics. "
        "Each topic has ONE short opening question (max 35 words) suitable for speaking aloud. "
        "Ground every resume-based topic in a specific item from CANDIDATE CONTEXT and copy that item's words into "
        "'grounded_in'. Set 'source' to one of: resume, profile, focus, history, role, competency. "
        "Only say things like 'I noticed you built X' when X is literally in the context. Never invent projects, "
        "employers, metrics or skills. Use 'role' or 'competency' source for general questions. "
        "If a TARGET JOB is given, cover its required skills and responsibilities: probe skills listed as GAPS "
        "(required by the job, not on the resume) without assuming the candidate has them, and use source 'jd' with "
        "the requirement copied into 'grounded_in'. "
        "kind is one of: intro, project, experience, technical, behavioral, hr. "
        'Schema: {"topics":[{"title":str,"kind":str,"grounded_in":str,"source":str,"opening_question":str,"expected_concepts":[str]}]}'
    )
    claims = "\n".join(f"- [{x.get('claim_type', '')}] {x.get('title', '')}: {x.get('claim_text', '')} (tech: {', '.join(x.get('technologies') or [])})"
                       for x in (c.get("claims") or [])[:10])
    user = (
        f"INTERVIEW: type={cfg.get('interview_type')} difficulty={cfg.get('difficulty')} duration={cfg.get('duration_minutes')}min "
        f"topics_needed={n}\nTARGET ROLE: {c.get('target_role')}\n"
        f"FOCUS SKILLS (chosen by candidate): {', '.join(c.get('focus_skills') or []) or 'none'}\n"
        f"AREAS OF INTEREST: {', '.join(c.get('interests') or []) or 'none'}\n"
        f"WEAK TOPICS FROM PREVIOUS INTERVIEWS: {', '.join(c.get('weak_topics') or []) or 'none'}\n\n"
        f"CANDIDATE CONTEXT\nSkills: {', '.join(c.get('skills') or [])}\n"
        f"Projects: {' | '.join(str(p) for p in (c.get('projects') or [])[:8])}\n"
        f"Experience: {' | '.join(str(p) for p in (c.get('experience') or [])[:8])}\n"
        f"Education: {c.get('education', '')} {' | '.join(str(p) for p in (c.get('education_items') or [])[:3])}\n"
        f"Goals: {c.get('goals', '')}\nClaims:\n{claims}\n\nResume summary: {c.get('resume_summary', '')[:1500]}"
    )
    job = c.get("job") or {}
    if job:
        user += (
            f"\n\nTARGET JOB: {job.get('title', '')}{(' at ' + job['company']) if job.get('company') else ''}\n"
            f"Required skills: {', '.join(job.get('required_skills') or [])}\n"
            f"Preferred skills: {', '.join(job.get('preferred_skills') or [])}\n"
            f"Responsibilities: {' | '.join((job.get('responsibilities') or [])[:6])}\n"
            f"Competencies: {', '.join(job.get('competencies') or [])}\n"
            f"Experience required: {job.get('experience_required', '')}\n"
            f"GAPS (required by the job, not on the resume): {', '.join(job.get('missing_skills') or []) or 'none'}"
        )
    res = GroqService(timeout=20.0, max_retries=2).chat_json(system, user, _LlmPlan)
    corpus = _corpus(c)
    fu = 2 if LEVELS.get(cfg.get("difficulty", "intermediate"), 2) >= 2 else 1
    out: list[dict] = []
    for i, t in enumerate(res.topics):
        q = G.norm_ws(t.opening_question)
        if not q or len(q) > 400:
            continue
        source = t.source if t.source in {"resume", "profile", "focus", "history", "role", "competency", "jd"} else "role"
        if source in {"resume", "profile", "focus", "history", "jd"} and not G.grounded_in_context(t.grounded_in, corpus):
            source = "role"  # claimed grounding that isn't in the context
        if source in {"role", "competency"} and G.CLAIMS_BACKGROUND.search(q):
            continue  # asserts a background fact it cannot back up
        kind = t.kind if t.kind in {"intro", "project", "experience", "technical", "behavioral", "hr"} else "technical"
        out.append(_topic(f"llm-{i}", t.title or _excerpt(q, 50), kind, t.grounded_in or f"Target role: {c.get('target_role')}",
                          source, q, [str(x) for x in t.expected_concepts][:8], 1 if kind in {"hr", "intro", "behavioral"} else fu))
    final: list[dict] = []
    for t in out:
        if not G.is_repeat(t["opening_question"], [x["opening_question"] for x in final]):
            final.append(t)
    return final[:n]


def build_plan(candidate: dict, cfg: dict, question_bank: list[dict] | None = None) -> dict:
    n = _n_topics(int(cfg.get("duration_minutes", 15)))
    mode, model, note = "heuristic", "rule-based-interviewer-v1", "Rule-based interviewer: no LLM is configured, so questions come from your resume, profile and the question bank."
    topics: list[dict] = []
    if GroqService.is_configured():
        try:
            topics = _llm_plan(candidate, cfg, n)
            if len(topics) >= 2:
                mode, model, note = "groq", GroqService.active_model_id(), ""
                # Top up from the deterministic plan if the LLM returned too few valid topics.
                if len(topics) < n:
                    for t in heuristic_plan(candidate, cfg, question_bank):
                        if len(topics) >= n:
                            break
                        if not G.is_repeat(t["opening_question"], [x["opening_question"] for x in topics]):
                            topics.append(t)
            else:
                topics = []
        except LLMUnavailable as e:
            log.warning("interviewer plan fell back to heuristic: %s", e)
            note = f"The LLM was unavailable ({e}); using the rule-based interviewer."
    if not topics:
        topics = heuristic_plan(candidate, cfg, question_bank)
    for i, t in enumerate(topics):
        t["id"] = f"t{i + 1}"
    first = _first_name(candidate.get("name", ""))
    itype = TYPE_LABELS.get(cfg.get("interview_type", "mixed"), "mixed-format")
    role = candidate.get("target_role") or "your target role"
    return {
        "topics": topics,
        "greeting": f"Hi {first}, thanks for joining. I'm {INTERVIEWER_NAME}, VoxPrep's AI interviewer.",
        "format_explanation": (
            f"This is a {itype} interview for a {role} position, and we have about {int(cfg.get('duration_minutes', 15))} minutes. "
            "I'll ask one question at a time and may follow up on what you say. Take your time, and if you'd like me "
            "to repeat a question, just ask."
        ),
        "closing": f"That's all the questions I have for today. Thank you, {first} — I enjoyed the conversation. Your detailed report will be ready in a moment.",
        "mode": mode,
        "model_identifier": model,
        "note": note,
    }


# ---------------------------------------------------------------------------------------------------------------
# Next turn
# ---------------------------------------------------------------------------------------------------------------

REASONING_MARKERS = re.compile(
    r"\b(because|so that|therefore|trade-?offs?|instead of|rather than|compared|measured|benchmark|decided|"
    r"chose|approach|the reason|which meant|as a result|if .{1,40} then|alternatively|bottleneck|root cause)\b",
    re.IGNORECASE,
)
FILLERS = re.compile(r"\b(um+|uh+|erm|you know|like,|sort of|kind of|basically|actually)\b", re.IGNORECASE)


def heuristic_analysis(question: str, answer: str, expected: list[str]) -> dict:
    wc = G.word_count(answer)
    covered = [c for c in expected if G.concept_present(c, answer)]
    missing = [c for c in expected if c not in covered]
    q_terms = set(G.key_terms(question))
    a_terms = set(G.key_terms(answer))
    overlap = len(q_terms & a_terms) / max(1, min(len(q_terms), 8))
    relevance = min(10.0, (3.0 if wc >= 15 else 1.5) + overlap * 6 + (1.5 if covered else 0))
    depth = min(10.0, 1.5 + wc / 30 + 1.6 * len(covered))
    if wc < 15:
        depth = min(depth, 3.0)
    sents = G.sentences(answer)
    avg_len = wc / max(1, len(sents))
    fillers = len(FILLERS.findall(answer))
    clarity = 7.0 - (2.0 if wc and fillers / wc > 0.05 else 0) - (1.0 if avg_len > 40 else 0) - (3.0 if wc < 10 else 0)
    ps = min(10.0, 2.5 + 1.3 * len(REASONING_MARKERS.findall(answer)) + (1 if wc > 80 else 0))
    quote_src = [s for s in sents if any(G.concept_present(c, s) for c in covered)] or sents[:1]
    return {
        "relevance": round(relevance, 1),
        "depth": round(depth, 1),
        "clarity": round(max(0.0, min(10.0, clarity)), 1),
        "problem_solving": round(ps, 1),
        "covered_concepts": covered,
        "missing_concepts": missing,
        "evidence_quotes": G.verify_quotes(quote_src[:2], answer),
        "note": "Rule-based analysis: expected-concept coverage, answer length and structure only.",
    }


def _salient_term(answer: str, question: str) -> str | None:
    q = (question or "").lower()
    for s in extract_skills_from_text(answer):
        # The catalog matches case-insensitively ("go" the verb == "Go" the language); require the exact casing.
        if s.lower() not in q and len(s) > 2 and re.search(rf"(?<![A-Za-z0-9]){re.escape(s)}(?![A-Za-z0-9])", answer):
            return s
    # Distinctive tokens that look like named things (acronyms, CamelCase, tech-ish words) the question didn't use.
    toks = re.findall(r"\b([A-Z][A-Za-z0-9+#.]{1,}|[A-Za-z]+[0-9]+[A-Za-z0-9]*)\b", answer or "")
    common = {"I", "The", "We", "It", "So", "And", "But", "Then", "This", "That", "My", "Our", "They", "When", "If", "Yes", "No", "Well", "Okay", "Also"}
    for t in toks:
        if t not in common and t.lower() not in q and len(t) > 2:
            return t
    return None


def _compose_followup(answer: str, question: str, missing: list[str], previous: list[str], short: bool) -> str:
    term = _salient_term(answer, question)
    probes = [GENERIC_PROBES[m.lower()] for m in missing if m.lower() in GENERIC_PROBES]
    # Only name a missing concept outright when it is a concrete technical term, never a rubric word.
    probes += [f"how does {m} fit into what you just described?" for m in missing
               if m.lower() not in GENERIC_PROBES and (extract_skills_from_text(m) or re.search(r"[A-Z0-9]", m))]
    probes += FALLBACK_PROBES
    for p in probes:
        if short:
            q = f"Could you expand on that a little? For example, {p}"
        elif term:
            q = f"You mentioned {term} — {p}"
        else:
            q = f"Let's dig into that a bit. {p[0].upper()}{p[1:]}"
        if not G.is_repeat(q, previous, 0.7):
            return q
    return "Is there anything you'd like to add before we move on?"


def _question_for_level(topic: dict, level: int) -> str:
    v = topic.get("variants") or {}
    return v.get(str(level)) or topic.get("opening_question", "")


class _LlmAnalysis(BaseModel):
    relevance: float = Field(ge=0, le=10)
    depth: float = Field(ge=0, le=10)
    clarity: float = Field(ge=0, le=10)
    problem_solving: float = Field(ge=0, le=10)
    covered_concepts: list[str] = []
    missing_concepts: list[str] = []
    evidence_quotes: list[str] = []
    note: str = ""


class _LlmTurn(BaseModel):
    analysis: _LlmAnalysis
    wants_follow_up: bool = False
    follow_up_question: str = ""
    acknowledgment: str = ""
    next_question: str = ""


def _llm_turn(body: dict, topic: dict, next_topic: dict | None, question: str, answer: str, level: int) -> _LlmTurn:
    system = (
        "You are a professional, friendly human-sounding interviewer in a live spoken interview. "
        "First, privately analyse the candidate's latest answer. Scores 0-10: relevance (answers the question asked), "
        "depth (technical substance, specifics), clarity (structure, easy to follow), problem_solving (reasoning, trade-offs). "
        "evidence_quotes MUST be exact substrings of the candidate's answer. Never list a concept as missing if the answer covers it. "
        "Then propose: follow_up_question (one short spoken question, max 30 words, that builds on something SPECIFIC the "
        "candidate actually said), acknowledgment (max 12 words, neutral and warm, NEVER evaluative: no praise like "
        "'great answer', no 'correct'/'wrong', no scores), and next_question (the next topic's question rephrased naturally "
        "for the conversation and the difficulty level; keep its meaning and grounding; max 35 words). "
        "Ask one question at a time. Do not repeat earlier questions. Do not invent facts about the candidate. "
        'Schema: {"analysis":{"relevance":float,"depth":float,"clarity":float,"problem_solving":float,'
        '"covered_concepts":[str],"missing_concepts":[str],"evidence_quotes":[str],"note":str},'
        '"wants_follow_up":bool,"follow_up_question":str,"acknowledgment":str,"next_question":str}'
    )
    history = "\n".join(f"{'INTERVIEWER' if h.get('role') == 'interviewer' else 'CANDIDATE'}: {G.norm_ws(h.get('text', ''))[:500]}"
                        for h in (body.get("history") or [])[-10:])
    user = (
        f"ROLE: {body.get('target_role', '')} | INTERVIEW TYPE: {body.get('interview_type', '')} | DIFFICULTY LEVEL (1-3): {level}\n"
        f"CURRENT TOPIC: {topic.get('title')} (grounded in: {topic.get('grounded_in')})\n"
        f"EXPECTED CONCEPTS: {topic.get('expected_concepts')}\n"
        f"RECENT CONVERSATION:\n{history}\n\nQUESTION JUST ASKED: {question}\nCANDIDATE ANSWER: {answer[:4000]}\n\n"
        f"NEXT TOPIC: {(next_topic or {}).get('title', 'none — interview is ending')} "
        f"(grounded in: {(next_topic or {}).get('grounded_in', '-')})\n"
        f"NEXT TOPIC QUESTION TO ADAPT: {_question_for_level(next_topic, level) if next_topic else '-'}"
    )
    return GroqService(timeout=15.0, max_retries=2).chat_json(system, user, _LlmTurn)


def next_turn(body: dict) -> dict:
    """Decide the interviewer's next utterance. Input fields: see app/api/interviewer.py:NextIn."""
    topics: list[dict] = body.get("topics") or []
    idx = int(body.get("current_topic_index", 0))
    followups = int(body.get("followups_on_topic", 0))
    level = max(1, min(3, int(body.get("difficulty_level", 2))))
    question = G.norm_ws(body.get("current_question", ""))
    answer = G.norm_ws(body.get("candidate_answer", ""))
    request = body.get("request", "answer")
    duration_s = int(body.get("duration_minutes", 15)) * 60
    elapsed = float(body.get("elapsed_s", 0))
    time_up = elapsed >= duration_s - 15
    previous_qs = [h.get("text", "") for h in (body.get("history") or []) if h.get("role") == "interviewer"]
    closing = body.get("closing") or "That's all the questions I have. Thank you for your time."
    topic = topics[idx] if 0 <= idx < len(topics) else {}
    next_topic = topics[idx + 1] if idx + 1 < len(topics) else None
    wc = G.word_count(answer)
    turn_no = sum(1 for h in (body.get("history") or []) if h.get("role") == "candidate")
    base = {"analysis": None, "next_topic_index": idx, "followups_on_topic": followups, "difficulty_level": level,
            "mode": "heuristic", "model_identifier": "rule-based-interviewer-v1"}

    def move_on(prefix: str, lvl: int) -> dict:
        if time_up or next_topic is None:
            return {**base, "action": "close", "utterance": G.norm_ws(f"{prefix} {closing}"), "difficulty_level": lvl}
        title = next_topic.get("title", "the next topic")
        transition = TRANSITIONS[turn_no % len(TRANSITIONS)].format(title=title)
        return {**base, "action": "next_topic", "next_topic_index": idx + 1, "followups_on_topic": 0, "difficulty_level": lvl,
                "utterance": G.norm_ws(f"{prefix} {transition} {_question_for_level(next_topic, lvl)}")}

    # 1) Candidate asks to hear the question again.
    if answer and wc <= 16 and REPEAT_RE.search(answer):
        return {**base, "action": "repeat", "utterance": f"Of course. {question}"}
    # 2) Nothing usable was said.
    if request != "skip" and wc < 2:
        if int(body.get("consecutive_empty", 0)) >= 1:
            return move_on("No problem, let's move on.", level)
        return {**base, "action": "clarify", "utterance": f"Sorry, I didn't catch an answer there. Take your time. {question}"}
    # 3) Candidate skips.
    if request == "skip" or SKIP_RE.match(answer):
        out = move_on("That's completely fine.", max(1, level - 1))
        out["analysis"] = {**heuristic_analysis(question, answer, topic.get("expected_concepts") or []), "skipped": True}
        return out

    expected = list(topic.get("expected_concepts") or [])
    if body.get("current_kind") == "followup" and body.get("followup_expected"):
        expected = list(body["followup_expected"]) + expected
    analysis = heuristic_analysis(question, answer, expected)
    llm: _LlmTurn | None = None
    if GroqService.is_configured():
        try:
            llm = _llm_turn(body, topic, next_topic, question, answer, level)
            a = llm.analysis
            analysis = {
                "relevance": a.relevance, "depth": a.depth, "clarity": a.clarity, "problem_solving": a.problem_solving,
                "covered_concepts": [str(x) for x in a.covered_concepts][:8],
                "missing_concepts": G.drop_present_missing(a.missing_concepts, answer)[:8],
                "evidence_quotes": G.verify_quotes(a.evidence_quotes, answer),
                "note": G.norm_ws(a.note)[:400],
            }
            base.update(mode="groq", model_identifier=GroqService.active_model_id())
        except LLMUnavailable as e:
            log.warning("interviewer turn fell back to heuristic: %s", e)
    base["analysis"] = analysis

    # Adapt difficulty from the answer quality.
    quality = (analysis["relevance"] + analysis["depth"] + analysis["problem_solving"]) / 3
    new_level = min(3, level + 1) if quality >= 7.5 else max(1, level - 1) if quality <= 4 else level

    ack = ACKS[turn_no % len(ACKS)]
    if llm and llm.acknowledgment:
        cand = G.strip_evaluation(llm.acknowledgment)
        if cand and G.word_count(cand) <= 16:
            ack = cand

    wants_fu = analysis["depth"] < 6 or bool(analysis["missing_concepts"])
    if llm is not None:
        wants_fu = llm.wants_follow_up or analysis["depth"] < 4
    can_fu = followups < int(topic.get("max_followups", 1)) and not time_up and bool(topic)
    if wants_fu and can_fu:
        fu = ""
        if llm and llm.follow_up_question:
            fu = G.strip_evaluation(llm.follow_up_question)
            if not fu or G.word_count(fu) > 45 or G.is_repeat(fu, previous_qs, 0.7):
                fu = ""
        if not fu:
            fu = _compose_followup(answer, question, analysis["missing_concepts"], previous_qs, wc < 15)
        return {**base, "action": "follow_up", "followups_on_topic": followups + 1, "difficulty_level": new_level,
                "utterance": G.norm_ws(f"{ack} {fu}") if wc >= 15 else fu,
                "followup_expected": analysis["missing_concepts"][:3]}

    out = move_on(ack, new_level)
    if out["action"] == "next_topic" and llm and llm.next_question and next_topic:
        nq = G.strip_evaluation(llm.next_question)
        ok = nq and G.word_count(nq) <= 50 and not G.is_repeat(nq, previous_qs, 0.7)
        if ok and next_topic.get("source") in {"role", "competency"} and G.CLAIMS_BACKGROUND.search(nq):
            ok = False  # the rewrite asserted background facts the topic isn't grounded in
        if ok:
            title = next_topic.get("title", "the next topic")
            out["utterance"] = G.norm_ws(f"{ack} {TRANSITIONS[turn_no % len(TRANSITIONS)].format(title=title)} {nq}")
    return out


# ---------------------------------------------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------------------------------------------

def _mean(xs: list[float]) -> float | None:
    return sum(xs) / len(xs) if xs else None


def _delivery(exchanges: list[dict]) -> dict:
    wpms = [float(e["delivery"]["wpm"]) for e in exchanges if (e.get("delivery") or {}).get("wpm")]
    durs = [float(e["delivery"]["duration_s"]) for e in exchanges if (e.get("delivery") or {}).get("duration_s")]
    fillers = sum(int((e.get("delivery") or {}).get("filler_count") or 0) for e in exchanges)
    long_pauses = sum(int((e.get("delivery") or {}).get("long_pauses") or 0) for e in exchanges)
    total_min = sum(durs) / 60 if durs else 0
    return {
        "avg_wpm": round(_mean(wpms), 0) if wpms else None,
        "filler_per_min": round(fillers / total_min, 1) if total_min > 0.2 else None,
        "filler_total": fillers,
        "avg_answer_s": round(_mean(durs), 0) if durs else None,
        "long_pauses": long_pauses,
        "measured_answers": len(wpms),
        "note": "Measured from your audio and transcript. These describe pace and fluency only; VoxPrep does not infer "
                "confidence, emotion or personality from your face or voice.",
    }


def _delivery_score(d: dict) -> float | None:
    if d["avg_wpm"] is None:
        return None
    w = d["avg_wpm"]
    s = 100.0 if 110 <= w <= 170 else max(40.0, 100 - abs(w - (110 if w < 110 else 170)) * 1.2)
    if d["filler_per_min"] is not None:
        s -= min(30.0, max(0.0, d["filler_per_min"] - 2) * 5)
    return max(0.0, s)


class _LlmReport(BaseModel):
    summary: str
    strengths: list[str]
    improvements: list[str]
    follow_up_prep: list[str]
    question_feedback: list[str] = []


def build_report(body: dict) -> dict:
    raw = body.get("exchanges") or []
    exchanges = [e for e in raw if G.word_count(e.get("answer", "")) >= 2 and not (e.get("analysis") or {}).get("skipped")]
    delivery = _delivery(raw)
    base = {"delivery": delivery, "mode": "heuristic", "model_identifier": "rule-based-interviewer-v1",
            "answered": len(exchanges), "asked": len(raw)}
    if not exchanges:
        return {**base, "overall_score": None, "technical_score": None, "communication_score": None, "problem_solving_score": None,
                "relevance_score": None, "summary": "There weren't enough answers in this interview to produce a meaningful evaluation.",
                "strengths": [], "improvements": ["Answer at least two questions so there is something to evaluate."],
                "missing_concepts": [], "follow_up_prep": [], "question_feedback": []}

    def A(e: dict, k: str) -> float:
        return float((e.get("analysis") or {}).get(k) or 0)

    tech_like = [e for e in exchanges if e.get("kind") in {"technical", "project", "experience"}] or exchanges
    relevance = _mean([A(e, "relevance") for e in exchanges]) * 10
    technical = _mean([A(e, "depth") for e in tech_like]) * 10
    problem = _mean([A(e, "problem_solving") for e in exchanges]) * 10
    clarity = _mean([A(e, "clarity") for e in exchanges]) * 10
    ds = _delivery_score(delivery)
    communication = clarity if ds is None else 0.75 * clarity + 0.25 * ds
    overall = 0.3 * technical + 0.25 * problem + 0.25 * communication + 0.2 * relevance
    coverage = len(exchanges) / max(1, len(raw))
    if coverage < 0.5:
        overall *= 0.85  # many skipped/unanswered questions

    missing: dict[str, int] = {}
    qf: list[dict] = []
    for i, e in enumerate(raw):
        an = e.get("analysis") or {}
        ans = e.get("answer", "")
        miss = G.drop_present_missing(an.get("missing_concepts") or [], ans)
        for m in miss:
            missing[m] = missing.get(m, 0) + 1
        score = None
        if G.word_count(ans) >= 2 and not an.get("skipped"):
            score = round((A(e, "relevance") + A(e, "depth") + A(e, "clarity") + A(e, "problem_solving")) * 2.5)
        covered = [str(c) for c in (an.get("covered_concepts") or [])]
        if score is None:
            fb = "Skipped or no answer recorded."
        elif score >= 75:
            fb = "Specific and well-reasoned" + (f": you covered {', '.join(covered[:3])}." if covered else ".")
        elif score >= 50:
            fb = ("Relevant, but it could go deeper" + (f" — consider addressing {', '.join(miss[:2])}." if miss else
                  " with a concrete example and the trade-offs you considered."))
        else:
            fb = "This answer stayed general. Structure it around a specific example" + (f" and cover {', '.join(miss[:2])}." if miss else ".")
        qf.append({
            "index": i,
            "question": e.get("question", ""),
            "topic": e.get("topic", ""),
            "kind": e.get("kind", ""),
            "answer_excerpt": G.norm_ws(ans)[:600],
            "score": score,
            "feedback": fb,
            "evidence": G.verify_quotes(an.get("evidence_quotes") or [], ans),
            "missing": miss[:5],
            "covered": covered[:6],
        })

    top_missing = [m for m, _ in sorted(missing.items(), key=lambda x: -x[1])][:8]
    strongest = sorted([q for q in qf if q["score"] is not None], key=lambda q: -q["score"])
    strengths = [f"{q['topic']}: {q['feedback']}" for q in strongest[:2] if q["score"] >= 60] or \
        ["You stayed engaged and answered the questions asked."]
    improvements = [f"{q['topic']}: {q['feedback']}" for q in strongest[::-1][:3] if q["score"] < 70]
    if delivery["filler_per_min"] is not None and delivery["filler_per_min"] > 4:
        improvements.append(f"Reduce filler words (about {delivery['filler_per_min']} per minute); a short pause works better.")
    if delivery["avg_wpm"] is not None and not 110 <= delivery["avg_wpm"] <= 170:
        improvements.append(f"Your average pace was {int(delivery['avg_wpm'])} words per minute; aim for roughly 120–160.")
    prep = [f"Prepare a 2-minute explanation of {m} with an example from your own work." for m in top_missing[:4]] or \
        ["Practise structuring answers as context, approach, trade-offs and result."]
    summary = (f"You answered {len(exchanges)} of {len(raw)} questions. Content depth averaged {round(technical)}/100 and "
               f"reasoning {round(problem)}/100; scores are computed from the per-answer analyses shown below.")

    result = {**base, "overall_score": round(overall), "technical_score": round(technical), "communication_score": round(communication),
              "problem_solving_score": round(problem), "relevance_score": round(relevance), "summary": summary,
              "strengths": strengths, "improvements": improvements or ["Keep practising with harder follow-ups."],
              "missing_concepts": top_missing, "follow_up_prep": prep, "question_feedback": qf}

    if GroqService.is_configured():
        try:
            system = (
                "You are an interview coach writing a candidate's post-interview report. Use ONLY the transcript and "
                "per-answer analyses provided. Every strength and improvement must refer to something the candidate "
                "actually said. Never comment on confidence, emotion, personality or appearance. Be specific and kind. "
                "question_feedback: one or two sentences per exchange, in order. "
                'Schema: {"summary":str,"strengths":[str],"improvements":[str],"follow_up_prep":[str],"question_feedback":[str]}'
            )
            lines = []
            for q in qf:
                lines.append(f"[{q['index']}] TOPIC {q['topic']} | Q: {q['question']}\nA: {q['answer_excerpt'][:700]}\n"
                             f"analysis: score={q['score']} covered={q['covered']} missing={q['missing']}")
            user = (f"ROLE: {body.get('target_role', '')} | TYPE: {body.get('interview_type', '')}\nSCORES (computed): "
                    f"overall={result['overall_score']} technical={result['technical_score']} problem_solving={result['problem_solving_score']} "
                    f"communication={result['communication_score']}\n\n" + "\n\n".join(lines))
            llm = GroqService(timeout=25.0, max_retries=2).chat_json(system, user, _LlmReport)
            result.update(summary=G.norm_ws(llm.summary)[:1200] or summary,
                          strengths=[G.norm_ws(s)[:300] for s in llm.strengths][:5] or strengths,
                          improvements=[G.norm_ws(s)[:300] for s in llm.improvements][:6] or result["improvements"],
                          follow_up_prep=[G.norm_ws(s)[:300] for s in llm.follow_up_prep][:6] or prep,
                          mode="groq", model_identifier=GroqService.active_model_id())
            for q, fb in zip(qf, llm.question_feedback):
                if q["score"] is not None and fb.strip():
                    q["feedback"] = G.norm_ws(fb)[:500]
        except LLMUnavailable as e:
            log.warning("interviewer report fell back to heuristic narrative: %s", e)
    return result
