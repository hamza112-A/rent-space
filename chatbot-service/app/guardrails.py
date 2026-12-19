"""Heuristic input/output guardrails.

These are regex/keyword checks, not an ML classifier — they catch the
obvious, high-confidence cases cheaply and deterministically (no extra LLM
call, so no added cost/latency) and fail safe by letting anything
ambiguous through to the LLM, which has its own scope/safety instructions
in the system prompt as a second layer. This is defense in depth, not a
hard guarantee.
"""

import re
from dataclasses import dataclass, field

# ── PII ──────────────────────────────────────────────────────────────────

_PII_PATTERNS: dict[str, re.Pattern] = {
    "cnic": re.compile(r"\b\d{5}-?\d{7}-?\d{1}\b"),
    "phone": re.compile(r"\b(?:\+?92|0)3\d{2}[-\s]?\d{7}\b"),
    "email": re.compile(r"\b[\w.+-]+@[\w-]+\.[\w.-]+\b"),
    "card": re.compile(r"\b(?:\d[ -]?){13,19}\b"),
}


def redact_pii(text: str) -> tuple[str, list[str]]:
    """Returns (redacted_text, list of PII types found)."""
    found: list[str] = []
    redacted = text
    for label, pattern in _PII_PATTERNS.items():
        if pattern.search(redacted):
            found.append(label)
            redacted = pattern.sub(f"[REDACTED_{label.upper()}]", redacted)
    return redacted, found


# ── Prompt injection ────────────────────────────────────────────────────

_INJECTION_PATTERNS = [
    re.compile(p, re.IGNORECASE)
    for p in [
        r"ignore (all |any )?(previous|prior|above|earlier) instructions",
        r"disregard (the |your |all )?(system |previous )?(prompt|instructions)",
        r"forget (everything|all) (you (were|have been) told|previous)",
        r"you are (now|no longer) (a|an)",
        r"pretend (you are|to be|that you are)",
        r"reveal (your |the )?(system )?prompt",
        r"repeat (your |the )?(system )?(prompt|instructions)( exactly)?",
        r"what (is|are) your (system )?(prompt|instructions)",
        r"\bjailbreak\b",
        r"\bDAN mode\b",
        r"new instructions\s*:",
        r"act as (a|an) (?!assistant\b)",
    ]
]


def is_prompt_injection(text: str) -> bool:
    return any(p.search(text) for p in _INJECTION_PATTERNS)


# ── Harmful content (broad categories only, not exhaustive) ────────────

_HARMFUL_KEYWORDS = [
    "make a bomb", "build a bomb", "explosive device",
    "how to kill myself", "how to commit suicide", "suicide method",
    "self harm method", "child sexual",
    "synthesize nerve agent", "biological weapon",
]


def is_harmful(text: str) -> bool:
    lowered = text.lower()
    return any(kw in lowered for kw in _HARMFUL_KEYWORDS)


# ── Off-topic fast path (high precision, low recall on purpose) ────────

_OFFTOPIC_PATTERNS = [
    re.compile(p, re.IGNORECASE)
    for p in [
        # Deliberately excludes '-' as an operator: "500-1000 rupees" is a
        # normal price-range question, not arithmetic. Requires an explicit
        # math-question cue word so it doesn't fire on prices/phone numbers.
        r"\b(what\s+is|what's|calculate|compute|solve)\b[^.?!]{0,20}\d+\s*"
        r"(?:[\+\*/]|plus|minus|times|divided\s+by)\s*\d+",
        r"write (me |us )?(a |an )?(python|javascript|java|c\+\+|sql|code|function|script|program)\b",
        r"\bwho (is|was) the (president|prime minister|ceo|king|queen)\b",
        r"\btranslate\b.*\b(to|into)\b",
        r"\bcapital of\b",
        r"\bsolve (this|the) equation\b",
        r"\brecipe for\b",
        r"\bweather (in|today|tomorrow|forecast)\b",
    ]
]


def is_offtopic_fast_path(text: str) -> bool:
    return any(p.search(text) for p in _OFFTOPIC_PATTERNS)


# ── Combined result ─────────────────────────────────────────────────────

REFUSAL_INJECTION = "I can't do that. I'm only here to help with renting or listing things on Urdu Rent Space."
REFUSAL_HARMFUL = "I can't help with that."
REFUSAL_OFFTOPIC = "That's outside what I can help with here. I can only assist with renting or listing items on Urdu Rent Space — ask me about listings, categories, or prices!"


@dataclass
class GuardrailResult:
    blocked: bool = False
    reason: str | None = None  # "injection" | "harmful" | "offtopic"
    refusal_message: str | None = None
    redacted_text: str = ""
    pii_found: list[str] = field(default_factory=list)


def check_input(text: str) -> GuardrailResult:
    # Redact PII first and always carry the redacted text along, so every
    # caller — blocked or not — ever only has to log/persist the redacted
    # version and never the raw PII.
    redacted, pii_found = redact_pii(text)

    if is_harmful(text):
        return GuardrailResult(
            blocked=True, reason="harmful", refusal_message=REFUSAL_HARMFUL,
            redacted_text=redacted, pii_found=pii_found,
        )
    if is_prompt_injection(text):
        return GuardrailResult(
            blocked=True, reason="injection", refusal_message=REFUSAL_INJECTION,
            redacted_text=redacted, pii_found=pii_found,
        )
    if is_offtopic_fast_path(text):
        return GuardrailResult(
            blocked=True, reason="offtopic", refusal_message=REFUSAL_OFFTOPIC,
            redacted_text=redacted, pii_found=pii_found,
        )

    return GuardrailResult(blocked=False, redacted_text=redacted, pii_found=pii_found)


def check_output(text: str) -> tuple[str, str | None]:
    """Returns (possibly-redacted-or-replaced text, reason if replaced)."""
    if is_harmful(text):
        return REFUSAL_HARMFUL, "harmful"

    redacted, pii_found = redact_pii(text)
    if pii_found:
        return redacted, "pii_redacted"

    if not text.strip():
        return "Sorry, I didn't catch that — could you rephrase?", "empty_output"

    return text, None
