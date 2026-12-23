"""Regression tests. Run from the project root:  python -m unittest discover -s tests -t .

They use a temporary database and offline scoring, so no real data or AI quota is touched.
"""
import asyncio
import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

os.environ["LLM_PROVIDER"] = "offline"
# Lets the file also be run directly (e.g. the editor's Run button), not only with -m unittest.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend import config  # noqa: E402

_tmp = tempfile.TemporaryDirectory()
config.DB_PATH = Path(_tmp.name) / "test.db"

from fastapi import HTTPException  # noqa: E402

from backend import ats, db, main, resume  # noqa: E402


def tearDownModule():
    _tmp.cleanup()


class SkillMatching(unittest.TestCase):
    def test_synonyms_match(self):
        h = ats.heuristic_check("PostgreSQL, Kubernetes, JavaScript", "We use Postgres, K8s and JS.")
        self.assertEqual(h["missing_keywords"], [])
        self.assertEqual(h["keyword_match"], 100)

    def test_everyday_words_are_not_skills(self):
        jd = ("Go the extra mile with the rest of the business, e.g. in Spring 2025. You will excel, express ideas "
              "and react swiftly. Our go-to-market team is growing. Acme is great, e.g. Acme values people.")
        self.assertEqual(ats.jd_keywords(jd), [])

    def test_ambiguous_skills_are_still_found(self):
        for skill, text in [("go", "Experience with Go."), ("go", "python, go, sql"), ("go", "golang services"),
                            ("go", "Go developer"), ("rest", "Build REST APIs"), ("rest", "RESTful services"),
                            ("excel", "Tools: Excel"), ("express", "Node.js, Express.js"), ("react", "React and Redux"),
                            ("spring", "Java, Spring"), ("swift", "Swift\nKotlin")]:
            with self.subTest(text=text):
                self.assertTrue(resume.has_skill(skill, text))

    def test_node_js_is_not_javascript(self):
        self.assertFalse(resume.has_skill("javascript", "Node.js"))
        self.assertFalse(resume.has_skill("java", "JavaScript"))

    def test_repeated_requirement_is_kept(self):
        self.assertIn("negotiation", ats.jd_keywords("Strong negotiation is key. Daily negotiation with vendors."))


class Phone(unittest.TestCase):
    def test_dates_are_not_phones(self):
        for text in ("2019 - 2023", "2023 2019 - 2023", "2020 \u2013 2022"):
            self.assertFalse(ats._has_phone(text), text)

    def test_real_phones(self):
        for text in ("+91 9876543210", "98765 43210", "(555) 123-4567", "+1 555-123-4567"):
            self.assertTrue(ats._has_phone(text), text)


class InterviewFlow(unittest.TestCase):
    count = 0

    def setUp(self):
        InterviewFlow.count += 1
        with db.connect() as conn:
            uid = conn.execute("INSERT INTO users (username, name, pw_hash, salt, created_at) VALUES (?, 'T', '', '', '')",
                               (f"t{self.count}",)).lastrowid
            self.user = dict(conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone())
        body = main.InterviewIn(role=main.engine.ROLES[0], n_questions=3)
        self.iv = asyncio.run(main.create_interview(body, self.user))["id"]

    def answer(self, idx):
        return main.submit_answer(self.iv, main.AnswerIn(idx=idx, skipped=True), self.user)

    def test_full_interview(self):
        for idx in range(3):
            res = asyncio.run(self.answer(idx))
        self.assertTrue(res["done"])
        self.assertIn("overall_score", main.get_report(self.iv, self.user)["report"])

    def test_stale_tab_is_rejected(self):
        asyncio.run(self.answer(0))
        with self.assertRaises(HTTPException) as cm:
            asyncio.run(self.answer(0))
        self.assertEqual(cm.exception.status_code, 409)

    def test_simultaneous_submissions_make_one_next_question(self):
        real = main.engine.evaluate

        async def slow(*args):
            await asyncio.sleep(0.05)
            return await real(*args)

        async def both():
            return await asyncio.gather(self.answer(0), self.answer(0), return_exceptions=True)

        with mock.patch.object(main.engine, "evaluate", slow):
            results = asyncio.run(both())
        self.assertEqual([r.status_code for r in results if isinstance(r, HTTPException)], [409])
        with db.connect() as conn:
            self.assertEqual([t["idx"] for t in main.get_turns(conn, self.iv)], [0, 1])

    def test_database_rejects_duplicate_turns(self):
        with self.assertRaises(sqlite3.IntegrityError), db.connect() as conn:
            conn.execute("INSERT INTO turns (interview_id, idx, main_no, kind, qtype, question, created_at)"
                         " VALUES (?, 0, 1, 'main', 'hr', 'q', '')", (self.iv,))

    def test_ats_and_interview_accept_the_same_jd(self):
        jd = "x" * main.JD_MAX
        main.AtsIn(jd=jd)
        main.InterviewIn(role="r", jd=jd)


if __name__ == "__main__":
    unittest.main()
