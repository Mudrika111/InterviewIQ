"""SQLite storage. A single file in data/, no database server needed."""
import json
import logging
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    pw_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    profile_json TEXT,
    resume_text TEXT,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tokens (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS interviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    mode TEXT NOT NULL,
    difficulty INTEGER NOT NULL,
    n_questions INTEGER NOT NULL,
    include_coding INTEGER NOT NULL DEFAULT 0,
    persona TEXT NOT NULL DEFAULT 'friendly',
    jd TEXT,
    plan_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    overall_score REAL,
    report_json TEXT,
    evaluator TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT
);
CREATE TABLE IF NOT EXISTS turns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    interview_id INTEGER NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    main_no INTEGER NOT NULL,
    kind TEXT NOT NULL,
    qtype TEXT NOT NULL,
    question TEXT NOT NULL,
    key_points_json TEXT NOT NULL DEFAULT '[]',
    meta_json TEXT NOT NULL DEFAULT '{}',
    answer TEXT,
    code TEXT,
    duration_sec REAL,
    metrics_json TEXT,
    eval_json TEXT,
    created_at TEXT NOT NULL
);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def init() -> None:
    with connect() as conn:
        conn.executescript(SCHEMA)
        try:
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS turns_interview_idx ON turns (interview_id, idx)")
        except sqlite3.IntegrityError:
            # An older database already holds duplicates. Keep the data; submit_answer still blocks new ones.
            logging.getLogger("interviewiq.db").warning("Duplicate turns found; unique index not created")


@contextmanager
def connect():
    conn = sqlite3.connect(config.DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def loads(value, default):
    if value in (None, ""):
        return default
    try:
        return json.loads(value)
    except (TypeError, json.JSONDecodeError):
        return default


def dumps(value) -> str:
    return json.dumps(value, ensure_ascii=False)
