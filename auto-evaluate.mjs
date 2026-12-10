#!/usr/bin/env node
/**
 * auto-evaluate.mjs — Autonomous bulk evaluator (Gemini, free tier).
 *
 * Walks data/pipeline.md, fetches each live JD from its ATS API, scores it
 * A–F + Block G against cv.md using the same logic as gemini-eval.mjs, then
 * writes a house-format report (reports/NNN-…) + a tracker TSV, and merges.
 *
 * Skips any URL already evaluated (report frontmatter `url:` or state file).
 * Designed to run head-less from launchd: prints a JSON summary on stdout.
 *
 * Usage:
 *   node auto-evaluate.mjs                 # evaluate up to --max new offers
 *   node auto-evaluate.mjs --max 8         # cap this run (default 12)
 *   node auto-evaluate.mjs --dry-run       # fetch + list, NO Gemini call
 *   node auto-evaluate.mjs --json          # machine-readable summary only
 *
 * Requires: GEMINI_API_KEY in .env  (free: https://aistudio.google.com/apikey)
 */

import { writeFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { spawnSync } from 'child_process';
import {
  ROOT, loadEnv, readSafe, slugify, today,
  parsePipeline, evaluatedUrls, normUrl, nextReportNumber,
  loadState, saveState, fetchJD, geminiGenerate, sleep,
} from './auto-lib.mjs';

loadEnv();

// ── CLI flags ──────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt  = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const MAX     = parseInt(opt('--max', '12'), 10);
const DRY_RUN = flag('--dry-run');
const JSON_ONLY = flag('--json');
const log = (...a) => { if (!JSON_ONLY) console.log(...a); };

// ── Context (built once) ─────────────────────────────────────────────────────
const sharedCtx = readSafe(join(ROOT, 'modes', '_shared.md'), '[missing]');
const ofertaCtx = readSafe(join(ROOT, 'modes', 'oferta.md'), '[missing]');
const cvContent = readSafe(join(ROOT, 'cv.md'), '[missing]');
const profileCtx = readSafe(join(ROOT, 'modes', '_profile.md'), '');

function buildPrompt({ company, role, url, location, comp, jd }) {
  return `Tu es Hireloom, un assistant de recherche d'emploi IA.
Tu évalues une offre d'emploi face au CV du candidat avec un système de notation A–G.
Réponds EN FRANÇAIS. Suis exactement la méthodologie ci-dessous.

═══ CONTEXTE SYSTÈME (_shared.md) ═══
${sharedCtx}

═══ MODE ÉVALUATION (oferta.md) ═══
${ofertaCtx}

═══ CV DU CANDIDAT (cv.md) ═══
${cvContent}

═══ PROFIL & POSITIONNEMENT DU CANDIDAT (_profile.md — priorités de rôles + garde-fous) ═══
${profileCtx || '[non défini]'}
Note de scoring : ce candidat est un profil HYBRIDE techno-commercial. Un rôle Solutions/Sales Engineer,
Strategic/Enterprise AE, TAM, Customer Success Enterprise ou Alliances peut être un EXCELLENT fit même
s'il n'est pas "AE volume" classique. Évalue le fit réel par rapport à ses 3 tiers, pas à un moule AE pur.

═══ FAITS VÉRIFIÉS SUR CETTE OFFRE (ne pas halluciner, utilise-les) ═══
Entreprise : ${company || 'inconnue'}
Poste : ${role || 'inconnu'}
URL : ${url}
Lieu (depuis l'ATS) : ${location || 'non précisé'}
Rémunération (depuis l'ATS) : ${comp || 'non publiée'}

═══ RÈGLES OPÉRATIONNELLES ═══
1. Pas d'accès web/Playwright : Bloc D (rému) = estimation marché si non publiée, clairement notée. Bloc G (légitimité) = analyse du texte de la fiche (l'offre est déjà vérifiée active via l'API ATS, HTTP 200).
2. SOIS CONCIS — c'est un screening de masse. Génère les Blocs A à G en quelques lignes chacun. NE génère PAS de plan d'entretien, NI de tables/histoires STAR, NI de CV taillé (hors périmètre). Honnête : score < 4.0 = déconseille de postuler.
3. Tiens compte des deal-breakers du candidat (pas de relocation, pas de travail US sans autorisation — il est PR canadien à Toronto, pas autorisé US ; min 170K CAD).
4. TERMINE IMPÉRATIVEMENT par ce bloc machine-lisible EXACT (ne l'oublie jamais, c'est le plus important) :

---SCORE_SUMMARY---
COMPANY: <nom>
ROLE: <intitulé>
SCORE: <décimal, ex 3.8>
ARCHETYPE: <archétype détecté>
LEGITIMACY: <High Confidence | Proceed with Caution | Suspicious>
COMP: <fourchette ou estimation courte>
NOTE: <une ligne FR, max 160 car, verdict + raison clé>
---END_SUMMARY---

JOB DESCRIPTION À ÉVALUER :

${jd}`;
}

function parseSummary(text) {
  const m = text.match(/---SCORE_SUMMARY---\s*([\s\S]*?)---END_SUMMARY---/);
  const get = (k, d = '') => {
    if (!m) return d;
    const mm = m[1].match(new RegExp(`${k}:\\s*(.+)`));
    return mm ? mm[1].trim() : d;
  };
  return {
    company: get('COMPANY'), role: get('ROLE'),
    score: get('SCORE', '?'), archetype: get('ARCHETYPE', 'unknown'),
    legitimacy: get('LEGITIMACY', 'Proceed with Caution'),
    comp: get('COMP', ''), note: get('NOTE', ''),
    body: m ? text.replace(m[0], '').trim() : text.trim(),
  };
}

function writeReport({ num, company, role, url, score, archetype, legitimacy, comp, body, location }) {
  const pad = String(num).padStart(3, '0');
  const slug = slugify(company || 'offre');
  const date = today();
  const file = `${pad}-${slug}-${date}.md`;
  const fm = `---
company: "${(company || '').replace(/"/g, "'")}"
role: "${(role || '').replace(/"/g, "'")}"
score: ${score}
status: Evaluated
date: ${date}
archetype: "${(archetype || '').replace(/"/g, "'")}"
legitimacy: "${legitimacy}"
url: "${url}"
comp: "${(comp || 'non publiée').replace(/"/g, "'")}"
pdf: "—"
tags: [evaluation, auto, gemini]
---

# Évaluation : ${company} — ${role}

**Date :** ${date}
**Archetype :** ${archetype}
**Score :** ${score}/5
**URL :** ${url}
**Legitimacy :** ${legitimacy}
**Vérification :** Active (API ATS, HTTP 200)${location ? ` — ${location}` : ''}
**PDF :** —
**Outil :** Gemini (auto-evaluate)

---

${body}
`;
  mkdirSync(join(ROOT, 'reports'), { recursive: true });
  writeFileSync(join(ROOT, 'reports', file), fm, 'utf-8');
  return file;
}

function writeTsv({ num, company, role, score, file, note }) {
  const cleanNote = (note || `Auto-éval Gemini. Voir rapport.`).replace(/\t/g, ' ').slice(0, 200);
  const line = [
    num, today(), company, role, 'Evaluated', `${score}/5`, '❌',
    `[${num}](reports/${file})`, cleanNote,
  ].join('\t') + '\n';
  mkdirSync(join(ROOT, 'batch', 'tracker-additions'), { recursive: true });
  writeFileSync(join(ROOT, 'batch', 'tracker-additions', `${num}-${slugify(company)}.tsv`), line, 'utf-8');
}

// ── Main ─────────────────────────────────────────────────────────────────────
const pending = parsePipeline().filter(p => !p.done);
const seen = evaluatedUrls();
const fresh = pending.filter(p => !seen.has(normUrl(p.url)));

log(`\n🔎 Pipeline : ${pending.length} en attente · ${fresh.length} non évaluées · plafond ce run : ${MAX}`);

if (!DRY_RUN && !process.env.GEMINI_API_KEY) {
  console.error('❌ GEMINI_API_KEY manquante. Récupère une clé gratuite : https://aistudio.google.com/apikey puis ajoute-la au .env');
  if (JSON_ONLY) console.log(JSON.stringify({ ok: false, reason: 'no-gemini-key', evaluated: [] }));
  process.exit(1);
}

const batch = fresh.slice(0, MAX);
const results = [];
const state = loadState();
state.evaluated = state.evaluated || {};
let nextNum = nextReportNumber();

for (const [i, item] of batch.entries()) {
  log(`\n[${i + 1}/${batch.length}] ${item.company || '?'} — ${item.role || '?'}`);
  const jd = await fetchJD(item.url);
  if (!jd.ok || (jd.text || '').length < 300) {
    log(`   ⚠️  JD indisponible (${jd.reason || 'trop court'}) — sautée`);
    results.push({ url: item.url, company: item.company, ok: false, reason: jd.reason || 'short-jd' });
    continue;
  }
  const company = item.company || jd.title || 'Inconnu';
  const role = jd.title || item.role || 'Poste';

  if (DRY_RUN) {
    log(`   ✅ JD OK (${jd.text.length} car.) · lieu: ${jd.location || '—'} · rému: ${jd.comp || '—'}`);
    results.push({ url: item.url, company, role, ok: true, location: jd.location, comp: jd.comp, dryRun: true });
    continue;
  }

  try {
    const prompt = buildPrompt({ company, role, url: item.url, location: jd.location, comp: jd.comp, jd: jd.text });
    const out = await geminiGenerate(prompt, { maxOutputTokens: 16384 });
    const s = parseSummary(out);
    // Fallback: if the SCORE_SUMMARY block was missing, scrape a score from the body.
    if (s.score === '?' || s.score == null) {
      const fb = out.match(/score[^\d]{0,12}(\d(?:[.,]\d)?)\s*\/\s*5/i) || out.match(/\b(\d[.,]\d)\s*\/\s*5\b/);
      if (fb) s.score = fb[1].replace(',', '.');
    }
    // Normalise score to a bare decimal (Gemini sometimes returns "3.8/5").
    const scoreNum = (String(s.score).match(/\d+(?:\.\d+)?/) || ['0'])[0];
    s.score = scoreNum;
    const num = nextNum++;
    const file = writeReport({
      num, company, role, url: item.url,
      score: s.score, archetype: s.archetype, legitimacy: s.legitimacy,
      comp: s.comp || jd.comp, body: s.body, location: jd.location,
    });
    writeTsv({ num, company, role, score: s.score, file, note: s.note });
    state.evaluated[normUrl(item.url)] = { num, score: s.score, date: today() };
    log(`   ✅ ${company} — ${role} → ${s.score}/5 (rapport ${String(num).padStart(3, '0')})`);
    results.push({ url: item.url, company, role, ok: true, score: parseFloat(s.score) || null, num, file, note: s.note, location: jd.location });
    saveState(state);          // persist after each, so a crash mid-run loses nothing
    await sleep(4500);         // ~13 req/min — under Gemini free-tier 15 RPM
  } catch (e) {
    log(`   ❌ Gemini: ${e.message}`);
    results.push({ url: item.url, company, role, ok: false, reason: e.message });
    if (/gemini-429|quota|rate/i.test(e.message)) { log('   ⏸️  Quota atteint — arrêt propre.'); break; }
  }
}

// ── Merge tracker (skip on dry-run) ──────────────────────────────────────────
const evaluated = results.filter(r => r.ok && !r.dryRun);
if (evaluated.length) {
  log(`\n🔀 Fusion du tracker (${evaluated.length} nouvelles)…`);
  const m = spawnSync('node', [join(ROOT, 'merge-tracker.mjs')], { cwd: ROOT, encoding: 'utf-8' });
  if (!JSON_ONLY && m.stdout) log(m.stdout.trim());
}

const summary = {
  ok: true,
  pending: pending.length,
  fresh: fresh.length,
  evaluated: evaluated.map(r => ({ num: r.num, company: r.company, role: r.role, score: r.score, url: r.url, note: r.note, file: r.file })),
  skipped: results.filter(r => !r.ok).length,
  dryRun: DRY_RUN,
};
if (JSON_ONLY) console.log(JSON.stringify(summary));
else log(`\n✅ Terminé : ${evaluated.length} évaluées, ${summary.skipped} sautées.`);
