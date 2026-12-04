"""Deterministic guards applied to every interviewer output, whichever engine produced it.

They keep the interviewer honest:
- evidence quotes must appear verbatim (whitespace/case-insensitive) in the candidate's answer
- a concept cannot be "missing" if the answer mentions it
- a question may only claim resume facts ("I noticed you built...") when the topic is grounded in real context
- candidate-facing text must not leak an evaluation while the interview is still running
- a new question must not repeat an earlier one
"""
import re

STOP_WORDS = {
    "about", "above", "after", "again", "against", "between", "could", "describe", "explain", "first",
    "found", "having", "however", "important", "include", "other", "should", "since", "their", "there",
    "these", "thing", "think", "those", "through", "using", "where", "which", "while", "would", "your",
    "with", "that", "this", "from", "what", "when", "have", "will", "into", "more", "than", "then", "also",
    "been", "were", "they", "them", "just", "like", "really", "very", "some", "because", "make", "made",
    "used", "work", "worked", "working", "project", "resume", "role", "team", "time", "want", "know",
    "tell", "walk", "through", "able", "did", "does", "doing", "done", "how", "why", "the", "and", "for",
    "you", "are", "was", "can", "our", "its", "not", "but", "all", "any", "had", "has", "who", "out",
}

# Phrases that assert something about the candidate's own background.
CLAIMS_BACKGROUND = re.compile(
    r"\b(i (noticed|see|saw|read) (that )?(you|your)"
    r"|on your (resume|cv|profile|linkedin)"
    r"|your (internship|resume|cv)\b"
    r"|your (project|work|time|role|experience) (at|on|with) [A-Z0-9]"
    r"|you (worked|built|led|developed|created|designed|shipped|implemented|managed) (at|for) [A-Z]"
    r"|you (mentioned|noted|listed|wrote) (on|in) your)",
    re.IGNORECASE,
)


# Candidate-facing text must not reveal grading mid-interview.
EVALUATIVE = re.compile(
    r"\b(score[ds]?|scoring|rating|rated|out of (10|ten|100)|grade[ds]?|"
    r"(that|this|your) (answer|response) (is|was) (great|excellent|perfect|wrong|incorrect|weak|poor|strong|good|correct)|"
    r"(great|excellent|perfect|strong|weak|poor|wrong|incorrect) (answer|response)|"
    r"you (got|have) (it|that) (right|wrong)|that'?s (correct|incorrect|wrong|right))\b",
    re.IGNORECASE,
)


def norm_ws(s: str) -> str:
    return re.sub(r"\s+", " ", (s or "")).strip()


def key_terms(text: str, min_len: int = 3) -> list[str]:
    toks = re.findall(r"[A-Za-z][A-Za-z0-9_+#.\-]{%d,}" % (min_len - 1), (text or "").lower())
    out: list[str] = []
    for t in toks:
        t = t.strip(".-")
        if len(t) >= min_len and t not in STOP_WORDS and t not in out:
            out.append(t)
    return out


def concept_present(concept: str, answer: str) -> bool:
    a = (answer or "").lower()
    terms = key_terms(concept)
    if not terms:
        return bool(concept.strip()) and concept.lower().strip() in a
    return any(re.search(rf"(?<![a-z0-9]){re.escape(t)}", a) for t in terms)


def verify_quotes(quotes: list[str], answer: str, max_quotes: int = 3) -> list[str]:
    """Keep only quotes that occur verbatim (ignoring case and whitespace) in the answer."""
    hay = norm_ws(answer).lower()
    out: list[str] = []
    for q in quotes or []:
        qn = norm_ws(str(q)).strip(" \"'“”‘’")
        if len(qn) >= 6 and qn.lower() in hay and qn not in out:
            out.append(qn[:220])
        if len(out) >= max_quotes:
            break
    return out


def drop_present_missing(missing: list[str], answer: str) -> list[str]:
    return [m for m in dict.fromkeys(str(x).strip() for x in (missing or [])) if m and not concept_present(m, answer)]


def strip_evaluation(text: str) -> str:
    """Remove sentences that would reveal an evaluation during the interview."""
    sentences = re.split(r"(?<=[.!?])\s+", norm_ws(text))
    kept = [s for s in sentences if s and not EVALUATIVE.search(s)]
    return " ".join(kept).strip()


def grounded_in_context(grounded_in: str, corpus: str) -> bool:
    """True when at least one significant term of grounded_in appears in the candidate context."""
    c = (corpus or "").lower()
    terms = [t for t in key_terms(grounded_in, 3) if t not in {"resume", "profile", "skill", "skills", "focus", "selected"}]
    return any(t in c for t in terms)


def _jaccard(a: str, b: str) -> float:
    sa, sb = set(key_terms(a)), set(key_terms(b))
    if not sa or not sb:
        return 0.0
    return len(sa & sb) / len(sa | sb)


def is_repeat(question: str, previous: list[str], threshold: float = 0.75) -> bool:
    qn = norm_ws(question).lower()
    for p in previous:
        pn = norm_ws(p).lower()
        if qn == pn or (qn and qn in pn and len(qn) > 30) or _jaccard(question, p) >= threshold:
            return True
    return False


def word_count(text: str) -> int:
    return len(re.findall(r"[A-Za-z0-9']+", text or ""))


def sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", text or "") if s.strip()]
