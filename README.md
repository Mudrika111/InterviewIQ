# InterviewIQ: AI-Powered Mock Interview Platform

A full-stack web app that runs a realistic **voice-based mock interview**. It builds questions from your
resume and a job description, asks **adaptive follow-up questions**, runs a **live coding round**, and gives a
detailed **rubric-scored feedback report** with delivery analytics.

It is **100% free** and **light on your laptop**: the AI runs on a free cloud API, while speech recognition,
text-to-speech and the Python code sandbox all run in the browser. Your laptop only runs a small Python
server: no GPU, no Docker, no local AI model.

---

## Features

| Feature | How it works |
|---|---|
| 🎙️ Voice interview | The interviewer speaks questions (browser `speechSynthesis`); you answer out loud (Web Speech API) with a live transcript |
| 🤖 AI-written interview | With an AI key, every spoken question is written fresh for your role, difficulty and persona (the bank is only a fallback) |
| 📄 Resume-aware questions | Upload a PDF; the AI extracts skills and projects and asks about *your* work |
| 🎯 ATS resume score | Paste a job description to get a 0-100 match score, matched / missing keywords, a category breakdown, improvement tips and AI bullet rewrites (keyword checks work offline too) |
| 🧾 Job-description tailoring | Paste a JD to get questions targeted at it |
| 💬 Go-with-the-flow conversation | With AI, every next question is written live: it bridges from your last answer and picks up on tools or projects you mentioned, while still covering the planned topics |
| ⏱️ Up to 1-hour interviews | Choose 10 / 20 / 30 / 45 / 60 minutes (5 to 24 questions plus follow-ups); long interviews ramp from warm-up to deep-dive and close with HR questions |
| 🤝 HR round | A dedicated HR interview (motivation, strengths and weaknesses, salary, notice period, culture fit, conflict), scored by an "HR manager" rubric |
| 🧠 Adaptive follow-ups | Vague or incomplete answer → a probing follow-up question |
| 📈 Adaptive difficulty | Strong answer → the AI writes a harder next question; struggling → an easier one (aware of the conversation so far) |
| 🔁 Resilient AI calls | Rate limits / server errors are retried; if both Groq and Gemini keys are set, the other one is used as a backup |
| 💻 Live coding round | Python runs **in your browser** (Pyodide, WebAssembly) against test cases, with a timeout for infinite loops |
| 🎯 Rubric scoring | Every answer scored 1–5 on Accuracy, Depth, Clarity and Relevance, with a quoted evidence sentence |
| ⭐ STAR analysis | Behavioral answers checked for Situation / Task / Action / Result |
| 🗣️ Delivery analytics | Words per minute, filler words ("um", "like", "basically"…), answer length |
| 🧑‍💼 Interviewer personas | Friendly, Neutral or Strict |
| 📊 Dashboard | Score trend chart, skill breakdown, interview history |
| 📑 Report | Overall score, verdict, strengths, improvements, model answers; exportable as PDF |
| 🛟 Offline fallback | With no AI key (or if the API fails mid-interview) a rule-based evaluator takes over, so the interview never breaks |

---

## Architecture

```
┌──────────────────────── Browser (does the heavy lifting) ───────────────────────┐
│  Plain HTML/CSS/JS SPA                                                         │
│  • Web Speech API  → live speech-to-text                                       │
│  • speechSynthesis → interviewer voice                                         │
│  • Pyodide (Web Worker) → runs candidate's Python code against tests           │
│  • Live metrics (word count, WPM, fillers)                                     │
└───────────────────────────────┬────────────────────────────────────────────────┘
                                │ REST (JSON)
┌───────────────────────────────▼────────────────────────────────────────────────┐
│  FastAPI backend (Python)                                                      │
│  • auth.py       accounts, PBKDF2 password hashing, bearer tokens              │
│  • resume.py     PDF → text → structured profile (AI, keyword fallback)        │
│  • interview.py  ORCHESTRATOR (state machine):                                 │
│                    plan → ask → evaluate → follow-up / adapt / next → report   │
│  • analysis.py   delivery metrics, STAR detection, rule-based evaluator        │
│  • llm.py        provider layer: Groq | Gemini | Ollama | offline              │
│  • db.py         SQLite (single file, no DB server)                            │
└───────────────────────────────┬────────────────────────────────────────────────┘
                                │ HTTPS (free tier)
                       Groq / Gemini LLM API
```

**Design decision:** the backend owns the interview flow; the LLM is used only for three narrow jobs
(personalise questions, evaluate an answer and decide the next move, write the debrief). That gives
predictable behaviour, about N+2 API calls per interview (well inside free limits), and a clean fallback
for each job.

---

## Setup (about 5 minutes)

> ⚠️ Put the project in a **short path** such as `C:\projects\interviewiq`. Deep folders can break
> `pip install` on Windows (long-path limit).

1. Install **Python 3.10+** from python.org (tick "Add Python to PATH").
2. Get a **free AI key** (optional but recommended):
   - **Groq** (fastest): sign up at https://console.groq.com, then create a key under *API Keys*.
   - or **Gemini**: https://aistudio.google.com/apikey
3. Copy `.env.example` to `.env` and paste your key after `GROQ_API_KEY=` (or `GEMINI_API_KEY=`).
4. Start the app:
   - **Easiest:** double-click `start.bat`. It sets everything up the first time and opens the browser.
   - **Manual:**
     ```powershell
     python -m venv .venv
     .venv\Scripts\python -m pip install -r requirements.txt
     .venv\Scripts\python -m uvicorn backend.main:app --port 8000
     ```
     Then open http://localhost:8000
5. Use **Chrome or Edge** for voice answers (Firefox doesn't support speech recognition; you can still type).

The top bar shows which evaluator is active: `AI: groq · llama-3.3-70b-versatile` or `Offline scoring mode`.

---

## Project structure

```
interviewiq/
├── backend/
│   ├── main.py              API routes
│   ├── interview.py         orchestrator, prompts, adaptive logic, report builder
│   ├── analysis.py          delivery metrics, STAR detection, rule-based evaluator
│   ├── llm.py               AI provider layer with fallback
│   ├── resume.py            PDF parsing and profile extraction
│   ├── auth.py              accounts and tokens
│   ├── db.py                SQLite schema and helpers
│   ├── config.py            settings / .env loading
│   └── question_bank.json   59 curated questions (5 roles, behavioral, 8 coding problems with tests)
├── frontend/
│   ├── index.html
│   ├── styles.css
│   └── app.js               SPA: auth, dashboard, setup, interview room, report
├── data/                    SQLite database (created automatically)
├── requirements.txt
├── .env.example
└── start.bat
```

### API overview

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | Accounts |
| POST | `/api/resume` (PDF) · `/api/resume/text` | Upload and parse resume |
| POST | `/api/interviews` | Create interview (plans and personalises questions) |
| GET | `/api/interviews/{id}` | Current state / question |
| POST | `/api/interviews/{id}/answer` | Submit answer → evaluation → next question or finish |
| POST | `/api/interviews/{id}/end` | End early and generate report |
| GET | `/api/interviews/{id}/report` | Full report |
| GET | `/api/stats` | Dashboard statistics |

Interactive API docs: http://localhost:8000/docs

---

## Extending the question bank

Add entries to `backend/question_bank.json`. Each question has `type` (technical, behavioral or coding),
`roles`, `difficulty` (1–3), `tags` (matched against resume skills) and `key_points` (what an ideal answer
covers; used by both evaluators). Coding questions also need `function`, `starter` and `tests`.

Good free sources for more questions: Kaggle datasets (search "interview questions") — check each
dataset's licence and cite it in your report.

---

## For your project report (research component)

The app has **two evaluators** (an LLM and the rule-based baseline), which makes a strong evaluation
chapter possible:

1. **Validation study:** have 15–20 students take an interview. Two human raters (e.g. faculty) score the
   same answers using the same rubric. Compute agreement between AI and humans (Pearson correlation,
   Cohen's kappa) and compare **LLM vs. rule-based vs. human**.
2. **Model comparison:** switch `GROQ_MODEL` (e.g. a small 8B model vs. a 70B model) or the provider, and
   compare score agreement and latency.
3. **User study:** SUS usability questionnaire and before/after self-rated interview confidence.
4. **Ethics:** speech-to-text accuracy across accents, bias in resume-based questions, data privacy (the
   database stays local, but answers go to the AI provider and Chrome's speech recognition sends audio to
   Google; Ollama and Whisper are fully offline alternatives), and "practice tool, not a hiring tool".

All scores are stored in `data/interviewiq.db` (SQLite), so you can export them for analysis with
`pandas.read_sql`.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `pip install` fails with "No such file or directory" | Move the project to a short path like `C:\projects\interviewiq` |
| Mic button greyed out | Use Chrome or Edge; allow microphone access in the address bar |
| "Offline scoring mode" even with a key | Check `.env` is in the project root and restart the server |
| AI answers stop mid-interview | Free-tier rate limit; the app automatically falls back to the rule-based evaluator. Wait a minute or switch provider |
| Coding "Run tests" slow the first time | Python (~10 MB) downloads once and is then cached by the browser |
| A model name stops working | Providers retire models; set `GROQ_MODEL` / `GEMINI_MODEL` in `.env` to a current one from the provider's model list |

---

## Future scope

- Webcam analysis of eye contact and posture with MediaPipe (runs in the browser)
- Recruiter mode: shareable interview links and candidate ranking
- More languages for the coding round (JavaScript runs natively in the browser)
- Multilingual interviews (Hindi and other languages via Web Speech API language codes)
- Deployment: frontend and backend on a free tier (e.g. Render or Hugging Face Spaces)
