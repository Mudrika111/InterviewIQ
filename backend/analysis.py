"""Non-LLM analysis: delivery metrics, STAR detection and a rule-based answer evaluator.

The heuristic evaluator is used when no AI provider is configured or a call fails.
It is also a useful *baseline* for the project report: compare its scores and the
LLM's scores against human raters.
"""
import random
import re

DIMENSIONS = ("correctness", "depth", "clarity", "relevance")

FILLERS = [
    "um", "umm", "uh", "uhh", "er", "hmm", "like", "you know", "basically", "actually",
    "literally", "i mean", "kind of", "sort of", "you see", "right so",
]

STOPWORDS = set("""
a an the and or but if then else when while of to in on at by for with about against between into
through during before after above below from up down out off over under again further once here there
all any both each few more most other some such no nor not only own same so than too very can will just
should now is are was were be been being have has had having do does did doing i me my we our you your
he she it its they them their what which who whom this that these those am would could also how why
explain describe tell difference between use used using example give what's
""".split())

STAR_CUES = {
    "situation": [r"\bwhen i was\b", r"\bat my\b", r"\bin my (previous|last|current|final|second|third)\b",
                  r"\bduring (my|our|a|the)\b", r"\bwe (had|were)\b", r"\bthere was\b", r"\bonce\b",
                  r"\bin (a|our|my) (project|team|internship|company|class|college)\b"],
    "task": [r"\bmy (role|task|job|responsibility|goal)\b", r"\bi was (responsible|asked|assigned|tasked)\b",
             r"\b(needed|had) to\b", r"\bthe goal was\b", r"\bobjective\b", r"\bdeadline\b"],
    "action": [r"\bi (decided|implemented|built|created|led|organi[sz]ed|wrote|designed|proposed|talked|spoke|"
               r"started|set up|reached out|scheduled|analy[sz]ed|fixed|refactored|automated|took)\b",
               r"\bso i\b", r"\bmy approach\b", r"\bfirst,? i\b", r"\bthen i\b"],
    "result": [r"\bas a result\b", r"\bresult(ed)?\b", r"\boutcome\b", r"\d+\s?%", r"\b(improved|reduced|increased|"
               r"saved|delivered|launched|shipped|won|achieved|completed)\b", r"\bi learn(ed|t)\b", r"\bin the end\b"],
}

ACKS = [
    "Thanks, got it.", "Okay, thank you.", "Alright, noted.", "Thanks for walking me through that.",
    "Understood.", "Great, thanks.",
]


def words_of(text: str) -> list[str]:
    return re.findall(r"[a-zA-Z0-9+#']+", text.lower())


def _stem(word: str) -> str:
    word = word.lower()
    for suffix in ("ing", "ies", "ed", "es", "s"):
        if len(word) > 4 and word.endswith(suffix):
            word = word[: -len(suffix)]
            break
    return word[:7]


def content_stems(text: str) -> set[str]:
    return {_stem(w) for w in words_of(text) if w not in STOPWORDS and len(w) > 1}


def delivery_metrics(text: str, duration_sec: float | None) -> dict:
    text = text or ""
    words = words_of(text)
    word_count = len(words)
    lowered = " " + " ".join(words) + " "
    fillers = {}
    for f in FILLERS:
        n = len(re.findall(rf"(?<= ){re.escape(f)}(?= )", lowered))
        if n:
            fillers[f] = n
    filler_count = sum(fillers.values())
    sentences = [s for s in re.split(r"[.!?]+", text) if s.strip()]
    avg_sentence = word_count / max(1, len(sentences))
    wpm = None
    if duration_sec and duration_sec >= 5 and word_count:
        wpm = round(word_count / (duration_sec / 60))
    return {
        "word_count": word_count,
        "duration_sec": round(duration_sec, 1) if duration_sec else None,
        "wpm": wpm,
        "filler_count": filler_count,
        "fillers": fillers,
        "filler_rate": round(100 * filler_count / word_count, 1) if word_count else 0.0,
        "avg_sentence_len": round(avg_sentence, 1),
    }


def star_analysis(text: str) -> dict:
    lowered = (text or "").lower()
    found = {part: any(re.search(p, lowered) for p in pats) for part, pats in STAR_CUES.items()}
    return found


def key_point_coverage(answer: str, key_points: list[str]) -> tuple[list[str], list[str]]:
    answer_stems = content_stems(answer)
    covered, missing = [], []
    for kp in key_points:
        kp_stems = content_stems(kp)
        if not kp_stems:
            continue
        hit = len(kp_stems & answer_stems) / len(kp_stems)
        (covered if hit >= 0.5 else missing).append(kp)
    return covered, missing


def _clamp(x: float) -> float:
    return round(max(1.0, min(5.0, x)), 1)


def _first_sentence(text: str, limit: int = 140) -> str:
    sentence = re.split(r"(?<=[.!?])\s", text.strip())[0]
    return sentence if len(sentence) <= limit else sentence[:limit].rsplit(" ", 1)[0] + "…"


def heuristic_evaluate(question: str, qtype: str, key_points: list[str], answer: str,
                       metrics: dict, coding: dict | None = None) -> dict:
    answer = (answer or "").strip()
    code = (coding or {}).get("code", "").strip()
    if not answer and not code:
        return skipped_evaluation(key_points)

    wc = metrics.get("word_count", 0)
    covered, missing = key_point_coverage(answer + " " + code, key_points)
    coverage = len(covered) / len(key_points) if key_points else min(1.0, wc / 80)
    q_stems = content_stems(question)
    rel_ratio = len(q_stems & content_stems(answer)) / len(q_stems) if q_stems else 0.5
    star = None

    if qtype == "behavioral":
        star = star_analysis(answer)
        n_star = sum(star.values())
        correctness = 1 + n_star
        depth = 1 + min(wc, 180) / 180 * 2.5 + 0.4 * n_star
        missing = [f"{part.capitalize()} ({hint})" for part, hint in (
            ("situation", "set the scene"), ("task", "what you were responsible for"),
            ("action", "what *you* specifically did"), ("result", "a measurable outcome")) if not star[part]]
    elif qtype == "coding":
        total = coding.get("tests_total") or 0
        passed = coding.get("tests_passed") or 0
        ratio = passed / total if total else 0.0
        mentions_complexity = bool(re.search(r"o\(|complexity|linear|logarithmic|quadratic", answer.lower()))
        correctness = 1 + 4 * ratio
        depth = 1.5 + (1.5 if mentions_complexity else 0) + min(wc, 80) / 80 * 2
        if not mentions_complexity:
            missing = ["Time and space complexity of your solution"] + missing
    else:
        correctness = 1 + 4 * coverage
        depth = 1 + min(wc, 150) / 150 * 2.5 + 1.5 * coverage

    clarity = 5.0
    if metrics.get("filler_rate", 0) > 5:
        clarity -= 1.5
    elif metrics.get("filler_rate", 0) > 2:
        clarity -= 0.7
    if metrics.get("avg_sentence_len", 0) > 35:
        clarity -= 1.0
    if wc < 20:
        clarity -= 1.5
    relevance = 1 + 2.5 * min(1.0, rel_ratio * 1.5) + 1.5 * coverage
    if qtype == "coding":
        relevance = max(relevance, correctness)

    scores = {"correctness": _clamp(correctness), "depth": _clamp(depth),
              "clarity": _clamp(clarity), "relevance": _clamp(relevance)}
    overall = round(sum(scores.values()) / 4, 2)

    strengths, feedback = [], []
    if scores["correctness"] >= 4:
        strengths.append("Covered the core concepts accurately" if qtype != "behavioral"
                         else "Used a clear STAR structure")
    if scores["clarity"] >= 4.5:
        strengths.append("Clear, low-filler delivery")
    if wc >= 80:
        strengths.append("Gave a detailed, well-developed answer")
    if qtype == "coding" and coding and coding.get("tests_total"):
        feedback.append(f"Your code passed {coding.get('tests_passed', 0)}/{coding['tests_total']} tests.")
    if missing:
        feedback.append("To strengthen this answer, address: " + "; ".join(missing[:3]) + ".")
    if wc < 30:
        feedback.append("The answer was short. Aim for 1–2 minutes with a concrete example.")
    if metrics.get("filler_rate", 0) > 3:
        feedback.append("Try pausing silently instead of using filler words.")
    if not feedback:
        feedback.append("Solid answer. Push further by adding trade-offs or a real-world example.")

    action = "next"
    follow_up = ""
    if wc >= 5 and missing and overall < 3.8:
        action = "follow_up"
        if qtype == "behavioral":
            follow_up = {
                "result": "What was the outcome of that, ideally in measurable terms?",
                "action": "What exactly did you personally do in that situation?",
                "task": "What was your specific responsibility there?",
                "situation": "Can you give me more context about the situation?",
            }[next(p for p in ("result", "action", "task", "situation") if not star[p])]
        elif qtype == "coding":
            follow_up = "What is the time and space complexity of your solution, and could it be improved?"
        else:
            point = missing[0].rstrip(".")
            if len(point) > 1 and point[1].islower():
                point = point[0].lower() + point[1:]
            follow_up = f"Let's go a little deeper. Could you also explain this part: {point}?"
    elif overall >= 4.0:
        action = "harder"
    elif overall < 2.2:
        action = "easier"

    model_answer = ("A strong answer would cover: " + "; ".join(key_points) + ".") if key_points else ""
    return {
        "scores": scores,
        "overall": overall,
        "evidence": _first_sentence(answer) if answer else "",
        "feedback": " ".join(feedback),
        "strengths": strengths,
        "missing_points": missing[:4],
        "model_answer": model_answer,
        "star": star,
        "action": action,
        "follow_up_question": follow_up,
        "acknowledgement": random.choice(ACKS),
        "evaluator": "heuristic",
    }


def skipped_evaluation(key_points: list[str]) -> dict:
    return {
        "scores": {d: 1.0 for d in DIMENSIONS},
        "overall": 1.0,
        "evidence": "",
        "feedback": "This question was skipped. Review the model answer below and try it again next time.",
        "strengths": [],
        "missing_points": key_points[:4],
        "model_answer": ("A strong answer would cover: " + "; ".join(key_points) + ".") if key_points else "",
        "star": None,
        "action": "next",
        "follow_up_question": "",
        "acknowledgement": "No problem, let's move on.",
        "evaluator": "skipped",
    }
