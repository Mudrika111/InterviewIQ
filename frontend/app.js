/* InterviewIQ frontend: plain JavaScript, no build step. */
"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $("#app");

const state = { me: null, config: null, cleanup: [] };

const ROLE_ICONS = {
  "Software Engineer": "💻", "Frontend Developer": "🎨", "Backend Developer": "🗄️",
  "Data Analyst": "📊", "Data Scientist / ML Engineer": "🧠",
};
const DIM_LABELS = { correctness: "Accuracy", depth: "Depth", clarity: "Clarity", relevance: "Relevance" };
const TYPE_LABELS = { technical: "Technical", behavioral: "Behavioral", coding: "Coding", hr: "HR" };
// Interview length -> number of main questions (about 2.5 min each including follow-ups)
const LENGTHS = [[5, "10 min"], [8, "20 min"], [12, "30 min"], [18, "45 min"], [24, "1 hour"]];

// ------------------------------------------------------------------ utilities

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function toast(message, isError = false) {
  const el = $("#toast");
  el.textContent = message;
  el.className = "toast" + (isError ? " error" : "");
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 3800);
}

async function api(path, { method = "GET", body, form } = {}) {
  const headers = {};
  const token = localStorage.getItem("iq_token");
  if (token) headers.Authorization = "Bearer " + token;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
  const res = await fetch(path, { method, headers, body: payload });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (res.status === 401 && !path.startsWith("/api/auth")) {
    localStorage.removeItem("iq_token");
    state.me = null;
    location.hash = "#/login";
    throw new Error("Please sign in again");
  }
  if (!res.ok) {
    let detail = data?.detail ?? res.statusText;
    if (Array.isArray(detail)) detail = detail.map((d) => d.msg).join(", ");
    throw new Error(detail);
  }
  return data;
}

function scoreClass(score100) {
  if (score100 == null) return "";
  return score100 >= 75 ? "good" : score100 >= 50 ? "warn" : "bad";
}

function scoreBadge(score100) {
  if (score100 == null) return '<span class="chip">n/a</span>';
  const c = scoreClass(score100);
  return `<span class="score-badge chip ${c}">${Math.round(score100)}</span>`;
}

function fmtDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function loading(text = "Loading…") {
  app.innerHTML = `<div class="center-load"><div class="spinner dark"></div><div>${esc(text)}</div></div>`;
}

function runCleanup() {
  state.cleanup.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
  state.cleanup = [];
}

function prefs() {
  return Object.assign({ voice: true, lang: "en-IN" }, JSON.parse(localStorage.getItem("iq_prefs") || "{}"));
}
function savePrefs(p) { localStorage.setItem("iq_prefs", JSON.stringify(p)); }

// ------------------------------------------------------------------ router

const routes = [
  [/^#\/login$/, renderAuth, false],
  [/^#\/?$/, renderDashboard, true],
  [/^#\/new$/, renderSetup, true],
  [/^#\/ats$/, renderAts, true],
  [/^#\/interview\/(\d+)$/, renderInterview, true],
  [/^#\/report\/(\d+)$/, renderReport, true],
];

async function router() {
  runCleanup();
  window.speechSynthesis?.cancel();
  const hash = location.hash || "#/";
  const route = routes.find(([re]) => re.test(hash)) || routes[1];
  const [re, render, needsAuth] = route;
  if (needsAuth && !state.me) {
    if (!localStorage.getItem("iq_token")) { location.hash = "#/login"; return; }
    try { state.me = await api("/api/me"); } catch { return; }
  }
  if (!needsAuth && state.me) { location.hash = "#/"; return; }
  updateNav(hash);
  try {
    await render(...(hash.match(re) || []).slice(1));
  } catch (err) {
    app.innerHTML = `<div class="card empty"><div class="big">⚠️</div><p>${esc(err.message)}</p><a class="btn" href="#/">Back to dashboard</a></div>`;
  }
  window.scrollTo(0, 0);
}

function updateNav(hash) {
  const nav = $("#nav");
  nav.hidden = !state.me;
  if (!state.me) return;
  $("#nav-user").textContent = state.me.name;
  $$(".nav-links a").forEach((a) => a.classList.toggle("active",
    (a.dataset.route === "dashboard" && (hash === "#/" || hash === "")) || (a.dataset.route === "new" && hash === "#/new") || (a.dataset.route === "ats" && hash === "#/ats")));
  const pill = $("#ai-pill");
  if (state.config) {
    pill.textContent = state.config.ai ? `AI: ${state.config.provider} · ${state.config.model}` : "Offline scoring mode";
    pill.classList.toggle("off", !state.config.ai);
    pill.title = state.config.ai ? "Answers are evaluated by an AI model" : "No AI key set: answers are scored with the built-in rule-based evaluator. See README to add a free key.";
  }
}

$("#logout-btn").addEventListener("click", async () => {
  try { await api("/api/auth/logout", { method: "POST" }); } catch { /* ignore */ }
  localStorage.removeItem("iq_token");
  state.me = null;
  location.hash = "#/login";
});

// ------------------------------------------------------------------ auth

function renderAuth() {
  app.innerHTML = `
  <section class="auth">
    <div class="auth-hero">
      <span class="chip primary">AI-powered mock interviews</span>
      <h1 class="mt">Practice interviews that <em>talk back</em>.</h1>
      <p class="lead">InterviewIQ runs a realistic voice interview built from your resume, asks adaptive follow-up questions,
      and gives you a detailed, evidence-based feedback report.</p>
      <div class="features">
        <div class="feature"><div class="ico">🎙️</div><div><b>Voice interviews</b><span>Speak your answers, get live transcription</span></div></div>
        <div class="feature"><div class="ico">🧠</div><div><b>Adaptive follow-ups</b><span>Vague answer? Expect a probing question</span></div></div>
        <div class="feature"><div class="ico">📄</div><div><b>Resume-aware</b><span>Questions about your own projects</span></div></div>
        <div class="feature"><div class="ico">💻</div><div><b>Live coding round</b><span>Run Python tests in your browser</span></div></div>
        <div class="feature"><div class="ico">📈</div><div><b>Delivery analytics</b><span>Pace, filler words, STAR structure</span></div></div>
        <div class="feature"><div class="ico">🎯</div><div><b>Rubric scoring</b><span>Accuracy, depth, clarity, relevance</span></div></div>
      </div>
    </div>
    <div class="card auth-card">
      <div class="seg" id="auth-tabs"><button class="on" data-tab="login">Sign in</button><button data-tab="register">Create account</button></div>
      <form id="auth-form" class="stack" autocomplete="on">
        <label class="field" id="name-field" hidden>Full name<input type="text" name="name" autocomplete="name" /></label>
        <label class="field">Username<input type="text" name="username" required autocomplete="username" /></label>
        <label class="field">Password<input type="password" name="password" required autocomplete="current-password" /></label>
        <div class="error-text" id="auth-error"></div>
        <button class="btn lg" style="width:100%" id="auth-submit">Sign in</button>
      </form>
      <p class="small muted mt" style="text-align:center">Your data stays on this computer, in a local database file.</p>
    </div>
  </section>`;

  let tab = "login";
  $$("#auth-tabs button").forEach((b) => b.addEventListener("click", (e) => {
    e.preventDefault();
    tab = b.dataset.tab;
    $$("#auth-tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $("#name-field").hidden = tab !== "register";
    $("#auth-submit").textContent = tab === "login" ? "Sign in" : "Create account";
    $("#auth-error").textContent = "";
  }));

  $("#auth-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = $("#auth-submit");
    btn.disabled = true;
    try {
      const body = { username: f.get("username").trim(), password: f.get("password") };
      if (tab === "register") body.name = f.get("name").trim() || body.username;
      const { token } = await api(`/api/auth/${tab}`, { method: "POST", body });
      localStorage.setItem("iq_token", token);
      state.me = await api("/api/me");
      location.hash = "#/";
    } catch (err) {
      $("#auth-error").textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
}

// ------------------------------------------------------------------ dashboard

function lineChart(points) {
  if (points.length < 2) {
    return `<div class="empty small"><div class="big">📈</div>Complete at least two interviews to see your progress trend.</div>`;
  }
  const W = 640, H = 220, pl = 34, pr = 16, pt = 14, pb = 28;
  const x = (i) => pl + (i * (W - pl - pr)) / (points.length - 1);
  const y = (v) => pt + (1 - v / 100) * (H - pt - pb);
  const grid = [0, 25, 50, 75, 100].map((v) =>
    `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="#eef0f4"/><text x="${pl - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#94a3b8">${v}</text>`).join("");
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(" ");
  const area = `${path} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const step = Math.ceil(points.length / 6);
  const labels = points.map((p, i) => (i % step === 0 || i === points.length - 1)
    ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#94a3b8">${esc(fmtDate(p.date).split(" ").slice(0, 2).join(" "))}</text>` : "").join("");
  const dots = points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.score)}" r="4.5" fill="#fff" stroke="#4f46e5" stroke-width="2.5"><title>${esc(p.role)}: ${p.score}</title></circle>`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Score trend">
    <defs><linearGradient id="ga" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#6366f1" stop-opacity=".22"/><stop offset="1" stop-color="#6366f1" stop-opacity="0"/></linearGradient></defs>
    ${grid}<path d="${area}" fill="url(#ga)"/><path d="${path}" fill="none" stroke="#4f46e5" stroke-width="2.5" stroke-linejoin="round"/>${dots}${labels}</svg>`;
}

function dimBars(dims, max = 5) {
  return Object.entries(DIM_LABELS).map(([k, label]) => {
    const v = dims?.[k];
    const pct = v ? (v / max) * 100 : 0;
    const cls = v == null ? "" : pct >= 75 ? "good" : pct >= 50 ? "warn" : "bad";
    return `<div class="bar-row"><span>${label}</span><div class="bar ${cls}"><i style="width:${pct}%"></i></div><b>${v ?? "–"}</b></div>`;
  }).join("");
}

function resumeCard(profile) {
  if (!profile) {
    return `
      <h3>Your resume</h3>
      <p class="muted small">Upload your resume so the interviewer can ask about <b>your</b> projects and skills.</p>
      <div class="dropzone" id="dropzone"><div style="font-size:26px">📄</div><button type="button" class="btn">⬆ Upload resume (PDF)</button><div class="small muted" style="margin-top:8px">or drag &amp; drop it here · PDF, up to 5 MB</div></div>
      <input type="file" id="resume-file" accept="application/pdf" hidden />
      <details class="mt small"><summary class="muted" style="cursor:pointer">Or paste resume text</summary>
        <textarea id="resume-text" placeholder="Paste your resume here…" class="mt"></textarea>
        <button class="btn sm mt" id="resume-text-btn">Save resume text</button></details>`;
  }
  const skills = (profile.skills || []).slice(0, 18).map((s) => `<span class="chip primary">${esc(s)}</span>`).join("");
  const projects = (profile.projects || []).slice(0, 3).map((p) => `<li><b>${esc(p.name)}</b> <span class="muted">${esc(p.description || "")}</span></li>`).join("");
  return `
    <div class="row between"><h3 style="margin:0">Your resume</h3><button class="btn ghost sm" id="resume-remove">Remove</button></div>
    ${profile.summary ? `<p class="small muted mt">${esc(profile.summary)}</p>` : ""}
    <div class="small muted mt">Detected skills ${profile.parsed_by === "keywords" ? "(keyword match)" : "(AI-extracted)"}</div>
    <div class="chips mt" style="margin-top:6px">${skills || '<span class="muted small">None detected</span>'}</div>
    ${projects ? `<div class="small muted mt">Projects</div><ul class="clean small">${projects}</ul>` : ""}`;
}

async function renderDashboard() {
  loading();
  const [stats, interviews] = await Promise.all([api("/api/stats"), api("/api/interviews")]);
  const first = state.me.name.split(" ")[0];
  const active = interviews.find((i) => i.status === "active");
  app.innerHTML = `
    <div class="hero">
      <div><h1>Welcome back, ${esc(first)} 👋</h1><p class="muted" style="margin:0">${stats.count ? `You've completed ${stats.count} mock interview${stats.count > 1 ? "s" : ""}. Keep the streak going.` : "Ready for your first mock interview? It takes about 10 minutes."}</p></div>
      <div class="row">${active ? `<a class="btn ghost" href="#/interview/${active.id}">Resume unfinished interview</a>` : ""}<a class="btn ghost lg" href="#/ats">🎯 Check ATS score</a><a class="btn lg" href="#/new">＋ Start a mock interview</a></div>
    </div>
    <div class="grid g4">
      <div class="card stat"><div class="label">Interviews completed</div><div class="value">${stats.count}</div></div>
      <div class="card stat"><div class="label">Average score</div><div class="value">${stats.average ?? "–"}<small>${stats.average != null ? " /100" : ""}</small></div></div>
      <div class="card stat"><div class="label">Best score</div><div class="value">${stats.best ?? "–"}<small>${stats.best != null ? " /100" : ""}</small></div></div>
      <div class="card stat"><div class="label">Latest score</div><div class="value">${stats.latest ?? "–"}<small>${stats.latest != null ? " /100" : ""}</small></div></div>
    </div>
    <div class="grid g3 mt">
      <div class="card chart span2"><h3>Score trend</h3>${lineChart(stats.trend)}</div>
      <div class="card"><h3>Skill breakdown</h3><p class="small muted">Average rubric scores (out of 5)</p><div class="stack">${dimBars(stats.dimensions)}</div></div>
    </div>
    <div class="grid g3 mt">
      <div class="card span2">
        <h3>Interview history</h3>
        ${interviews.length ? `<table><thead><tr><th>Date</th><th>Role</th><th>Type</th><th>Score</th><th></th></tr></thead><tbody>
          ${interviews.map((iv) => `<tr>
            <td>${fmtDate(iv.created_at)}</td>
            <td>${ROLE_ICONS[iv.role] || ""} ${esc(iv.role)}</td>
            <td><span class="chip">${esc(iv.mode)}</span> <span class="chip">L${iv.difficulty}</span></td>
            <td>${iv.status === "completed" ? scoreBadge(iv.overall_score) : '<span class="chip warn">In progress</span>'}</td>
            <td style="text-align:right;white-space:nowrap">
              ${iv.status === "completed" ? `<a class="btn ghost sm" href="#/report/${iv.id}">Report</a>` : `<a class="btn ghost sm" href="#/interview/${iv.id}">Continue</a>`}
              <button class="btn danger sm" data-del="${iv.id}" title="Delete">✕</button></td></tr>`).join("")}
          </tbody></table>` : `<div class="empty"><div class="big">🎤</div><p>No interviews yet.</p><a class="btn" href="#/new">Start your first one</a></div>`}
      </div>
      <div class="card" id="resume-card">${resumeCard(state.me.profile)}</div>
    </div>`;

  $$("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Delete this interview and its report?")) return;
    await api(`/api/interviews/${b.dataset.del}`, { method: "DELETE" });
    toast("Interview deleted");
    renderDashboard();
  }));
  bindResume();
}

function bindResume(onChange) {
  const card = $("#resume-card");
  if (!card) return;
  const refresh = (profile) => { state.me.profile = profile; card.innerHTML = resumeCard(profile); bindResume(onChange); onChange?.(profile); };
  const busy = (text) => { card.innerHTML = `<h3>Your resume</h3><div class="center-load" style="min-height:160px"><div class="spinner dark"></div><div>${text}</div></div>`; };

  const upload = async (file) => {
    if (!file) return;
    busy("Reading your resume…");
    const form = new FormData();
    form.append("file", file);
    try { const { profile } = await api("/api/resume", { method: "POST", form }); refresh(profile); toast("Resume analysed ✓"); }
    catch (err) { toast(err.message, true); refresh(null); }
  };

  $("#resume-remove")?.addEventListener("click", async () => {
    await api("/api/resume", { method: "DELETE" });
    refresh(null);
  });
  const dz = $("#dropzone");
  if (!dz) return;
  const input = $("#resume-file");
  dz.addEventListener("click", () => input.click());
  input.addEventListener("change", () => upload(input.files[0]));
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("drag"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("drag"));
  dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("drag"); upload(e.dataTransfer.files[0]); });
  $("#resume-text-btn").addEventListener("click", async () => {
    const text = $("#resume-text").value;
    busy("Reading your resume…");
    try { const { profile } = await api("/api/resume/text", { method: "POST", body: { text } }); refresh(profile); toast("Resume saved ✓"); }
    catch (err) { toast(err.message, true); refresh(null); }
  });
}

// ------------------------------------------------------------------ ATS score

const ATS_LABELS = { keywords: "Keywords", skills: "Skills", experience: "Experience", education: "Education", formatting: "Formatting" };

function renderAts() {
  app.innerHTML = `
  <div class="setup">
    <h1>ATS resume score</h1>
    <p class="muted">See how well your resume matches a job description the way an Applicant Tracking System and a recruiter would, and what to fix.</p>
    <div class="card mt" id="resume-card">${resumeCard(state.me.profile)}</div>
    <div class="card mt stack">
      <label class="field">Job description
        <textarea id="ats-jd" style="min-height:180px" placeholder="Paste the full job description here: responsibilities, requirements, nice-to-haves…">${esc(localStorage.getItem("iq_last_jd") || "")}</textarea></label>
      <div class="row" style="justify-content:flex-end"><button class="btn lg" id="ats-run">🎯 Check ATS score</button></div>
    </div>
    <div id="ats-result"></div>
  </div>`;
  bindResume();

  $("#ats-run").addEventListener("click", async () => {
    const jd = $("#ats-jd").value.trim();
    if (!state.me.profile) { toast("Upload your resume first", true); return; }
    if (!jd) { toast("Paste a job description first", true); return; }
    localStorage.setItem("iq_last_jd", jd);
    const btn = $("#ats-run");
    const out = $("#ats-result");
    btn.disabled = true;
    out.innerHTML = `<div class="card mt"><div class="center-load" style="min-height:160px"><div class="spinner dark"></div><div>${state.config.ai ? "AI is comparing your resume with the job description…" : "Comparing your resume with the job description…"}</div></div></div>`;
    try {
      const r = await api("/api/ats", { method: "POST", body: { jd } });
      out.innerHTML = atsResult(r);
      $("#ats-practice")?.addEventListener("click", () => { sessionStorage.setItem("iq_jd", jd); location.hash = "#/new"; });
      out.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      out.innerHTML = "";
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });
}

function atsResult(r) {
  const bars = Object.entries(ATS_LABELS).filter(([k]) => r.breakdown[k] != null).map(([k, label]) => {
    const v = r.breakdown[k];
    const cls = v >= 75 ? "good" : v >= 50 ? "warn" : "bad";
    return `<div class="bar-row"><span>${label}</span><div class="bar ${cls}"><i style="width:${v}%"></i></div><b>${v}</b></div>`;
  }).join("");
  const chips = (list, cls) => list.length ? list.map((k) => `<span class="chip ${cls}">${esc(k)}</span>`).join("") : '<span class="muted small">None</span>';
  const li = (list) => list.map((x) => `<li>${esc(x)}</li>`).join("");
  return `
  <div class="card mt">
    <div class="report-head">
      ${ring(r.score)}
      <div>
        <h2 style="margin:0 0 6px">${esc(r.verdict)}</h2>
        <p class="muted" style="margin:0 0 12px">${esc(r.summary)}</p>
        <div class="stack">${bars}</div>
        <p class="small muted" style="margin-bottom:0">Exact keyword match: ${r.checks.keyword_match}% · ${r.checks.word_count} words · analysed by ${esc(r.analysed_by)}</p>
      </div>
    </div>
  </div>
  <div class="grid g2 mt">
    <div class="card"><h3>✓ Matched keywords</h3><div class="chips">${chips(r.matched_keywords, "good")}</div></div>
    <div class="card"><h3>✗ Missing keywords</h3><p class="small muted">Add these only where they are true for you.</p><div class="chips">${chips(r.missing_keywords, "bad")}</div></div>
  </div>
  <div class="grid g2 mt">
    ${r.strengths.length ? `<div class="card"><h3>Strengths</h3><ul class="clean">${li(r.strengths)}</ul></div>` : ""}
    <div class="card ${r.strengths.length ? "" : "span2"}"><h3>How to improve</h3><ul class="clean">${li(r.improvements)}</ul></div>
  </div>
  ${r.bullet_rewrites.length ? `<div class="card mt"><h3>Suggested rewrites</h3>${r.bullet_rewrites.map((b) => `
    <div class="mt small">${b.before ? `<div class="muted">Before: ${esc(b.before)}</div>` : ""}<div><b>After:</b> ${esc(b.after)}</div></div>`).join("")}</div>` : ""}
  <div class="row mt" style="justify-content:flex-end"><button class="btn lg" id="ats-practice">🎤 Practice an interview for this job →</button></div>`;
}

// ------------------------------------------------------------------ setup

function segmented(name, options, value) {
  return `<div class="seg" data-seg="${name}">${options.map(([v, label]) =>
    `<button type="button" data-v="${v}" class="${String(v) === String(value) ? "on" : ""}">${label}</button>`).join("")}</div>`;
}

function renderSetup() {
  const roles = state.config.roles;
  const hasResume = !!state.me.profile;
  const p = prefs();
  const form = { role: roles[0], mode: "mixed", difficulty: 2, n_questions: 5, persona: "friendly", include_coding: false, use_resume: hasResume, jd: "" };
  const speechOK = !!(window.SpeechRecognition || window.webkitSpeechRecognition);

  app.innerHTML = `
  <div class="setup">
    <h1>Set up your interview</h1>
    <p class="muted">Choose the role and style. The interviewer adapts to your answers as you go.</p>
    <div class="card mt stack">
      <div><label class="field">Role</label>
        <div class="role-grid">${roles.map((r) => `<button type="button" class="role-card ${r === form.role ? "on" : ""}" data-role="${esc(r)}"><span class="e">${ROLE_ICONS[r] || "💼"}</span><b>${esc(r)}</b></button>`).join("")}</div></div>
      <div class="grid g2">
        <div><label class="field">Interview type</label>${segmented("mode", [["mixed", "Mixed"], ["technical", "Technical"], ["behavioral", "Behavioral"], ["hr", "🤝 HR round"]], form.mode)}</div>
        <div><label class="field">Difficulty</label>${segmented("difficulty", [[1, "Easy"], [2, "Medium"], [3, "Hard"]], form.difficulty)}</div>
        <div><label class="field">Interviewer style</label>${segmented("persona", [["friendly", "😊 Friendly"], ["neutral", "🙂 Neutral"], ["strict", "🧐 Strict"]], form.persona)}</div>
        <div><label class="field">Interview length <span class="hint" id="nq">(${form.n_questions} questions + follow-ups)</span></label>
          ${segmented("n_questions", LENGTHS, form.n_questions)}</div>
      </div>
      <div class="grid g2">
        <label class="toggle"><input type="checkbox" id="coding" /> Include a live coding question (Python)</label>
        <label class="toggle"><input type="checkbox" id="use-resume" ${hasResume ? "checked" : "disabled"} /> Ask about my resume <span class="muted small" id="no-resume">${hasResume ? "" : "(upload one below)"}</span></label>
      </div>
      <div class="card" id="resume-card" style="box-shadow:none">${resumeCard(state.me.profile)}</div>
      <label class="field">Job description <span class="hint">(optional: paste one to get questions tailored to it)</span>
        <textarea id="jd" placeholder="e.g. We're hiring a Backend Developer with experience in Python, REST APIs and PostgreSQL…"></textarea></label>
    </div>
    <div class="card mt stack">
      <h3 style="margin:0">Voice settings</h3>
      <div class="grid g2">
        <label class="toggle"><input type="checkbox" id="voice" ${p.voice ? "checked" : ""}/> Interviewer reads questions aloud</label>
        <label class="field">Speech recognition accent
          <select id="lang">${[["en-IN", "English (India)"], ["en-US", "English (US)"], ["en-GB", "English (UK)"]].map(([v, l]) => `<option value="${v}" ${p.lang === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      </div>
      ${speechOK ? "" : '<p class="small" style="color:var(--warn)">⚠️ Your browser doesn\'t support speech recognition, so you\'ll type your answers. Use Chrome or Edge to answer by voice.</p>'}
    </div>
    <div class="row mt" style="justify-content:flex-end"><a class="btn ghost" href="#/">Cancel</a><button class="btn lg" id="start">Start interview →</button></div>
  </div>`;

  const handoff = sessionStorage.getItem("iq_jd");
  if (handoff) { $("#jd").value = handoff; sessionStorage.removeItem("iq_jd"); }

  bindResume((profile) => {
    const cb = $("#use-resume");
    cb.disabled = !profile;
    cb.checked = !!profile;
    $("#no-resume").textContent = profile ? "" : "(upload one below)";
  });

  $$(".role-card").forEach((b) => b.addEventListener("click", () => {
    form.role = b.dataset.role;
    $$(".role-card").forEach((x) => x.classList.toggle("on", x === b));
  }));
  $$("[data-seg]").forEach((seg) => seg.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const key = seg.dataset.seg;
    form[key] = key === "difficulty" || key === "n_questions" ? Number(b.dataset.v) : b.dataset.v;
    $$("button", seg).forEach((x) => x.classList.toggle("on", x === b));
  }));
  const syncForm = () => {
    $("#nq").textContent = `(${form.n_questions} questions + follow-ups)`;
    const coding = $("#coding");
    coding.disabled = form.mode === "hr" || form.mode === "behavioral";
    if (coding.disabled) coding.checked = false;
  };
  $$("[data-seg]").forEach((seg) => seg.addEventListener("click", syncForm));
  syncForm();

  $("#start").addEventListener("click", async () => {
    form.include_coding = $("#coding").checked;
    form.use_resume = $("#use-resume").checked;
    form.jd = $("#jd").value.trim();
    savePrefs({ voice: $("#voice").checked, lang: $("#lang").value });
    loading(state.config.ai ? "Aria is preparing your personalised questions…" : "Preparing your interview…");
    try {
      const { id } = await api("/api/interviews", { method: "POST", body: form });
      location.hash = `#/interview/${id}`;
    } catch (err) {
      toast(err.message, true);
      renderSetup();
    }
  });
}

// ------------------------------------------------------------------ speech

function speak(text, orb, statusEl) {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis;
    if (!prefs().voice || !synth || !text) { resolve(); return; }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voices = synth.getVoices().filter((v) => v.lang?.startsWith("en"));
    const preferred = ["Microsoft Aria", "Google UK English Female", "Microsoft Zira", "Samantha", "Google US English", "Microsoft Neerja"];
    u.voice = preferred.map((n) => voices.find((v) => v.name.includes(n))).find(Boolean) || voices[0] || null;
    u.rate = 1.0;
    let done = false;
    const finish = () => { if (done) return; done = true; orb?.classList.remove("speaking"); if (statusEl) statusEl.textContent = ""; resolve(); };
    u.onstart = () => { orb?.classList.add("speaking"); if (statusEl) statusEl.textContent = "Speaking…"; };
    u.onend = finish;
    u.onerror = finish;
    synth.speak(u);
    // Safety net: some browsers never fire onend.
    setTimeout(finish, Math.max(4000, text.length * 95));
  });
}
window.speechSynthesis?.getVoices(); // warm up the voice list

class Recorder {
  constructor(lang, onUpdate, onError) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.supported = !!SR;
    this.active = false;
    this.seconds = 0;
    if (!SR) return;
    this.rec = new SR();
    this.rec.continuous = true;
    this.rec.interimResults = true;
    this.rec.lang = lang;
    this.finalText = "";
    this.rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) this.finalText += r[0].transcript.trim() + " ";
        else interim += r[0].transcript;
      }
      onUpdate(this.finalText, interim);
    };
    this.rec.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      this.active = false;
      onError(e.error === "not-allowed" ? "Microphone access was blocked. Allow it in the address bar, or type your answer." : `Speech recognition error: ${e.error}`);
    };
    // Chrome stops after a pause; restart automatically while we're still recording.
    this.rec.onend = () => { if (this.active) { try { this.rec.start(); } catch { /* already started */ } } };
  }
  start(baseText) {
    if (!this.supported || this.active) return;
    this.finalText = baseText ? baseText.trimEnd() + " " : "";
    this.active = true;
    this.startedAt = performance.now();
    try { this.rec.start(); } catch { /* already started */ }
  }
  stop() {
    if (!this.active) return;
    this.active = false;
    this.seconds += (performance.now() - this.startedAt) / 1000;
    try { this.rec.stop(); } catch { /* ignore */ }
  }
  elapsed() { return this.seconds + (this.active ? (performance.now() - this.startedAt) / 1000 : 0); }
}

// ------------------------------------------------------------------ python sandbox (Pyodide in a Web Worker)

const PY_RUNNER = `
import json, copy, traceback
_ns = {}
_results = []
_err = None
try:
    exec(USER_CODE, _ns)
    _fn = _ns.get(FN_NAME)
    if not callable(_fn):
        raise NameError("Function '" + FN_NAME + "' is not defined")
    for _t in json.loads(TESTS_JSON):
        try:
            _got = _fn(*copy.deepcopy(_t["args"]))
            if isinstance(_got, tuple):
                _got = list(_got)
            _results.append({"pass": _got == _t["expected"], "got": repr(_got)})
        except Exception as _e:
            _results.append({"pass": False, "got": type(_e).__name__ + ": " + str(_e)})
except Exception:
    _err = traceback.format_exc(limit=2).splitlines()[-1]
json.dumps({"error": _err, "results": _results})
`;
const WORKER_SRC = `
importScripts("https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js");
let py = null;
self.onmessage = async (e) => {
  let out = "";
  try {
    if (!py) py = await loadPyodide();
    py.setStdout({ batched: (s) => { out += s + "\\n"; } });
    py.globals.set("USER_CODE", e.data.code);
    py.globals.set("FN_NAME", e.data.fn);
    py.globals.set("TESTS_JSON", JSON.stringify(e.data.tests));
    const res = await py.runPythonAsync(e.data.runner);
    self.postMessage({ ok: true, data: JSON.parse(res), stdout: out });
  } catch (err) {
    self.postMessage({ ok: false, error: String(err), stdout: out });
  }
};`;

const pySandbox = {
  worker: null,
  warm: false,
  run(code, fn, tests) {
    if (!this.worker) {
      this.worker = new Worker(URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" })));
      this.warm = false;
    }
    const limit = this.warm ? 6000 : 60000; // first run downloads Python (~10 MB)
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.worker.terminate();
        this.worker = null;
        resolve({ ok: false, error: this.warm ? "Timed out after 6 s. Is there an infinite loop?" : "Python took too long to load. Check your internet connection." });
      }, limit);
      this.worker.onmessage = (e) => { clearTimeout(timer); this.warm = true; resolve(e.data); };
      this.worker.postMessage({ code, fn, tests, runner: PY_RUNNER });
    });
  },
};

// ------------------------------------------------------------------ interview room

const MIC_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><path d="M12 17v4"/></svg>`;
const STOP_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
const FILLER_RE = /\b(um+|uh+|er|hmm|like|basically|actually|literally|you know|i mean|kind of|sort of)\b/gi;

async function renderInterview(id) {
  loading();
  const iv = await api(`/api/interviews/${id}`);
  if (iv.status === "completed") { location.hash = `#/report/${id}`; return; }
  if (!iv.turn) throw new Error("This interview has no open question.");

  const p = prefs();
  let turn = iv.turn;
  let prog = iv.progress;
  let lastTest = null;
  let busy = false;

  app.innerHTML = `
  <div class="room">
    <aside class="card interviewer">
      <div class="orb-wrap"><div class="orb" id="orb"></div></div>
      <h3 style="margin:0">Aria</h3>
      <div class="small muted">${esc(iv.persona[0].toUpperCase() + iv.persona.slice(1))} interviewer · ${esc(iv.role)}</div>
      <div class="status mt" id="status"></div>
      <div class="mt" style="text-align:left">
        <div class="row between small"><span class="muted">Progress</span><b id="prog-text"></b></div>
        <div class="progress"><i id="prog-bar"></i></div>
      </div>
      <div class="row mt" style="justify-content:center">
        <button class="btn ghost sm" id="repeat">🔊 Repeat question</button>
        <button class="btn danger sm" id="end">End interview</button>
      </div>
      ${iv.ai ? "" : '<p class="small muted mt">Offline scoring mode: answers are scored by the built-in rule-based evaluator.</p>'}
    </aside>
    <section class="stack">
      <div class="card question-card">
        <div class="ack" id="ack"></div>
        <div class="chips" id="badges"></div>
        <div class="qtext" id="qtext"></div>
      </div>
      <div class="card stack" id="code-card" hidden>
        <div class="row between"><h3 style="margin:0">Your solution <span class="chip">Python</span></h3>
          <button class="btn ghost sm" id="run-tests">▶ Run tests</button></div>
        <textarea class="code-editor" id="code" spellcheck="false"></textarea>
        <div class="test-results" id="test-results" hidden></div>
      </div>
      <div class="card stack">
        <div class="row between">
          <h3 style="margin:0" id="answer-title">Your answer</h3>
          <div class="live-metrics"><div><b id="m-words">0</b>words</div><div><b id="m-wpm">–</b>words/min</div><div><b id="m-fill">0</b>fillers</div></div>
        </div>
        <div class="mic-row">
          <button class="mic-btn" id="mic" title="Start / stop speaking">${MIC_SVG}</button>
          <div><div class="timer" id="timer">0:00</div><div class="small muted" id="mic-hint"></div></div>
        </div>
        <textarea class="answer-box" id="answer" placeholder="Speak using the mic, or type your answer here…"></textarea>
        <div class="interim" id="interim"></div>
        <div class="row between">
          <button class="btn ghost" id="skip">Skip question</button>
          <button class="btn lg" id="submit">Submit answer →</button>
        </div>
      </div>
    </section>
  </div>`;

  const orb = $("#orb"), statusEl = $("#status"), answerEl = $("#answer"), micBtn = $("#mic");

  const recorder = new Recorder(p.lang, (finalText, interim) => {
    answerEl.value = finalText;
    $("#interim").textContent = interim;
    updateMetrics();
  }, (msg) => { toast(msg, true); setMic(false); });

  if (!recorder.supported) {
    micBtn.disabled = true;
    $("#mic-hint").textContent = "Voice input needs Chrome or Edge. Type your answer instead.";
  } else {
    $("#mic-hint").textContent = "Click the mic and start speaking";
  }

  function setMic(on) {
    if (on) { recorder.start(answerEl.value); answerEl.readOnly = true; }
    else { recorder.stop(); answerEl.readOnly = false; $("#interim").textContent = ""; }
    micBtn.classList.toggle("rec", on);
    micBtn.innerHTML = on ? STOP_SVG : MIC_SVG;
    $("#mic-hint").textContent = on ? "Listening… click to stop" : recorder.supported ? "Click the mic to continue speaking" : $("#mic-hint").textContent;
  }

  function updateMetrics() {
    const text = answerEl.value;
    const words = (text.match(/[A-Za-z0-9']+/g) || []).length;
    $("#m-words").textContent = words;
    $("#m-fill").textContent = (text.match(FILLER_RE) || []).length;
    const secs = recorder.elapsed();
    $("#m-wpm").textContent = secs > 5 && words ? Math.round(words / (secs / 60)) : "–";
  }

  const tick = setInterval(() => {
    const s = Math.floor(recorder.elapsed());
    $("#timer").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    if (recorder.active) updateMetrics();
  }, 500);
  state.cleanup.push(() => { clearInterval(tick); recorder.stop(); });

  micBtn.addEventListener("click", () => {
    window.speechSynthesis?.cancel();
    setMic(!recorder.active);
  });
  answerEl.addEventListener("input", updateMetrics);

  // code editor: Tab inserts spaces
  $("#code").addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    e.preventDefault();
    const el = e.target, s = el.selectionStart;
    el.setRangeText("    ", s, el.selectionEnd, "end");
  });

  async function runTests() {
    const c = turn.coding;
    const box = $("#test-results");
    box.hidden = false;
    box.innerHTML = `<span class="muted">${pySandbox.warm ? "Running tests…" : "Loading Python in your browser (first run takes a few seconds)…"}</span>`;
    $("#run-tests").disabled = true;
    const res = await pySandbox.run($("#code").value, c.function, c.tests);
    $("#run-tests").disabled = false;
    if (!res.ok || res.data.error) {
      box.innerHTML = `<div class="fail">✗ ${esc(res.error || res.data.error)}</div>`;
      lastTest = { passed: 0, total: c.tests.length };
      return lastTest;
    }
    const results = res.data.results;
    const passed = results.filter((r) => r.pass).length;
    box.innerHTML = `<b class="${passed === results.length ? "pass" : "fail"}">${passed}/${results.length} tests passed</b>` +
      results.map((r, i) => {
        const t = c.tests[i];
        const call = `${c.function}(${t.args.map((a) => JSON.stringify(a)).join(", ")})`;
        return `<div class="${r.pass ? "pass" : "fail"}">${r.pass ? "✓" : "✗"} ${esc(call)} → ${esc(r.got)}${r.pass ? "" : ` <span class="muted">(expected ${esc(JSON.stringify(t.expected))})</span>`}</div>`;
      }).join("") + (res.stdout ? `<div class="muted">stdout: ${esc(res.stdout)}</div>` : "");
    lastTest = { passed, total: results.length };
    return lastTest;
  }
  $("#run-tests").addEventListener("click", runTests);

  function showTurn(ack) {
    $("#ack").textContent = ack || "";
    $("#qtext").textContent = turn.question;
    const badges = [`<span class="chip">${TYPE_LABELS[turn.qtype] || turn.qtype}</span>`];
    if (turn.kind === "followup") badges.push('<span class="chip warn">Follow-up</span>');
    if (turn.personalised) badges.push('<span class="chip primary">From your resume / JD</span>');
    if (turn.flow && !turn.adapted) badges.push('<span class="chip">💬 Follows your answer</span>');
    if (turn.adapted === "harder") badges.push('<span class="chip good">↑ Harder: you\'re doing well</span>');
    if (turn.adapted === "easier") badges.push('<span class="chip">↓ Adjusted difficulty</span>');
    $("#badges").innerHTML = badges.join("");
    const pct = ((prog.current - 1) / prog.total) * 100;
    $("#prog-bar").style.width = `${pct}%`;
    $("#prog-text").textContent = `Question ${prog.current} of ${prog.total}`;
    answerEl.value = "";
    $("#interim").textContent = "";
    recorder.seconds = 0;
    lastTest = null;
    updateMetrics();
    const isCode = turn.qtype === "coding" && turn.coding;
    $("#code-card").hidden = !isCode;
    $("#answer-title").textContent = isCode ? "Explain your approach and its complexity" : "Your answer";
    if (isCode) { $("#code").value = turn.coding.starter || ""; $("#test-results").hidden = true; }
    if (recorder.supported) $("#mic-hint").textContent = "Click the mic and start speaking";
  }

  async function ask(ack, withGreeting) {
    showTurn(ack);
    const spoken = [withGreeting ? iv.greeting : "", ack, turn.question].filter(Boolean).join(" ");
    await speak(spoken, orb, statusEl);
  }

  async function submit(skipped) {
    if (busy) return;
    setMic(false);
    window.speechSynthesis?.cancel();
    const answer = answerEl.value.trim();
    const isCode = turn.qtype === "coding" && turn.coding;
    const code = isCode ? $("#code").value : null;
    if (!skipped && !answer && !(isCode && code.trim() !== (turn.coding.starter || "").trim())) {
      toast("Answer the question first, or click Skip.", true);
      return;
    }
    busy = true;
    $$("#submit, #skip, #mic, #end").forEach((b) => (b.disabled = true));
    if (isCode && !skipped && !lastTest) await runTests();
    orb.classList.add("thinking");
    statusEl.innerHTML = `<span class="overlay-think"><span class="spinner dark"></span> Aria is evaluating your answer…</span>`;
    try {
      const body = { answer, skipped, duration_sec: recorder.seconds > 0 ? Math.round(recorder.seconds * 10) / 10 : null };
      if (isCode) Object.assign(body, { code, tests_passed: lastTest?.passed ?? 0, tests_total: lastTest?.total ?? turn.coding.tests.length });
      const res = await api(`/api/interviews/${id}/answer`, { method: "POST", body });
      orb.classList.remove("thinking");
      statusEl.textContent = "";
      if (res.done) {
        $("#prog-bar").style.width = "100%";
        await speak(res.ack, orb, statusEl);
        location.hash = `#/report/${id}`;
        return;
      }
      turn = res.turn;
      prog = res.progress;
      await ask(res.ack, false);
    } catch (err) {
      orb.classList.remove("thinking");
      statusEl.textContent = "";
      toast(err.message, true);
    } finally {
      busy = false;
      $$("#submit, #skip, #end").forEach((b) => (b.disabled = false));
      micBtn.disabled = !recorder.supported;
    }
  }

  $("#submit").addEventListener("click", () => submit(false));
  $("#skip").addEventListener("click", () => submit(true));
  $("#repeat").addEventListener("click", () => speak(turn.question, orb, statusEl));
  $("#end").addEventListener("click", async () => {
    if (!confirm("End the interview now? You'll get a report for the questions you've answered.")) return;
    setMic(false);
    const res = await api(`/api/interviews/${id}/end`, { method: "POST" });
    location.hash = res.deleted ? "#/" : `#/report/${id}`;
  });

  await ask("", prog.answered === 0);
}

// ------------------------------------------------------------------ report

function ring(score) {
  const r = 82, c = 2 * Math.PI * r;
  const color = { good: "#16a34a", warn: "#d97706", bad: "#dc2626" }[scoreClass(score)] || "#4f46e5";
  return `<div class="ring"><svg width="190" height="190" viewBox="0 0 190 190">
    <circle cx="95" cy="95" r="${r}" fill="none" stroke="#eef0f4" stroke-width="14"/>
    <circle cx="95" cy="95" r="${r}" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - score / 100)}" style="transition:stroke-dashoffset 1s"/></svg>
    <div class="num"><div><b>${Math.round(score)}</b><span>out of 100</span></div></div></div>`;
}

function starChips(star) {
  if (!star) return "";
  return `<div class="star">${["situation", "task", "action", "result"].map((k) =>
    `<span class="chip ${star[k] ? "good" : "bad"}">${star[k] ? "✓" : "✗"} ${k[0].toUpperCase() + k.slice(1)}</span>`).join("")}</div>`;
}

async function renderReport(id) {
  loading("Loading your report…");
  const { interview: iv, report: r, turns } = await api(`/api/interviews/${id}/report`);
  const d = r.delivery;
  const wpmPos = d.avg_wpm ? Math.max(0, Math.min(100, ((d.avg_wpm - 70) / 150) * 100)) : null;
  const evaluator = (iv.evaluator || "").includes("heuristic") || !iv.evaluator ? "Rule-based evaluator" : `AI evaluator (${iv.evaluator})`;

  app.innerHTML = `
  <div class="row between no-print" style="margin-bottom:16px">
    <a href="#/" class="btn ghost sm">← Dashboard</a>
    <div class="row"><button class="btn ghost sm" id="print">⤓ Save as PDF</button><a class="btn sm" href="#/new">Practice again</a></div>
  </div>
  <div class="card report-head">
    ${ring(r.overall_score)}
    <div>
      <div class="row"><span class="chip ${scoreClass(r.overall_score)}">${esc(r.verdict)}</span><span class="chip">${esc(iv.mode)}</span><span class="chip">Difficulty ${iv.difficulty}</span><span class="chip">${esc(iv.persona)} interviewer</span></div>
      <h1 class="mt">${ROLE_ICONS[iv.role] || ""} ${esc(iv.role)} interview report</h1>
      <p class="muted small">${fmtDate(iv.completed_at)} · ${r.questions_answered} of ${r.questions_total} questions answered · ${esc(evaluator)}</p>
      <p>${esc(r.summary)}</p>
    </div>
  </div>

  <div class="grid g3 mt">
    <div class="card"><h3>Rubric scores</h3><p class="small muted">Average across all answers (out of 5)</p><div class="stack">${dimBars(r.dimensions)}</div>
      ${Object.keys(r.type_scores).length ? `<div class="chips mt">${Object.entries(r.type_scores).map(([k, v]) => `<span class="chip ${scoreClass(v)}">${TYPE_LABELS[k] || k}: ${v}</span>`).join("")}</div>` : ""}</div>
    <div class="card"><h3>💪 Strengths</h3><ul class="clean list-good">${r.strengths.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
      <h3 class="mt">🎯 Improve</h3><ul class="clean list-warn">${r.improvements.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>
    <div class="card"><h3>🗣️ Delivery</h3>
      <div class="small muted">Speaking pace</div>
      <div style="font-size:22px;font-weight:700">${d.avg_wpm ? `${d.avg_wpm} <span class="small muted">words/min</span>` : '<span class="small muted">Not measured (answers were typed)</span>'}</div>
      ${wpmPos != null ? `<div class="wpm-scale"><i style="left:${wpmPos}%"></i></div><div class="row between small muted"><span>Slow</span><span>Ideal 120–160</span><span>Fast</span></div>` : ""}
      <div class="small muted mt">Filler words</div>
      <div style="font-size:22px;font-weight:700">${d.filler_count} <span class="small muted">(${d.filler_rate} per 100 words)</span></div>
      ${d.top_fillers.length ? `<div class="chips" style="margin-top:6px">${d.top_fillers.map(([f, n]) => `<span class="chip warn">"${esc(f)}" ×${n}</span>`).join("")}</div>` : ""}
      ${r.star_rate ? `<div class="small muted mt">STAR structure in behavioral answers</div><div class="chips" style="margin-top:6px">${Object.entries(r.star_rate).map(([k, v]) => `<span class="chip ${v >= 75 ? "good" : v >= 40 ? "warn" : "bad"}">${k[0].toUpperCase() + k.slice(1)} ${v}%</span>`).join("")}</div>` : ""}
    </div>
  </div>

  <div class="card mt"><h3>📋 Next steps</h3><ul class="clean list-next">${r.next_steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>

  <h2 class="mt2">Question-by-question feedback</h2>
  ${turns.map((t) => {
    const e = t.eval || {};
    const s100 = e.overall ? e.overall * 20 : null;
    const m = t.metrics || {};
    return `<details class="qa">
      <summary>${scoreBadge(s100)}<span class="q">${t.kind === "followup" ? "↳ " : `Q${t.main_no}. `}${esc(t.question)}</span>
        <span class="chip">${TYPE_LABELS[t.qtype] || t.qtype}</span>${t.kind === "followup" ? '<span class="chip warn">Follow-up</span>' : ""}${t.personalised ? '<span class="chip primary">Resume</span>' : ""}</summary>
      <div class="qa-body">
        ${e.scores ? `<div class="mini-scores">${Object.entries(DIM_LABELS).map(([k, l]) => `<div><b>${e.scores[k]}</b>${l}</div>`).join("")}</div>` : ""}
        <h4 class="mt">Your answer</h4>
        ${t.code ? `<pre class="code">${esc(t.code)}</pre>` : ""}
        <div class="answer-text">${t.answer ? esc(t.answer) : '<span class="muted">Skipped</span>'}</div>
        ${m.word_count ? `<div class="small muted" style="margin-top:6px">${m.word_count} words${m.wpm ? ` · ${m.wpm} words/min` : ""}${m.filler_count ? ` · ${m.filler_count} filler words` : ""}</div>` : ""}
        ${e.evidence ? `<h4>What stood out</h4><div class="quote">"${esc(e.evidence)}"</div>` : ""}
        ${e.feedback ? `<h4>Feedback</h4><p>${esc(e.feedback)}</p>` : ""}
        ${e.strengths?.length ? `<h4>Did well</h4><ul class="clean list-good">${e.strengths.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${e.missing_points?.length ? `<h4>Missing</h4><ul class="clean list-warn">${e.missing_points.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${t.qtype === "behavioral" && e.star ? `<h4>STAR check</h4>${starChips(e.star)}` : ""}
        ${e.model_answer ? `<h4>Model answer</h4><p>${esc(e.model_answer)}</p>` : ""}
      </div></details>`;
  }).join("")}`;

  $("#print").addEventListener("click", () => {
    $$("details.qa").forEach((el) => (el.open = true));
    window.print();
  });
}

// ------------------------------------------------------------------ boot

(async function boot() {
  try { state.config = await api("/api/config"); } catch { state.config = { ai: false, roles: [], provider: "offline", model: "" }; }
  window.addEventListener("hashchange", router);
  router();
})();
