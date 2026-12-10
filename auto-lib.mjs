#!/usr/bin/env node
/**
 * auto-lib.mjs — Shared helpers for the autonomous pipeline.
 *
 * Used by: auto-evaluate.mjs, auto-cycle.mjs, telegram.mjs,
 *          telegram-listener.mjs, auto-tailor.mjs.
 *
 * Zero external dependencies — uses Node 22 native fetch + fs.
 * Reads secrets from .env via a tiny inline parser (no dotenv needed),
 * so every script works identically whether launched by hand, by npm,
 * or by launchd/cron (which start from a minimal environment).
 */

import {
  readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync,
} from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

export const ROOT = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// .env loader (no dependency). Only fills vars that aren't already set.
// ---------------------------------------------------------------------------
export function loadEnv() {
  const p = join(ROOT, '.env');
  if (!existsSync(p)) return;
  for (const raw of readFileSync(p, 'utf-8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

// ---------------------------------------------------------------------------
// upsertEnv — add or replace a KEY=value line in .env (creates file if absent).
// Used by telegram-setup to persist the captured chat id.
// ---------------------------------------------------------------------------
export function upsertEnv(key, value) {
  const p = join(ROOT, '.env');
  let lines = existsSync(p) ? readFileSync(p, 'utf-8').split('\n') : [];
  const idx = lines.findIndex(l => l.trim().startsWith(`${key}=`));
  const entry = `${key}=${value}`;
  if (idx >= 0) lines[idx] = entry;
  else {
    if (lines.length && lines[lines.length - 1].trim() !== '') lines.push('');
    lines.push(entry);
  }
  writeFileSync(p, lines.join('\n'), 'utf-8');
  process.env[key] = value;
}

// ---------------------------------------------------------------------------
// Small fs helpers
// ---------------------------------------------------------------------------
export function readSafe(path, fallback = '') {
  try { return readFileSync(path, 'utf-8'); } catch { return fallback; }
}

export function slugify(s) {
  return String(s).toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function today() {
  return new Date().toISOString().split('T')[0];
}

// ---------------------------------------------------------------------------
// Pipeline parsing — reads data/pipeline.md "- [ ] URL | Company | Role"
// ---------------------------------------------------------------------------
export function parsePipeline() {
  const txt = readSafe(join(ROOT, 'data', 'pipeline.md'));
  const out = [];
  for (const raw of txt.split('\n')) {
    const m = raw.match(/^-\s*\[(x| )\]\s*(https?:\/\/\S+)\s*(.*)$/i);
    if (!m) continue;
    const rest = (m[3] || '').replace(/^\|?\s*/, '');
    const parts = rest.split('|').map(s => s.trim()).filter(Boolean);
    out.push({
      url: m[2],
      done: m[1].toLowerCase() === 'x',
      company: parts[0] || '',
      role: parts[1] || '',
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dedup — which URLs have we already evaluated?
// Source of truth = `url:` frontmatter across reports/*.md, plus a state file.
// ---------------------------------------------------------------------------
const STATE_PATH = join(ROOT, 'data', 'auto-eval-state.json');

export function loadState() {
  try { return JSON.parse(readSafe(STATE_PATH, '{}')) || {}; }
  catch { return {}; }
}
export function saveState(state) {
  mkdirSync(join(ROOT, 'data'), { recursive: true });
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
}

export function evaluatedUrls() {
  const urls = new Set();
  // 1. report frontmatter
  const repDir = join(ROOT, 'reports');
  if (existsSync(repDir)) {
    for (const f of readdirSync(repDir).filter(f => f.endsWith('.md'))) {
      const m = readSafe(join(repDir, f)).match(/^url:\s*["']?(\S+?)["']?\s*$/m);
      if (m) urls.add(normUrl(m[1]));
    }
  }
  // 2. state file
  const st = loadState();
  for (const u of Object.keys(st.evaluated || {})) urls.add(normUrl(u));
  return urls;
}

export function normUrl(u) {
  return String(u).split('?')[0].replace(/\/+$/, '').toLowerCase();
}

// ---------------------------------------------------------------------------
// Approvals store — the bridge between the digest sender and the listener.
// data/approvals.json : { offers: { "<num>": { …, status: pending|approved|rejected } } }
// ---------------------------------------------------------------------------
const APPROVALS_PATH = join(ROOT, 'data', 'approvals.json');

export function loadApprovals() {
  try {
    const j = JSON.parse(readSafe(APPROVALS_PATH, '{}')) || {};
    j.offers = j.offers || {};
    return j;
  } catch { return { offers: {} }; }
}
export function saveApprovals(a) {
  mkdirSync(join(ROOT, 'data'), { recursive: true });
  writeFileSync(APPROVALS_PATH, JSON.stringify(a, null, 2), 'utf-8');
}

// ---------------------------------------------------------------------------
// updateTrackerStatus — swap the Status cell of one row in applications.md.
// Matches the row whose first column equals `num`. Canonical states only.
// (Safe: only touches the Status cell; leaves every other cell intact.)
// ---------------------------------------------------------------------------
export function updateTrackerStatus(num, status, { note } = {}) {
  const p = join(ROOT, 'data', 'applications.md');
  if (!existsSync(p)) return false;
  const lines = readFileSync(p, 'utf-8').split('\n');
  let changed = false;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith('|')) continue;
    const cells = lines[i].split('|');
    // cells: ['', ' num ', ' date ', ' company ', ' role ', ' score ', ' status ', ' pdf ', ' report ', ' notes ', '']
    if (cells.length < 10) continue;
    if (cells[1].trim() !== String(num)) continue;
    cells[6] = ` ${status} `;
    if (note != null) cells[9] = ` ${String(note).replace(/\|/g, '/').slice(0, 200)} `;
    lines[i] = cells.join('|');
    changed = true;
    break;
  }
  if (changed) writeFileSync(p, lines.join('\n'), 'utf-8');
  return changed;
}

// ---------------------------------------------------------------------------
// Apply queue — human-readable list of offers approved for application.
// data/apply-queue.md  (gitignored, contains the offers you said ✅ to)
// ---------------------------------------------------------------------------
export function appendApplyQueue(o) {
  const p = join(ROOT, 'data', 'apply-queue.md');
  const header = '# File d’attente — offres validées (à postuler)\n\n' +
    'Offres que tu as validées ✅ via Telegram. Lance l’autopilot depuis le dashboard.\n\n';
  let body = existsSync(p) ? readFileSync(p, 'utf-8') : header;
  const tailored = o.tailored ? ' · 📄 CV taillé' : '';
  const line = `- [ ] [${o.score}/5] **${o.company}** — ${o.role}${tailored} · ${o.url} · _(rapport ${String(o.num).padStart(3, '0')}, validé ${today()})_\n`;
  if (body.includes(o.url)) return;          // idempotent
  mkdirSync(join(ROOT, 'data'), { recursive: true });
  writeFileSync(p, body + line, 'utf-8');
}

// ---------------------------------------------------------------------------
// Report numbering — sequential, max existing + 1, 3-digit.
// ---------------------------------------------------------------------------
export function nextReportNumber() {
  const nums = [];
  // report files
  const repDir = join(ROOT, 'reports');
  if (existsSync(repDir)) {
    for (const f of readdirSync(repDir)) {
      if (/^\d{3}-/.test(f)) { const n = parseInt(f.slice(0, 3), 10); if (!isNaN(n)) nums.push(n); }
    }
  }
  // tracker row numbers (the tracker can number ahead of report files)
  const trk = join(ROOT, 'data', 'applications.md');
  if (existsSync(trk)) {
    for (const line of readFileSync(trk, 'utf-8').split('\n')) {
      const m = line.match(/^\|\s*(\d+)\s*\|/);
      if (m) nums.push(parseInt(m[1], 10));
    }
  }
  return nums.length ? Math.max(...nums) + 1 : 1;
}

// ---------------------------------------------------------------------------
// JD fetcher — pulls live posting text from the ATS public API.
// Supports Greenhouse, Ashby, Lever. Returns {ok,title,location,text,comp}.
// ---------------------------------------------------------------------------
const stripHtml = (h) => String(h)
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&#39;/g, "'").replace(/&quot;/g, '"')
  .replace(/&[a-z]+;/g, ' ')
  .replace(/\s+/g, ' ').trim();

export async function fetchJD(url) {
  try {
    if (/greenhouse\.io/.test(url)) return await fetchGreenhouse(url);
    if (/ashbyhq\.com/.test(url))  return await fetchAshby(url);
    if (/lever\.co/.test(url))     return await fetchLever(url);
    return { ok: false, reason: 'unsupported-ats', text: '' };
  } catch (e) {
    return { ok: false, reason: e.message, text: '' };
  }
}

async function fetchGreenhouse(url) {
  // …/{slug}/jobs/{id}
  const m = url.match(/greenhouse\.io\/(?:embed\/job_app\?for=)?([^/?]+)\/jobs\/(\d+)/)
        || url.match(/greenhouse\.io\/([^/?]+)\/jobs\/(\d+)/);
  if (!m) return { ok: false, reason: 'gh-parse', text: '' };
  const [, slug, id] = m;
  const r = await fetch(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs/${id}?content=true`);
  if (!r.ok) return { ok: false, reason: `gh-${r.status}`, text: '' };
  const j = await r.json();
  return {
    ok: true,
    title: j.title || '',
    location: (j.location && j.location.name) || '',
    text: stripHtml(j.content || ''),
    comp: '',
  };
}

async function fetchAshby(url) {
  // jobs.ashbyhq.com/{slug}/{id}
  const m = url.match(/ashbyhq\.com\/([^/?]+)\/([0-9a-f-]{16,})/i);
  if (!m) return { ok: false, reason: 'ashby-parse', text: '' };
  const [, slug, id] = m;
  const r = await fetch(`https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`);
  if (!r.ok) return { ok: false, reason: `ashby-${r.status}`, text: '' };
  const j = await r.json();
  const p = (j.jobs || []).find(x => x.id === id);
  if (!p) return { ok: false, reason: 'ashby-not-listed', text: '' };
  return {
    ok: true,
    title: p.title || '',
    location: p.location || '',
    text: p.descriptionPlain || stripHtml(p.descriptionHtml || ''),
    comp: (p.compensation && p.compensation.compensationTierSummary) || '',
  };
}

async function fetchLever(url) {
  // jobs.lever.co/{slug}/{id}
  const m = url.match(/lever\.co\/([^/?]+)\/([0-9a-f-]{16,})/i);
  if (!m) return { ok: false, reason: 'lever-parse', text: '' };
  const [, slug, id] = m;
  const r = await fetch(`https://api.lever.co/v0/postings/${slug}/${id}`);
  if (!r.ok) return { ok: false, reason: `lever-${r.status}`, text: '' };
  const p = await r.json();
  const loc = (p.categories && (p.categories.location || p.categories.allLocations)) || '';
  return {
    ok: true,
    title: p.text || '',
    location: Array.isArray(loc) ? loc.join(', ') : loc,
    text: stripHtml(p.descriptionPlain || p.description || '') +
          ' ' + stripHtml((p.lists || []).map(l => (l.text || '') + ' ' + (l.content || '')).join(' ')),
    comp: '',
  };
}

// ---------------------------------------------------------------------------
// Gemini REST (no SDK). Free model gemini-2.0-flash. Returns text.
// ---------------------------------------------------------------------------
export async function geminiGenerate(prompt, { model = process.env.GEMINI_MODEL || 'gemini-2.5-flash', temperature = 0.4, maxOutputTokens = 8192, json = false } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY missing');
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
  const generationConfig = { temperature, maxOutputTokens };
  if (json) {
    generationConfig.responseMimeType = 'application/json';   // forces valid JSON
    generationConfig.thinkingConfig = { thinkingBudget: 0 };  // no thinking tokens → full budget for output
  }
  const r = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig,
    }),
  });
  if (!r.ok) {
    const body = await r.text();
    throw new Error(`gemini-${r.status}: ${body.slice(0, 200)}`);
  }
  const j = await r.json();
  const text = j?.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '';
  if (!text) throw new Error('gemini-empty-response');
  return text;
}

// ---------------------------------------------------------------------------
// atsScore — score a CV vs a live JD the way an ATS + AI screener would.
// Returns { match_score, verdict, must_haves[], keywords_present[],
//           keywords_missing[], truthful_additions[], honest_gaps[] }.
// Shared by ats-match.mjs (CLI) and auto-tailor.mjs (close-the-gaps pass).
// ---------------------------------------------------------------------------
export async function atsScore({ url, cv, company = '', role = '', jdText = '' }) {
  if (!jdText) {
    const jd = await fetchJD(url);
    if (!jd.ok) throw new Error(`JD indisponible (${jd.reason})`);
    jdText = jd.text;
  }
  const prompt = `Tu es un agent de screening de CV (ATS + IA) utilisé par un recruteur pour PRÉ-FILTRER les candidats.
Tu notes la compatibilité EXACTEMENT comme le ferait le filtre automatique du recruteur.

1. Extrais les EXIGENCES (must-have) et "nice-to-have" de l'offre.
2. Extrais les MOTS-CLÉS ATS recherchés (compétences, outils, intitulés, années, certifs).
3. Pour chaque exigence : "met" / "partial" / "missing" + preuve (citation courte du CV).
4. Mots-clés PRÉSENTS vs MANQUANTS (qu'un filtre chercherait et qui sont absents).
5. "truthful_additions" : reformulations/mots-clés que le candidat PEUT ajouter EN VÉRITÉ (il a l'expérience
   mais ne l'a pas formulée avec le terme de l'offre). N'invente RIEN.
6. "honest_gaps" : vrais manques qu'il NE PEUT PAS combler honnêtement.
7. match_score 0-100 = probabilité de passer le 1er tri automatique.

Réponds UNIQUEMENT en JSON valide, schéma exact :
{"match_score":0,"verdict":"strong|borderline|weak","must_haves":[{"req":"","status":"met|partial|missing","evidence":""}],"keywords_present":[],"keywords_missing":[],"truthful_additions":[],"honest_gaps":[]}

═══ OFFRE : ${company} — ${role} ═══
${jdText.slice(0, 7000)}

═══ CV DU CANDIDAT ═══
${cv}`;
  const out = await geminiGenerate(prompt, { temperature: 0.2, maxOutputTokens: 8192, json: true });
  return JSON.parse(out);
}

// ---------------------------------------------------------------------------
// sleep — gentle throttle to respect free-tier rate limits
// ---------------------------------------------------------------------------
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
