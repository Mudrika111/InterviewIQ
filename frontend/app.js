/* InterviewIQ frontend: plain JavaScript, no build step. */
"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $("#app");

const state = { me: null, config: null, cleanup: [] };

const ROLE_BLURBS = {
  "Software Engineer": "DSA, OOP, systems",
  "Frontend Developer": "UI, browser, React",
  "Backend Developer": "APIs, databases, scale",
  "Data Analyst": "SQL, metrics, insight",
  "Data Scientist / ML Engineer": "Models, stats, ML",
};
// Resume skills that point to a role, used to suggest one.
const ROLE_SIGNALS = {
  "Frontend Developer": ["react", "angular", "vue", "next.js", "html", "css", "tailwind", "typescript", "javascript"],
  "Backend Developer": ["django", "flask", "fastapi", "spring", "spring boot", "node.js", "express", "postgresql", "mysql", "mongodb", "redis", "microservices", "rest", "graphql", "docker"],
  "Data Analyst": ["power bi", "tableau", "excel", "data analysis", "statistics", "sql", "pandas"],
  "Data Scientist / ML Engineer": ["machine learning", "deep learning", "tensorflow", "pytorch", "scikit-learn", "nlp", "computer vision", "numpy"],
};
const PATHS = {
  arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  back: '<path d="M19 12H5"/><path d="m11 18-6-6 6-6"/>',
  upload: '<path d="M12 15V4"/><path d="m7 9 5-5 5 5"/><path d="M5 20h14"/>',
  speaker: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
  play: '<path d="m7 4 13 8-13 8z"/>',
  trash: '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>',
  print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/>',
  chart: '<path d="M4 19V5"/><path d="M4 19h16"/><path d="m7 14 4-4 3 3 5-6"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4"/><path d="M12 13v4M8 20h8"/>',
  flame: '<path d="M12 3c1 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 .3 1.5 1 2.5 2 3 0-3 .5-5.5.5-8z"/>',
};
const icon = (name, cls = "i") => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ""}</svg>`;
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
  if (score100 == null) return '<span class="score-badge">–</span>';
  const c = scoreClass(score100);
  return `<span class="score-badge ${c}">${Math.round(score100)}</span>`;
}

function fmtDate(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

// ------------------------------------------------------------------ personal touches

function firstName() { return (state.me?.name || "").trim().split(/\s+/)[0] || "there"; }
function initials(name) {
  const parts = String(name || "?").trim().split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
function salutation() {
  const h = new Date().getHours();
  return h < 5 ? "Still up" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
function todayLabel() {
  return new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}
// Consecutive days (ending today or yesterday) with at least one completed interview.
function practiceStreak(interviews) {
  const days = new Set(interviews.filter((i) => i.status === "completed")
    .map((i) => new Date(i.completed_at || i.created_at).toDateString()));
  const d = new Date();
  if (!days.has(d.toDateString())) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(d.toDateString())) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function suggestedRole(profile, roles) {
  const skills = new Set((profile?.skills || []).map((s) => s.toLowerCase()));
  let best = null, bestScore = 1;
  for (const [role, signals] of Object.entries(ROLE_SIGNALS)) {
    const score = signals.filter((s) => skills.has(s)).length;
    if (roles.includes(role) && score > bestScore) { best = role; bestScore = score; }
  }
  return best;
}
const DIM_TIPS = {
  correctness: "Before you answer, define the idea in one line, then back it with a concrete example.",
  depth: "Take every answer one level further: a trade-off, an edge case, or a real number.",
  clarity: "Lead with your answer in one sentence, then support it. Pause instead of filling silence.",
  relevance: "Restate the question in your first sentence. It keeps you on target.",
};
// The single most useful next thing for this person, from their own data.
function focusFor(stats, interviews, profile) {
  const active = interviews.find((i) => i.status === "active");
  if (active) {
    return { eyebrow: "Pick up where you left off", title: `Your ${esc(active.role)} interview is <em>half-done</em>.`,
             body: "Finish it to get your full report. Aria remembers every answer so far.", cta: "Continue interview", href: `#/interview/${active.id}` };
  }
  if (!stats.count) {
    return profile
      ? { eyebrow: "Your first session", title: "Let's hear about <em>your</em> work.",
          body: `Aria has read your resume${profile.skills?.length ? ` and will ask about things like ${esc(profile.skills.slice(0, 2).join(" and "))}` : ""}. A 10-minute session gives you a baseline.`,
          cta: "Start a 10-minute interview", href: "#/new" }
      : { eyebrow: "Your first session", title: "Start with a <em>baseline</em>.",
          body: "Add your resume below so the questions are about your own projects, or jump straight in with a 10-minute mixed interview.",
          cta: "Start a 10-minute interview", href: "#/new" };
  }
  const dims = Object.entries(stats.dimensions || {}).filter(([, v]) => v != null);
  if (dims.length) {
    const [k, v] = dims.sort((a, b) => a[1] - b[1])[0];
    return { eyebrow: "Your focus this week", title: `Work on <em>${DIM_LABELS[k].toLowerCase()}</em>: ${v}/5 on average.`,
             body: DIM_TIPS[k], cta: "Practise now", href: "#/new" };
  }
  return { eyebrow: "Keep going", title: "Another round?", body: "Consistency beats cramming.", cta: "New interview", href: "#/new" };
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
    app.innerHTML = `<div class="card empty"><h3>Something went wrong</h3><p>${esc(err.message)}</p><a class="btn" href="#/">Back to overview</a></div>`;
  }
  window.scrollTo(0, 0);
}

function updateNav(hash) {
  const nav = $("#nav");
  nav.hidden = !state.me;
  document.body.classList.toggle("with-nav", !!state.me);
  if (!state.me) return;
  $("#nav-user").textContent = state.me.name;
  $("#nav-avatar").textContent = initials(state.me.name);
  $$(".nav-links a").forEach((a) => a.classList.toggle("active",
    (a.dataset.route === "dashboard" && (hash === "#/" || hash === "")) || (a.dataset.route === "new" && hash === "#/new") || (a.dataset.route === "ats" && hash === "#/ats")));
  const pill = $("#ai-pill");
  if (state.config) {
    pill.textContent = state.config.ai ? `AI on · ${state.config.model}` : "Offline scoring";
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
      <a class="brand" href="#/login"><span>Interview<em>IQ</em></span></a>
      <h1>Rehearse the interview <em>before</em> it counts.</h1>
      <p class="lead">A spoken mock interview that reads your resume, listens to your answers and pushes back like a real interviewer.</p>
      <ol class="steps">
        <li><div><b>Questions about your own work</b><span>Built from your resume and the job you're applying for.</span></div></li>
        <li><div><b>A conversation, not a quiz</b><span>Each question follows from what you just said. Vague answers get a follow-up.</span></div></li>
        <li><div><b>Feedback you can act on</b><span>Scores with quoted evidence, model answers, pace and filler words.</span></div></li>
      </ol>
      <div class="auth-foot">Runs on your computer. Your answers stay in a local file.</div>
    </div>
    <div class="auth-main">
      <div class="auth-card">
        <div class="eyebrow" id="auth-eyebrow">Welcome back</div>
        <h2 id="auth-title">Sign in to keep practising</h2>
        <div class="seg" id="auth-tabs"><button class="on" data-tab="login">Sign in</button><button data-tab="register">Create account</button></div>
        <form id="auth-form" class="stack" autocomplete="on">
          <label class="field" id="name-field" hidden>Your name <span class="hint">(Aria will use it)</span><input type="text" name="name" autocomplete="name" /></label>
          <label class="field">Username<input type="text" name="username" required autocomplete="username" /></label>
          <label class="field">Password<input type="password" name="password" required autocomplete="current-password" /></label>
          <div class="error-text" id="auth-error"></div>
          <button class="btn lg" style="width:100%" id="auth-submit">Sign in</button>
        </form>
      </div>
    </div>
  </section>`;

  let tab = "login";
  $$("#auth-tabs button").forEach((b) => b.addEventListener("click", (e) => {
    e.preventDefault();
    tab = b.dataset.tab;
    $$("#auth-tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $("#name-field").hidden = tab !== "register";
    $("#auth-submit").textContent = tab === "login" ? "Sign in" : "Create account";
    $("#auth-eyebrow").textContent = tab === "login" ? "Welcome back" : "Get started";
    $("#auth-title").textContent = tab === "login" ? "Sign in to keep practising" : "Create your practice space";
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
    return `<div class="empty"><h3>Your trend starts here</h3><p class="small">After two interviews you'll see how your score moves over time.</p></div>`;
  }
  const W = 640, H = 210, pl = 30, pr = 12, pt = 12, pb = 26;
  const x = (i) => pl + (i * (W - pl - pr)) / (points.length - 1);
  const y = (v) => pt + (1 - v / 100) * (H - pt - pb);
  const grid = [0, 50, 100].map((v) =>
    `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="#edf1f6"/><text x="${pl - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#94a3b8" font-family="Plus Jakarta Sans, sans-serif">${v}</text>`).join("");
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(" ");
  const area = `${path} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const step = Math.ceil(points.length / 6);
  const labels = points.map((p, i) => (i % step === 0 || i === points.length - 1)
    ? `<text x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}" font-size="11" fill="#94a3b8" font-family="Plus Jakarta Sans, sans-serif">${esc(fmtDate(p.date).split(" ").slice(0, 2).join(" "))}</text>` : "").join("");
  const last = points.length - 1;
  const dots = points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.score)}" r="${i === last ? 4.5 : 3}" fill="${i === last ? "#2563eb" : "#fff"}" stroke="#2563eb" stroke-width="2"><title>${esc(p.role)}: ${p.score}</title></circle>`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Score trend">
    <defs><linearGradient id="ga" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#2563eb" stop-opacity=".18"/><stop offset="1" stop-color="#2563eb" stop-opacity="0"/></linearGradient></defs>${grid}<path d="${area}" fill="url(#ga)"/><path d="${path}" fill="none" stroke="#2563eb" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>${dots}${labels}</svg>`;
}

function dimBars(dims, max = 5) {
  return Object.entries(DIM_LABELS).map(([k, label]) => {
    const v = dims?.[k];
    const pct = v ? (v / max) * 100 : 0;
    const cls = v == null ? "" : pct >= 75 ? "good" : pct >= 50 ? "warn" : "bad";
    return `<div class="bar-row"><span>${label}</span><div class="bar ${cls}"><i style="width:${pct}%"></i></div><b>${v == null ? "–" : Number(v).toFixed(1)}</b></div>`;
  }).join("");
}

function resumeCard(profile) {
  if (!profile) {
    return `
      <div class="card-head"><h3>Your resume</h3></div>
      <p class="small muted">Add it once and Aria asks about <b style="color:var(--ink)">your</b> projects, not generic ones.</p>
      <div class="dropzone" id="dropzone">${icon("upload")}<div><button type="button" class="btn sm">Upload resume (PDF)</button></div><div class="small muted" style="margin-top:8px">or drop the file here · up to 5 MB</div></div>
      <input type="file" id="resume-file" accept="application/pdf" hidden />
      <details class="mt small"><summary class="muted" style="cursor:pointer">Paste the text instead</summary>
        <textarea id="resume-text" placeholder="Paste your resume here…" class="mt"></textarea>
        <button class="btn sm mt" id="resume-text-btn">Save resume text</button></details>`;
  }
  const skills = (profile.skills || []).map((s) => `<li>${esc(s)}</li>`).join("");
  const projects = (profile.projects || []).map((p) => `<li><b style="font-weight:500">${esc(p.name)}</b><br><span class="muted small">${esc(p.description || "")}</span></li>`).join("");
  return `
    <div class="card-head"><h3>Your resume</h3><button class="btn quiet sm" id="resume-remove">Remove</button></div>
    ${profile.summary ? `<p class="small" style="color:var(--ink-2)">${esc(profile.summary)}</p>` : ""}
    <div class="eyebrow mt">Skills Aria will draw on</div>
    ${skills ? `<ul class="skills-list">${skills}</ul>` : '<p class="small muted">No skills detected.</p>'}
    ${projects ? `<div class="eyebrow mt">Projects</div><ul class="clean small" style="margin-top:4px">${projects}</ul>` : ""}
    <p class="small muted mt" style="margin:14px 0 0">${profile.parsed_by === "keywords" ? "Read by keyword matching." : "Read by AI."}</p>`;
}

async function renderDashboard() {
  loading();
  const [stats, interviews] = await Promise.all([api("/api/stats"), api("/api/interviews")]);
  const profile = state.me.profile;
  const streak = practiceStreak(interviews);
  const focus = focusFor(stats, interviews, profile);
  const subtitle = !stats.count
    ? "This is your practice space. Everything here is shaped by your resume and your answers."
    : `${stats.count} interview${stats.count > 1 ? "s" : ""} so far${streak > 1 ? `, and a ${streak}-day streak` : ""}. ${stats.latest != null && stats.average != null
        ? (stats.latest >= stats.average ? "Your last one was above your average." : "Your last one dipped below your average; let's win it back.") : ""}`;
  const metric = (label, value, unit, n, ic) => `<div class="metric c${n}"><span class="badge">${icon(ic)}</span><div><div class="label">${label}</div><div class="value">${value ?? "–"}${value != null && unit ? `<small>${unit}</small>` : ""}</div></div></div>`;

  app.innerHTML = `
    <header class="page-head">
      <div><div class="eyebrow">${esc(todayLabel())}</div><h1>${salutation()}, ${esc(firstName())}.</h1><p class="lede">${esc(subtitle)}</p></div>
      <div class="row"><a class="btn ghost" href="#/ats">Check resume vs. job</a><a class="btn" href="#/new">New interview ${icon("arrow")}</a></div>
    </header>

    <section class="card focus">
      <div><div class="eyebrow">${focus.eyebrow}</div><h2>${focus.title}</h2><p>${focus.body}</p></div>
      <a class="btn accent lg" href="${focus.href}">${focus.cta} ${icon("arrow")}</a>
    </section>

    <section class="metrics">
      ${metric("Interviews", stats.count, "", 1, "mic")}
      ${metric("Average score", stats.average, "/100", 2, "chart")}
      ${metric("Personal best", stats.best, "/100", 3, "trophy")}
      ${metric("Practice streak", streak || (stats.count ? 0 : null), streak === 1 ? "day" : "days", 4, "flame")}
    </section>

    <div class="grid g3 mt">
      <div class="card chart span2"><div class="card-head"><h3>Score over time</h3><span class="small muted">out of 100</span></div>${lineChart(stats.trend)}</div>
      <div class="card"><div class="card-head"><h3>Where you stand</h3><span class="small muted">avg. of 5</span></div><div class="stack">${dimBars(stats.dimensions)}</div>
        <p class="small muted" style="margin:18px 0 0">Each answer is scored on these four dimensions.</p></div>
    </div>

    <div class="grid g3 mt">
      <div class="card span2">
        <div class="card-head"><h3>Past interviews</h3>${interviews.length ? `<span class="small muted">${interviews.length} total</span>` : ""}</div>
        ${interviews.length ? `<table><thead><tr><th>Date</th><th>Role</th><th>Format</th><th>Score</th><th></th></tr></thead><tbody>
          ${interviews.map((iv) => `<tr>
            <td class="muted num">${fmtDate(iv.created_at)}</td>
            <td>${esc(iv.role)}</td>
            <td class="muted">${esc(iv.mode === "hr" ? "HR" : iv.mode[0].toUpperCase() + iv.mode.slice(1))} · ${["", "Easy", "Medium", "Hard"][iv.difficulty] || ""}</td>
            <td>${iv.status === "completed" ? scoreBadge(iv.overall_score) : '<span class="chip warn">In progress</span>'}</td>
            <td class="actions">
              ${iv.status === "completed" ? `<a class="btn ghost sm" href="#/report/${iv.id}">Report</a>` : `<a class="btn ghost sm" href="#/interview/${iv.id}">Continue</a>`}
              <button class="btn danger sm icon" data-del="${iv.id}" title="Delete" aria-label="Delete">${icon("trash")}</button></td></tr>`).join("")}
          </tbody></table>` : `<div class="empty"><h3>Nothing here yet</h3><p class="small">Your interviews and reports will be listed here.</p></div>`}
      </div>
      <div class="card" id="resume-card">${resumeCard(profile)}</div>
    </div>`;

  $$("[data-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Delete this interview and its report?")) return;
    await api(`/api/interviews/${b.dataset.del}`, { method: "DELETE" });
    localStorage.removeItem(`iq_draft_${b.dataset.del}`);
    toast("Interview deleted");
    renderDashboard();
  }));
  bindResume();
}

function bindResume(onChange) {
  const card = $("#resume-card");
  if (!card) return;
  const refresh = (profile) => { state.me.profile = profile; card.innerHTML = resumeCard(profile); bindResume(onChange); onChange?.(profile); };
  const busy = (text) => { card.innerHTML = `<div class="card-head"><h3>Your resume</h3></div><div class="center-load" style="min-height:160px"><div class="spinner dark"></div><div>${text}</div></div>`; };

  const upload = async (file) => {
    if (!file) return;
    busy("Reading your resume…");
    const form = new FormData();
    form.append("file", file);
    try { const { profile } = await api("/api/resume", { method: "POST", form }); refresh(profile); toast("Resume read. Aria will use it."); }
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
    try { const { profile } = await api("/api/resume/text", { method: "POST", body: { text } }); refresh(profile); toast("Resume saved"); }
    catch (err) { toast(err.message, true); refresh(null); }
  });
}

// ------------------------------------------------------------------ ATS score

const ATS_LABELS = { keywords: "Keywords", skills: "Skills", experience: "Experience", education: "Education", formatting: "Formatting" };

function renderAts() {
  app.innerHTML = `
  <div class="narrow">
    <header class="page-head" style="margin-bottom:24px">
      <div><div class="eyebrow">Resume check</div><h1>Will your resume get <em>through</em>?</h1>
        <p class="lede">Compare your resume with a job description the way an applicant-tracking system and a recruiter would, and see exactly what to change.</p></div>
    </header>
    <div class="card" id="resume-card">${resumeCard(state.me.profile)}</div>
    <div class="card mt stack">
      <label class="field">The job description
        <textarea id="ats-jd" style="min-height:200px" placeholder="Paste the whole posting: responsibilities, requirements, nice-to-haves…">${esc(localStorage.getItem("iq_last_jd") || "")}</textarea></label>
      <div class="row end"><button class="btn lg" id="ats-run">Check my match ${icon("arrow")}</button></div>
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
    out.innerHTML = `<div class="card mt"><div class="center-load" style="min-height:160px"><div class="spinner dark"></div><div>Reading the job description against your resume…</div></div></div>`;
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
  <div class="card mt2">
    <div class="report-head">
      ${ring(r.score)}
      <div>
        <div class="eyebrow">Match result</div>
        <h2 style="font-size:38px;margin:6px 0 8px">${esc(r.verdict)}</h2>
        <p style="color:var(--ink-2);margin:0 0 18px">${esc(r.summary)}</p>
        <div class="stack">${bars}</div>
        <p class="small muted" style="margin:16px 0 0">Exact keyword match ${r.checks.keyword_match}% · ${r.checks.word_count} words · ${r.analysed_by === "keywords" ? "keyword analysis" : "AI analysis"}</p>
      </div>
    </div>
  </div>
  <div class="grid g2 mt">
    <div class="card"><div class="card-head"><h3>Already covered</h3><span class="small muted">${r.matched_keywords.length}</span></div><div class="chips">${chips(r.matched_keywords, "good")}</div></div>
    <div class="card"><div class="card-head"><h3>Missing from your resume</h3><span class="small muted">${r.missing_keywords.length}</span></div><div class="chips">${chips(r.missing_keywords, "bad")}</div>
      <p class="small muted" style="margin:12px 0 0">Only add the ones that are genuinely true for you.</p></div>
  </div>
  <div class="grid g2 mt">
    ${r.strengths.length ? `<div class="card"><h3>What works</h3><ul class="clean list-good">${li(r.strengths)}</ul></div>` : ""}
    <div class="card ${r.strengths.length ? "" : "span2"}"><h3>What to change</h3><ol class="next">${li(r.improvements)}</ol></div>
  </div>
  ${r.bullet_rewrites.length ? `<div class="card mt"><h3>Lines worth rewriting</h3>${r.bullet_rewrites.map((b) => `
    <div class="rewrite">${b.before ? `<div><span class="eyebrow">Now</span>${esc(b.before)}</div>` : ""}<div><span class="eyebrow">Try</span>${esc(b.after)}</div></div>`).join("")}</div>` : ""}
  <div class="card mt row between"><div><h3 style="margin:0">Now practise for this exact job</h3><p class="small muted" style="margin:2px 0 0">Aria will tailor the questions to this posting.</p></div>
    <button class="btn accent" id="ats-practice">Start a tailored interview ${icon("arrow")}</button></div>`;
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
  const last = JSON.parse(localStorage.getItem("iq_setup") || "{}");
  const suggested = suggestedRole(state.me.profile, roles);
  const form = Object.assign({ role: suggested || roles[0], mode: "mixed", difficulty: 2, n_questions: 5, persona: "friendly" }, last,
                             { include_coding: false, use_resume: hasResume, jd: "" });
  if (!roles.includes(form.role)) form.role = roles[0];
  const speechOK = !!(window.SpeechRecognition || window.webkitSpeechRecognition);

  app.innerHTML = `
  <div class="narrow">
    <header class="page-head" style="margin-bottom:20px">
      <div><div class="eyebrow">New interview</div><h1>Plan your interview, ${esc(firstName())}.</h1>
        <p class="lede">Pick the role and format. ${Object.keys(last).length ? "We've kept your choices from last time." : "Aria adapts to your answers as you go."}</p></div>
    </header>

    <section class="form-section">
      <header><h3>Role</h3><p>What you're interviewing for.${suggested ? " We've marked the closest match to your resume." : ""}</p></header>
      <div class="role-grid">${roles.map((r) => `<button type="button" class="role-card ${r === form.role ? "on" : ""}" data-role="${esc(r)}"><b>${esc(r)}</b>${r === suggested ? "<small>Matches your resume</small>" : `<small style="color:var(--muted)">${esc(ROLE_BLURBS[r] || "")}</small>`}</button>`).join("")}</div>
    </section>

    <section class="form-section">
      <header><h3>Format</h3><p>The kind of interview, how hard, and how long.</p></header>
      <div class="stack">
        <div><label class="field">Interview type</label>${segmented("mode", [["mixed", "Mixed"], ["technical", "Technical"], ["behavioral", "Behavioral"], ["hr", "HR round"]], form.mode)}</div>
        <div><label class="field">Length <span class="hint" id="nq"></span></label>${segmented("n_questions", LENGTHS, form.n_questions)}</div>
        <div class="grid g2">
          <div><label class="field">Difficulty</label>${segmented("difficulty", [[1, "Easy"], [2, "Medium"], [3, "Hard"]], form.difficulty)}</div>
          <div><label class="field">Interviewer</label>${segmented("persona", [["friendly", "Friendly"], ["neutral", "Neutral"], ["strict", "Strict"]], form.persona)}</div>
        </div>
        <div><label class="toggle"><input type="checkbox" id="coding" /> Include a live Python coding question</label>
          <div class="small muted" id="coding-hint" style="margin:4px 0 0 44px"></div></div>
      </div>
    </section>

    <section class="form-section">
      <header><h3>Make it personal</h3><p>The more Aria knows, the more the questions sound like your real interview.</p></header>
      <div class="stack">
        <label class="toggle"><input type="checkbox" id="use-resume" ${hasResume ? "checked" : "disabled"} /> Ask about my resume <span class="muted small" id="no-resume">${hasResume ? "" : "(add one below)"}</span></label>
        <div class="card" id="resume-card" style="background:var(--bg)">${resumeCard(state.me.profile)}</div>
        <label class="field">Job description <span class="hint">(optional)</span>
          <textarea id="jd" placeholder="Paste the posting and the questions will target it, e.g. We're hiring a Backend Developer with Python, REST APIs and PostgreSQL…"></textarea></label>
      </div>
    </section>

    <section class="form-section">
      <header><h3>Voice</h3><p>Aria speaks; you answer out loud or type.</p></header>
      <div class="stack">
        <label class="toggle"><input type="checkbox" id="voice" ${p.voice ? "checked" : ""}/> Read questions aloud</label>
        <label class="field" style="max-width:320px">Your accent, for speech recognition
          <select id="lang">${[["en-IN", "English (India)"], ["en-US", "English (US)"], ["en-GB", "English (UK)"]].map(([v, l]) => `<option value="${v}" ${p.lang === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        ${speechOK ? "" : '<p class="small" style="color:var(--warn);margin:0">This browser can\'t do speech recognition, so you\'ll type your answers. Chrome or Edge will let you speak.</p>'}
      </div>
    </section>

    <div class="sticky-bar"><a class="btn quiet" href="#/">Cancel</a><div class="row"><span class="small muted" id="summary-line"></span><button class="btn lg" id="start">Begin interview ${icon("arrow")}</button></div></div>
  </div>`;

  const handoff = sessionStorage.getItem("iq_jd");
  if (handoff) { $("#jd").value = handoff; sessionStorage.removeItem("iq_jd"); }

  bindResume((profile) => {
    const cb = $("#use-resume");
    cb.disabled = !profile;
    cb.checked = !!profile;
    $("#no-resume").textContent = profile ? "" : "(add one below)";
  });

  $$(".role-card").forEach((b) => b.addEventListener("click", () => {
    form.role = b.dataset.role;
    $$(".role-card").forEach((x) => x.classList.toggle("on", x === b));
    syncForm();
  }));
  $$("[data-seg]").forEach((seg) => seg.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const key = seg.dataset.seg;
    form[key] = key === "difficulty" || key === "n_questions" ? Number(b.dataset.v) : b.dataset.v;
    $$("button", seg).forEach((x) => x.classList.toggle("on", x === b));
  }));
  // Coding rounds only exist in Mixed / Technical interviews. Turning coding on from HR or
  // Behavioral switches the type to Mixed (and says so) instead of silently locking the switch.
  const modeSeg = $('[data-seg="mode"]');
  function setMode(mode) {
    form.mode = mode;
    $$("button", modeSeg).forEach((x) => x.classList.toggle("on", x.dataset.v === mode));
  }
  $("#coding").addEventListener("change", (e) => {
    if (e.target.checked && (form.mode === "hr" || form.mode === "behavioral")) {
      const from = form.mode === "hr" ? "HR round" : "Behavioral";
      setMode("mixed");
      toast(`Coding needs a technical part, so we switched ${from} to Mixed.`);
    }
    syncForm();
  });
  function syncForm() {
    $("#nq").textContent = `· ${form.n_questions} questions plus follow-ups`;
    const coding = $("#coding");
    if (form.mode === "hr" || form.mode === "behavioral") coding.checked = false;
    $("#coding-hint").textContent = coding.checked ? "A Python problem you solve and test right in the browser."
      : form.mode === "hr" || form.mode === "behavioral" ? "Turning this on switches the interview to Mixed." : "";
    const len = (LENGTHS.find(([n]) => n === form.n_questions) || [0, ""])[1];
    const kind = form.mode === "hr" ? "HR round" : `${form.mode} interview`;
    $("#summary-line").textContent = `${len} ${kind} · ${form.role}`;
  }
  $$("[data-seg]").forEach((seg) => seg.addEventListener("click", syncForm));
  syncForm();

  $("#start").addEventListener("click", async () => {
    form.include_coding = $("#coding").checked;
    form.use_resume = $("#use-resume").checked;
    form.jd = $("#jd").value.trim();
    savePrefs({ voice: $("#voice").checked, lang: $("#lang").value });
    localStorage.setItem("iq_setup", JSON.stringify({ role: form.role, mode: form.mode, difficulty: form.difficulty, n_questions: form.n_questions, persona: form.persona }));
    loading(state.config.ai ? `Aria is reading up and preparing your questions, ${firstName()}…` : "Preparing your interview…");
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
  let sending = false; // answer is on its way: inputs are locked
  // The unsent answer is kept in this browser, so a refresh doesn't lose it.
  const draftKey = `iq_draft_${id}`;
  let busy = false;

  app.innerHTML = `
  <div class="room">
    <aside class="interviewer">
      <div class="orb" id="orb">
        <div class="persona">
          <div class="persona-mark">A</div>
          <div><h3>Aria</h3><div class="small muted">${iv.mode === "hr" ? "HR team" : `${esc(iv.persona[0].toUpperCase() + iv.persona.slice(1))} interviewer`}</div></div>
        </div>
        <div class="wave" aria-hidden="true">${Array.from({ length: 22 }, (_, i) => `<i style="--n:${i}"></i>`).join("")}</div>
      </div>
      <div class="status" id="status"></div>
      <hr class="rule" />
      <div class="eyebrow">${esc(iv.role)} · ${iv.mode === "hr" ? "HR round" : esc(iv.mode)}</div>
      <div class="row between small" style="margin-top:10px"><span class="muted">Progress</span><b id="prog-text" class="num" style="font-weight:500"></b></div>
      <div class="progress"><i id="prog-bar"></i></div>
      <hr class="rule" />
      <div class="stack" style="--gap:6px">
        <button class="btn quiet sm" id="repeat" style="justify-content:flex-start">${icon("speaker")} Hear the question again</button>
        <button class="btn danger sm" id="end" style="justify-content:flex-start">End interview early</button>
      </div>
      ${iv.ai ? "" : '<p class="small muted mt">Offline mode: answers are scored by the built-in rule-based evaluator.</p>'}
    </aside>
    <section class="stack">
      <div class="card question-card">
        <div class="meta" id="badges"></div>
        <div class="qtext" id="qtext"></div>
        <div class="ack mt" id="ack"></div>
      </div>
      <div class="card stack" id="code-card" hidden>
        <div class="row between"><h3 style="margin:0">Your solution <span class="chip">Python</span></h3>
          <button class="btn ghost sm" id="run-tests">${icon("play")} Run tests</button></div>
        <textarea class="code-editor" id="code" spellcheck="false"></textarea>
        <div class="test-results" id="test-results" hidden></div>
      </div>
      <div class="card stack">
        <div class="row between">
          <h3 style="margin:0" id="answer-title">Your answer</h3>
          <div class="live-metrics"><div><b id="m-words">0</b>words</div><div><b id="m-wpm">–</b>words / min</div><div><b id="m-fill">0</b>fillers</div></div>
        </div>
        <div class="mic-row">
          <button class="mic-btn" id="mic" title="Start / stop speaking">${MIC_SVG}</button>
          <div><div class="timer" id="timer">0:00</div><div class="small muted" id="mic-hint"></div></div>
        </div>
        <textarea class="answer-box" id="answer" placeholder="Speak with the mic, or type here…"></textarea>
        <div class="interim" id="interim"></div>
        <div class="row between">
          <button class="btn quiet" id="skip">Skip this one</button>
          <button class="btn lg" id="submit">Submit answer ${icon("arrow")}</button>
        </div>
      </div>
    </section>
  </div>`;

  const orb = $("#orb"), statusEl = $("#status"), answerEl = $("#answer"), micBtn = $("#mic");

  const recorder = new Recorder(p.lang, (finalText, interim) => {
    answerEl.value = finalText;
    $("#interim").textContent = interim;
    updateMetrics();
    saveDraft();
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

  function saveDraft() {
    if (sending) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify({ idx: turn.idx, answer: answerEl.value, seconds: recorder.elapsed(),
        code: turn.coding ? $("#code").value : null }));
    } catch { /* storage full or blocked: carry on without a draft */ }
  }
  function loadDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(draftKey) || "null");
      return d && d.idx === turn.idx ? d : null;
    } catch { return null; }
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
  answerEl.addEventListener("input", () => { updateMetrics(); saveDraft(); });
  $("#code").addEventListener("input", saveDraft);

  // code editor: Tab inserts spaces
  $("#code").addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    e.preventDefault();
    const el = e.target, s = el.selectionStart;
    el.setRangeText("    ", s, el.selectionEnd, "end");
    saveDraft();
  });

  async function runTests() {
    const c = turn.coding;
    const box = $("#test-results");
    box.hidden = false;
    box.innerHTML = `<span class="muted">${pySandbox.warm ? "Running tests…" : "Loading Python in your browser (first run takes a few seconds)…"}</span>`;
    // One run at a time, and the code can't change under it.
    $("#run-tests").disabled = $("#submit").disabled = $("#code").readOnly = true;
    const res = await pySandbox.run($("#code").value, c.function, c.tests);
    if (!sending) {
      $("#run-tests").disabled = $("#code").readOnly = false;
      $("#submit").disabled = busy;
    }
    if (!res.ok || res.data.error) {
      box.innerHTML = `<div class="fail">✗ ${esc(res.error || res.data.error)}</div>`;
      return { passed: 0, total: c.tests.length };
    }
    const results = res.data.results;
    const passed = results.filter((r) => r.pass).length;
    box.innerHTML = `<b class="${passed === results.length ? "pass" : "fail"}">${passed}/${results.length} tests passed</b>` +
      results.map((r, i) => {
        const t = c.tests[i];
        const call = `${c.function}(${t.args.map((a) => JSON.stringify(a)).join(", ")})`;
        return `<div class="${r.pass ? "pass" : "fail"}">${r.pass ? "✓" : "✗"} ${esc(call)} → ${esc(r.got)}${r.pass ? "" : ` <span class="muted">(expected ${esc(JSON.stringify(t.expected))})</span>`}</div>`;
      }).join("") + (res.stdout ? `<div class="muted">stdout: ${esc(res.stdout)}</div>` : "");
    return { passed, total: results.length };
  }
  $("#run-tests").addEventListener("click", runTests);

  function showTurn(ack) {
    $("#ack").textContent = ack || "";
    $("#qtext").textContent = turn.question;
    const badges = [`<span>${turn.kind === "followup" ? "Follow-up" : `Question ${prog.current}`} · ${TYPE_LABELS[turn.qtype] || turn.qtype}</span>`];
    if (turn.personalised) badges.push('<span class="accent"><i class="dot"></i>From your resume</span>');
    if (turn.flow && !turn.adapted && turn.kind !== "followup") badges.push("<span><i class=\"dot\"></i>Builds on your answer</span>");
    if (turn.adapted === "harder") badges.push('<span class="good"><i class="dot"></i>Stepping it up</span>');
    if (turn.adapted === "easier") badges.push("<span><i class=\"dot\"></i>Easing the pace</span>");
    $("#badges").innerHTML = badges.join("");
    const pct = ((prog.current - 1) / prog.total) * 100;
    $("#prog-bar").style.width = `${pct}%`;
    $("#prog-text").textContent = `${prog.current} of ${prog.total}`;
    const draft = loadDraft();
    answerEl.value = draft?.answer || "";
    $("#interim").textContent = "";
    recorder.seconds = draft?.seconds || 0;
    updateMetrics();
    const isCode = turn.qtype === "coding" && turn.coding;
    $("#code-card").hidden = !isCode;
    $("#answer-title").textContent = isCode ? "Explain your approach and its complexity" : "Your answer";
    if (isCode) { $("#code").value = draft?.code ?? turn.coding.starter ?? ""; $("#test-results").hidden = true; }
    if (recorder.supported) $("#mic-hint").textContent = "Press the mic and take your time";
  }

  async function ask(ack, withGreeting) {
    showTurn(ack);
    const spoken = [withGreeting ? iv.greeting : "", ack, turn.question].filter(Boolean).join(" ");
    await speak(spoken, orb, statusEl);
  }

  function lockInputs(on) {
    sending = on;
    answerEl.readOnly = $("#code").readOnly = $("#run-tests").disabled = on;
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
    $$("#submit, #skip, #mic, #end, #run-tests").forEach((b) => (b.disabled = true));
    lockInputs(true);
    // Always test the code being submitted: it may have changed since "Run tests" was last clicked.
    const tests = isCode && !skipped ? await runTests() : null;
    orb.classList.add("thinking");
    statusEl.innerHTML = `<span class="overlay-think"><span class="spinner dark"></span> Aria is thinking about your answer…</span>`;
    try {
      const body = { idx: turn.idx, answer, skipped, duration_sec: recorder.seconds > 0 ? Math.round(recorder.seconds * 10) / 10 : null };
      if (isCode) Object.assign(body, { code, tests_passed: tests?.passed ?? 0, tests_total: tests?.total ?? turn.coding.tests.length });
      const res = await api(`/api/interviews/${id}/answer`, { method: "POST", body });
      localStorage.removeItem(draftKey);
      lockInputs(false);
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
      lockInputs(false);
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
    localStorage.removeItem(draftKey);
    location.hash = res.deleted ? "#/" : `#/report/${id}`;
  });

  await ask("", prog.answered === 0);
}

// ------------------------------------------------------------------ report

function ring(score) {
  const r = 80, c = 2 * Math.PI * r;
  const color = { good: "#059669", warn: "#d97706", bad: "#dc2626" }[scoreClass(score)] || "#2563eb";
  return `<div class="ring"><svg width="180" height="180" viewBox="0 0 180 180">
    <circle cx="90" cy="90" r="${r}" fill="none" stroke="#edf1f6" stroke-width="12"/>
    <circle cx="90" cy="90" r="${r}" fill="none" stroke="${color}" stroke-width="12" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - score / 100)}" style="transition:stroke-dashoffset 1s"/></svg>
    <div class="num"><div><b>${Math.round(score)}</b><span>out of 100</span></div></div></div>`;
}

function starChips(star) {
  if (!star) return "";
  return `<div class="star">${["situation", "task", "action", "result"].map((k) =>
    `<span class="chip ${star[k] ? "good" : "bad"}">${star[k] ? "✓" : "✗"} ${k[0].toUpperCase() + k.slice(1)}</span>`).join("")}</div>`;
}

const VERDICT_LINES = {
  "Interview-ready": "You'd hold your own in the real thing.",
  "Almost there": "A few sharper answers and you're ready.",
  "Developing": "The foundations are there. Now add depth.",
  "Needs practice": "Every strong candidate started here.",
};

async function renderReport(id) {
  loading("Putting your report together…");
  const { interview: iv, report: r, turns } = await api(`/api/interviews/${id}/report`);
  const d = r.delivery;
  const wpmPos = d.avg_wpm ? Math.max(0, Math.min(100, ((d.avg_wpm - 70) / 150) * 100)) : null;
  const byAi = !((iv.evaluator || "").includes("heuristic") || !iv.evaluator);
  const mode = iv.mode === "hr" ? "HR round" : `${iv.mode[0].toUpperCase() + iv.mode.slice(1)} interview`;

  app.innerHTML = `
  <div class="row between no-print" style="margin-bottom:28px">
    <a href="#/" class="btn quiet sm">${icon("back")} Overview</a>
    <div class="row"><button class="btn ghost sm" id="print">${icon("print")} Save as PDF</button><a class="btn sm" href="#/new">Practise again</a></div>
  </div>

  <section class="report-head">
    ${ring(r.overall_score)}
    <div>
      <div class="eyebrow">${esc(iv.role)} · ${esc(mode)} · ${fmtDate(iv.completed_at)}</div>
      <h1>${esc(r.verdict)}<em>${esc(VERDICT_LINES[r.verdict] || "")}</em></h1>
      <p class="lede" style="margin-top:0">${esc(r.summary)}</p>
      <div class="meta" style="margin-top:14px"><span>${r.questions_answered} of ${r.questions_total} questions answered</span><span>${["", "Easy", "Medium", "Hard"][iv.difficulty] || ""} difficulty</span><span>${esc(iv.persona[0].toUpperCase() + iv.persona.slice(1))} interviewer</span><span>${byAi ? "Scored by AI" : "Scored by rule-based evaluator"}</span></div>
    </div>
  </section>

  <div class="grid g3 mt2">
    <div class="card"><div class="card-head"><h3>Scores</h3><span class="small muted">avg. of 5</span></div><div class="stack">${dimBars(r.dimensions)}</div>
      ${Object.keys(r.type_scores).length ? `<hr class="rule"/><div class="stack">${Object.entries(r.type_scores).map(([k, v]) => `<div class="row between small"><span class="muted">${TYPE_LABELS[k] || k}</span>${scoreBadge(v)}</div>`).join("")}</div>` : ""}</div>
    <div class="card"><h3>What went well</h3><ul class="clean list-good">${r.strengths.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
      <h3 class="mt">What to sharpen</h3><ul class="clean list-warn">${r.improvements.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div>
    <div class="card"><h3>How you sounded</h3>
      <div class="eyebrow mt">Pace</div>
      <div class="big-figure">${d.avg_wpm ? `${d.avg_wpm}<small>words / min</small>` : '<span class="small muted" style="font-family:var(--sans)">Not measured, answers were typed</span>'}</div>
      ${wpmPos != null ? `<div class="wpm-scale"><i style="left:${wpmPos}%"></i></div><div class="row between small muted"><span>Slow</span><span>120–160 ideal</span><span>Fast</span></div>` : ""}
      <div class="eyebrow mt">Filler words</div>
      <div class="big-figure">${d.filler_count}<small>${d.filler_rate} per 100 words</small></div>
      ${d.top_fillers.length ? `<div class="chips" style="margin-top:8px">${d.top_fillers.map(([f, n]) => `<span class="chip">"${esc(f)}" ×${n}</span>`).join("")}</div>` : ""}
      ${r.star_rate ? `<div class="eyebrow mt">STAR structure</div><div class="chips" style="margin-top:6px">${Object.entries(r.star_rate).map(([k, v]) => `<span class="chip ${v >= 75 ? "good" : v >= 40 ? "warn" : "bad"}">${k[0].toUpperCase() + k.slice(1)} ${v}%</span>`).join("")}</div>` : ""}
    </div>
  </div>

  <div class="card mt"><div class="card-head"><h3>Before your next interview, ${esc(firstName())}</h3></div><ol class="next">${r.next_steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol></div>

  <div class="section-title"><h2>Answer by answer</h2><span class="small muted no-print">Open any question for feedback and a model answer</span></div>
  ${turns.map((t) => {
    const e = t.eval || {};
    const s100 = e.overall ? e.overall * 20 : null;
    const m = t.metrics || {};
    return `<details class="qa">
      <summary>${scoreBadge(s100)}<span class="q">${t.kind === "followup" ? '<span class="muted">Follow-up · </span>' : `<span class="muted num">${String(t.main_no).padStart(2, "0")} · </span>`}${esc(t.question)}</span>
        <span class="small muted">${TYPE_LABELS[t.qtype] || t.qtype}</span>${icon("chev", "i chev")}</summary>
      <div class="qa-body">
        ${e.scores ? `<div class="mini-scores">${Object.entries(DIM_LABELS).map(([k, l]) => `<div><b>${e.scores[k]}</b>${l}</div>`).join("")}</div>` : ""}
        <h4 class="mt">You said</h4>
        ${t.code ? `<pre class="code">${esc(t.code)}</pre>` : ""}
        <div class="answer-text">${t.answer ? esc(t.answer) : '<span class="muted">Skipped</span>'}</div>
        ${m.word_count ? `<div class="small muted" style="margin-top:6px">${m.word_count} words${m.wpm ? ` · ${m.wpm} words/min` : ""}${m.filler_count ? ` · ${m.filler_count} filler words` : ""}</div>` : ""}
        ${e.evidence ? `<h4>The line that mattered</h4><div class="quote">“${esc(e.evidence)}”</div>` : ""}
        ${e.feedback ? `<h4>Feedback</h4><p>${esc(e.feedback)}</p>` : ""}
        ${e.strengths?.length ? `<h4>Did well</h4><ul class="clean list-good">${e.strengths.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${e.missing_points?.length ? `<h4>Missing</h4><ul class="clean list-warn">${e.missing_points.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
        ${t.qtype === "behavioral" && e.star ? `<h4>STAR check</h4>${starChips(e.star)}` : ""}
        ${e.model_answer ? `<h4>A strong answer</h4><p>${esc(e.model_answer)}</p>` : ""}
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
