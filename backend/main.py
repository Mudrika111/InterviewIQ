"""InterviewIQ API server. Run from the project root:  python -m uvicorn backend.main:app"""
import logging
import math
from typing import Literal

from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import analysis, ats, auth, config, db, interview as engine, llm, resume

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
JD_MAX = 8000  # shared, so a posting accepted by the ATS check also works for a tailored interview

app = FastAPI(title="InterviewIQ", version="1.0")
db.init()


# --------------------------------------------------------------------------- helpers

def turn_dict(row) -> dict:
    t = dict(row)
    t["key_points"] = db.loads(t.pop("key_points_json"), [])
    t["meta"] = db.loads(t.pop("meta_json"), {})
    t["metrics"] = db.loads(t.pop("metrics_json"), {})
    t["eval"] = db.loads(t.pop("eval_json"), None)
    return t


def public_turn(t: dict) -> dict:
    meta = t["meta"]
    return {
        "idx": t["idx"], "main_no": t["main_no"], "kind": t["kind"], "qtype": t["qtype"],
        "question": t["question"],
        "coding": {k: meta[k] for k in ("function", "starter", "tests", "language") if k in meta} or None,
        "personalised": bool(meta.get("personalised")),
        "adapted": meta.get("adapted"),
        "flow": bool(meta.get("flow")),
    }


def get_interview(conn, interview_id: int, user: dict) -> dict:
    row = conn.execute("SELECT * FROM interviews WHERE id = ? AND user_id = ?", (interview_id, user["id"])).fetchone()
    if row is None:
        raise HTTPException(404, "Interview not found")
    iv = dict(row)
    iv["plan"] = db.loads(iv.pop("plan_json"), [])
    iv["report"] = db.loads(iv.pop("report_json"), None)
    return iv


def get_turns(conn, interview_id: int) -> list[dict]:
    rows = conn.execute("SELECT * FROM turns WHERE interview_id = ? ORDER BY idx", (interview_id,)).fetchall()
    return [turn_dict(r) for r in rows]


def insert_turn(conn, interview_id: int, idx: int, main_no: int, kind: str, item: dict) -> dict:
    conn.execute(
        "INSERT INTO turns (interview_id, idx, main_no, kind, qtype, question, key_points_json, meta_json, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (interview_id, idx, main_no, kind, item["qtype"], item["question"], db.dumps(item.get("key_points", [])),
         db.dumps(item.get("meta", {})), db.now()))
    return {"idx": idx, "main_no": main_no, "kind": kind, "qtype": item["qtype"], "question": item["question"],
            "meta": item.get("meta", {}), "key_points": item.get("key_points", [])}


def progress(iv: dict, turns: list[dict]) -> dict:
    current = turns[-1]["main_no"] if turns else 1
    return {"current": current, "total": len(iv["plan"]),
            "answered": sum(1 for t in turns if t["eval"] is not None)}


async def finalize(conn, iv: dict) -> dict:
    conn.commit()  # don't hold the SQLite write lock while waiting on the AI
    turns = get_turns(conn, iv["id"])
    report = await engine.build_report(iv, turns)
    evaluators = {t["eval"]["evaluator"] for t in turns if t["eval"]} - {"skipped"}
    conn.execute(
        "UPDATE interviews SET status='completed', overall_score=?, report_json=?, evaluator=?, completed_at=? WHERE id=?",
        (report["overall_score"], db.dumps(report), ", ".join(sorted(evaluators)) or "none", db.now(), iv["id"]))
    return report


def greeting(name: str, iv: dict) -> str:
    n = len(iv["plan"])
    first = name.split()[0] if name else "there"
    minutes = max(5, round(n * 2.5 / 5) * 5)
    length = f"about {minutes} minutes" if n < 20 else "about an hour"
    if iv["mode"] == "hr":
        intro = f"I'm Aria from the HR team, and this is your HR round for the {iv['role']} role"
    else:
        intro = f"I'm Aria, and I'll be conducting your {iv['role']} interview"
    if iv["persona"] == "strict":
        return (f"Hello {first}. {intro}. We have {n} questions, {length}. "
                "I'll be looking for precise, well-reasoned answers. Let's begin.")
    if iv["persona"] == "neutral":
        return (f"Hello {first}, {intro}. It has {n} questions and takes {length}. "
                "Take a moment to think before answering. Let's start.")
    return (f"Hi {first}! {intro}. We'll chat through {n} questions, {length}. "
            "Relax, think out loud, and treat it like a conversation. Let's get started.")


# --------------------------------------------------------------------------- auth

class RegisterIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    username: str = Field(min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")
    password: str = Field(min_length=6, max_length=200)


class LoginIn(BaseModel):
    username: str
    password: str


def me_payload(user: dict) -> dict:
    return {"id": user["id"], "name": user["name"], "username": user["username"],
            "profile": db.loads(user.get("profile_json"), None)}


@app.post("/api/auth/register")
def register(body: RegisterIn):
    pw_hash, salt = auth.hash_password(body.password)
    with db.connect() as conn:
        if conn.execute("SELECT 1 FROM users WHERE username = ?", (body.username.lower(),)).fetchone():
            raise HTTPException(409, "That username is taken")
        cur = conn.execute("INSERT INTO users (username, name, pw_hash, salt, created_at) VALUES (?, ?, ?, ?, ?)",
                           (body.username.lower(), body.name.strip(), pw_hash, salt, db.now()))
        user_id = cur.lastrowid
    return {"token": auth.issue_token(user_id)}


@app.post("/api/auth/login")
def login(body: LoginIn):
    with db.connect() as conn:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (body.username.lower(),)).fetchone()
    if row is None or not auth.verify_password(body.password, row["pw_hash"], row["salt"]):
        raise HTTPException(401, "Wrong username or password")
    return {"token": auth.issue_token(row["id"])}


@app.post("/api/auth/logout")
def logout(user: dict = Depends(auth.current_user)):
    auth.revoke_token(user["token"])
    return {"ok": True}


@app.get("/api/me")
def me(user: dict = Depends(auth.current_user)):
    return me_payload(user)


@app.get("/api/config")
def app_config():
    return {"provider": llm.provider_name(), "model": llm.model_name(), "ai": llm.is_available(),
            "roles": engine.ROLES}


# --------------------------------------------------------------------------- resume

async def save_resume(user: dict, text: str) -> dict:
    if len(text.strip()) < 50:
        raise HTTPException(400, "Couldn't read enough text from that resume. Try pasting the text instead.")
    profile = await resume.build_profile(text)
    with db.connect() as conn:
        conn.execute("UPDATE users SET resume_text = ?, profile_json = ? WHERE id = ?",
                     (text[:20000], db.dumps(profile), user["id"]))
    return profile


@app.post("/api/resume")
async def upload_resume(file: UploadFile = File(...), user: dict = Depends(auth.current_user)):
    data = await file.read()
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(413, "Resume must be under 5 MB")
    if not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(400, "Please upload a PDF")
    try:
        text = resume.pdf_to_text(data)
    except Exception:
        raise HTTPException(400, "That PDF couldn't be read")
    return {"profile": await save_resume(user, text)}


class ResumeTextIn(BaseModel):
    text: str = Field(max_length=20000)


@app.post("/api/resume/text")
async def resume_text(body: ResumeTextIn, user: dict = Depends(auth.current_user)):
    return {"profile": await save_resume(user, body.text)}


@app.delete("/api/resume")
def delete_resume(user: dict = Depends(auth.current_user)):
    with db.connect() as conn:
        conn.execute("UPDATE users SET resume_text = NULL, profile_json = NULL WHERE id = ?", (user["id"],))
    return {"ok": True}


# --------------------------------------------------------------------------- ATS score

class AtsIn(BaseModel):
    jd: str = Field(min_length=1, max_length=JD_MAX)


@app.post("/api/ats")
async def ats_score(body: AtsIn, user: dict = Depends(auth.current_user)):
    resume_text = (user.get("resume_text") or "").strip()
    if not resume_text:
        raise HTTPException(400, "Upload your resume first, then check it against a job description.")
    if len(body.jd.split()) < 15:
        raise HTTPException(400, "Paste the full job description (at least a few sentences) for an accurate score.")
    return await ats.check(resume_text, body.jd)


# --------------------------------------------------------------------------- interviews

class InterviewIn(BaseModel):
    role: str
    mode: Literal["technical", "behavioral", "mixed", "hr"] = "mixed"
    difficulty: int = Field(2, ge=1, le=3)
    n_questions: int = Field(5, ge=3, le=25)
    include_coding: bool = False
    persona: Literal["friendly", "neutral", "strict"] = "friendly"
    jd: str = Field("", max_length=JD_MAX)
    use_resume: bool = True


@app.post("/api/interviews")
async def create_interview(body: InterviewIn, user: dict = Depends(auth.current_user)):
    if body.role not in engine.ROLES:
        raise HTTPException(400, "Unknown role")
    profile = db.loads(user.get("profile_json"), None) if body.use_resume else None
    skills = (profile or {}).get("skills", [])
    include_coding = body.include_coding and body.mode != "hr"
    plan = engine.build_plan(body.role, body.mode, body.difficulty, body.n_questions, include_coding, skills,
                             placeholders=llm.is_available())
    plan = await engine.personalise(plan, body.role, body.difficulty, profile, body.jd, body.persona, body.mode)
    if not plan:
        raise HTTPException(500, "Couldn't build a question plan")
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO interviews (user_id, role, mode, difficulty, n_questions, include_coding, persona, jd, plan_json, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (user["id"], body.role, body.mode, body.difficulty, len(plan), int(include_coding), body.persona,
             body.jd, db.dumps(plan), db.now()))
        iv_id = cur.lastrowid
        insert_turn(conn, iv_id, 0, 1, "main", plan[0])
    return {"id": iv_id}


@app.get("/api/interviews")
def list_interviews(user: dict = Depends(auth.current_user)):
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT id, role, mode, difficulty, n_questions, persona, status, overall_score, created_at, completed_at"
            " FROM interviews WHERE user_id = ? ORDER BY id DESC", (user["id"],)).fetchall()
    return [dict(r) for r in rows]


@app.get("/api/interviews/{interview_id}")
def interview_state(interview_id: int, user: dict = Depends(auth.current_user)):
    with db.connect() as conn:
        iv = get_interview(conn, interview_id, user)
        turns = get_turns(conn, interview_id)
    current = next((t for t in turns if t["answer"] is None and t["eval"] is None), None)
    return {
        "id": iv["id"], "role": iv["role"], "mode": iv["mode"], "persona": iv["persona"],
        "difficulty": iv["difficulty"], "status": iv["status"],
        "greeting": greeting(user["name"], iv),
        "turn": public_turn(current) if current else None,
        "progress": progress(iv, turns),
        "ai": llm.is_available(),
    }


class AnswerIn(BaseModel):
    idx: int | None = Field(None, ge=0)  # the question being answered, to catch stale tabs
    answer: str = Field("", max_length=12000)
    duration_sec: float | None = Field(None, ge=0, le=3600)
    code: str | None = Field(None, max_length=20000)
    tests_passed: int | None = Field(None, ge=0)
    tests_total: int | None = Field(None, ge=0)
    skipped: bool = False


ALREADY_ANSWERED = "This question was already answered, maybe in another tab. Refresh the page to continue."


@app.post("/api/interviews/{interview_id}/answer")
async def submit_answer(interview_id: int, body: AnswerIn, user: dict = Depends(auth.current_user)):
    with db.connect() as conn:
        iv = get_interview(conn, interview_id, user)
        if iv["status"] != "active":
            raise HTTPException(400, "This interview has already finished")
        turns = get_turns(conn, interview_id)
        current = next((t for t in turns if t["eval"] is None), None)
        if current is None:
            raise HTTPException(400, "No open question")
        if body.idx is not None and body.idx != current["idx"]:
            raise HTTPException(409, ALREADY_ANSWERED)

        answer = "" if body.skipped else body.answer.strip()
        metrics = analysis.delivery_metrics(answer, body.duration_sec)
        coding = None
        if current["qtype"] == "coding":
            coding = {"code": "" if body.skipped else (body.code or ""),
                      "tests_passed": body.tests_passed or 0, "tests_total": body.tests_total or 0}
        followups_used = sum(1 for t in turns if t["kind"] == "followup")
        follow_up_allowed = (not body.skipped and current["kind"] == "main"
                             and followups_used < max(1, math.ceil(len(iv["plan"]) / 2)))

        evaluation = await engine.evaluate(iv, current, answer, metrics, coding, follow_up_allowed, turns)
        # Only the first of two simultaneous submissions may record its answer and move the interview on.
        saved = conn.execute(
            "UPDATE turns SET answer=?, code=?, duration_sec=?, metrics_json=?, eval_json=?"
            " WHERE id=? AND eval_json IS NULL",
            (answer, coding["code"] if coding else None, body.duration_sec, db.dumps(metrics),
             db.dumps(evaluation), current["id"]))
        if saved.rowcount == 0:
            raise HTTPException(409, ALREADY_ANSWERED)

        next_idx = current["idx"] + 1
        if evaluation["action"] == "follow_up":
            item = {"qtype": "technical" if current["qtype"] == "coding" else current["qtype"],
                    "question": evaluation["follow_up_question"],
                    "key_points": evaluation["missing_points"], "meta": {"follow_up_of": current["idx"]}}
            new_turn = insert_turn(conn, interview_id, next_idx, current["main_no"], "followup", item)
        elif current["main_no"] < len(iv["plan"]):
            conn.commit()  # don't hold the SQLite write lock while waiting on the AI
            turns_now = [dict(t, answer=answer, eval=evaluation) if t["idx"] == current["idx"] else t for t in turns]
            await engine.adapt_next(iv["plan"], current["main_no"], iv, evaluation["action"],
                                    turns_now, db.loads(user.get("profile_json"), None))
            conn.execute("UPDATE interviews SET plan_json = ? WHERE id = ?", (db.dumps(iv["plan"]), interview_id))
            new_turn = insert_turn(conn, interview_id, next_idx, current["main_no"] + 1, "main",
                                   iv["plan"][current["main_no"]])
        else:
            await finalize(conn, iv)
            return {"done": True, "ack": "That's the end of our interview. Thank you! Your report is ready."}

        turns = get_turns(conn, interview_id)
    return {"done": False, "ack": evaluation["acknowledgement"], "turn": public_turn(new_turn),
            "progress": progress(iv, turns)}


@app.post("/api/interviews/{interview_id}/end")
async def end_interview(interview_id: int, user: dict = Depends(auth.current_user)):
    with db.connect() as conn:
        iv = get_interview(conn, interview_id, user)
        if iv["status"] != "active":
            return {"done": True}
        conn.execute("DELETE FROM turns WHERE interview_id = ? AND eval_json IS NULL", (interview_id,))
        if not conn.execute("SELECT 1 FROM turns WHERE interview_id = ?", (interview_id,)).fetchone():
            conn.execute("DELETE FROM interviews WHERE id = ?", (interview_id,))
            return {"done": True, "deleted": True}
        await finalize(conn, iv)
    return {"done": True}


@app.get("/api/interviews/{interview_id}/report")
def get_report(interview_id: int, user: dict = Depends(auth.current_user)):
    with db.connect() as conn:
        iv = get_interview(conn, interview_id, user)
        if iv["status"] != "completed":
            raise HTTPException(400, "This interview isn't finished yet")
        turns = get_turns(conn, interview_id)
    return {
        "interview": {k: iv[k] for k in ("id", "role", "mode", "difficulty", "persona", "created_at",
                                         "completed_at", "evaluator")},
        "report": iv["report"],
        "turns": [{"idx": t["idx"], "main_no": t["main_no"], "kind": t["kind"], "qtype": t["qtype"],
                   "question": t["question"], "answer": t["answer"], "code": t["code"],
                   "metrics": t["metrics"], "eval": t["eval"],
                   "personalised": bool(t["meta"].get("personalised")), "adapted": t["meta"].get("adapted")}
                  for t in turns],
    }


@app.delete("/api/interviews/{interview_id}")
def delete_interview(interview_id: int, user: dict = Depends(auth.current_user)):
    with db.connect() as conn:
        get_interview(conn, interview_id, user)
        conn.execute("DELETE FROM interviews WHERE id = ?", (interview_id,))
    return {"ok": True}


@app.get("/api/stats")
def stats(user: dict = Depends(auth.current_user)):
    with db.connect() as conn:
        rows = conn.execute(
            "SELECT id, role, overall_score, completed_at, report_json FROM interviews"
            " WHERE user_id = ? AND status = 'completed' ORDER BY completed_at", (user["id"],)).fetchall()
    trend = [{"id": r["id"], "role": r["role"], "score": r["overall_score"], "date": r["completed_at"]} for r in rows]
    dims = {d: [] for d in analysis.DIMENSIONS}
    for r in rows:
        rep = db.loads(r["report_json"], {})
        for d in dims:
            if rep.get("dimensions", {}).get(d):
                dims[d].append(rep["dimensions"][d])
    scores = [t["score"] for t in trend if t["score"] is not None]
    return {
        "count": len(trend),
        "average": round(sum(scores) / len(scores), 1) if scores else None,
        "best": max(scores) if scores else None,
        "latest": scores[-1] if scores else None,
        "trend": trend[-20:],
        "dimensions": {d: round(sum(v) / len(v), 2) if v else None for d, v in dims.items()},
    }


app.mount("/", StaticFiles(directory=config.FRONTEND_DIR, html=True), name="frontend")
