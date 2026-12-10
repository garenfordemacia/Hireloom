#!/usr/bin/env node
/**
 * premium-review.mjs — Premium CV pass via Claude Code headless (claude -p).
 *
 * Runs the cv-ats-optimizer + mantu-humanizer skills (the full 5-step pipeline)
 * on the Gemini draft for an approved offer, producing the FINAL ATS-safe CV.
 * Uses Maxime's Claude subscription (claude -p), $0 marginal cost.
 *
 * Triggered by telegram-listener.mjs after auto-tailor for offers scoring ≥ 4.0,
 * or run by hand:  node premium-review.mjs --num 16
 *
 * REQUIRES a one-time CLI login (separate from the desktop app):
 *   "<claude-bin>" login        (see resolveClaudeBin output / README)
 * Until then it degrades gracefully: it notifies Telegram that a manual
 * premium pass is pending, and never crashes the pipeline.
 */

import { join } from 'path';
import { existsSync, readdirSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { homedir } from 'os';
import { ROOT, loadEnv, readSafe, slugify, fetchJD, loadApprovals, saveApprovals } from './auto-lib.mjs';
import { tgConfigured, tgSend, tgSendDocument } from './telegram.mjs';

loadEnv();
const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const NUM = opt('--num');
const INSTRUCTIONS = opt('--instructions') || '';   // optional rework instructions from Telegram

// ── Resolve the claude binary (PATH first, else newest desktop-app bundle) ───
export function resolveClaudeBin() {
  const fromPath = spawnSync('bash', ['-lc', 'command -v claude'], { encoding: 'utf-8' });
  if (fromPath.status === 0 && fromPath.stdout.trim()) return fromPath.stdout.trim();
  const base = join(homedir(), 'Library', 'Application Support', 'Claude', 'claude-code');
  if (existsSync(base)) {
    const versions = readdirSync(base)
      .map(v => join(base, v, 'claude.app', 'Contents', 'MacOS', 'claude'))
      .filter(existsSync)
      .sort();
    if (versions.length) return versions[versions.length - 1]; // newest version dir
  }
  return null;
}

// ── Resolve offer + tailored draft ───────────────────────────────────────────
function findReport(num) {
  const dir = join(ROOT, 'reports');
  const pad = String(num).padStart(3, '0');
  const f = existsSync(dir) && readdirSync(dir).find(x => x.startsWith(pad + '-') && x.endsWith('.md'));
  return f ? join(dir, f) : null;
}

if (!NUM) { console.error('❌ Donne --num <n>.'); process.exit(1); }
const rp = findReport(NUM);
if (!rp) { console.error(`❌ Rapport ${NUM} introuvable.`); process.exit(1); }
const t = readSafe(rp);
const g = (k) => (t.match(new RegExp(`^${k}:\\s*["']?(.+?)["']?\\s*$`, 'm')) || [])[1] || '';
const company = g('company'), role = g('role'), url = g('url');
const slug = slugify(`${company}-${role}`).slice(0, 50);
const draft = `output/cv-${slug}.md`;
const finalOut = `output/cv-${slug}-final.md`;

const bin = resolveClaudeBin();
const notify = async (msg) => { if (tgConfigured()) { try { await tgSend(msg); } catch {} } };

if (!bin) {
  console.error('❌ Binaire claude introuvable.');
  await notify(`📄 <b>${company}</b> : relecture premium impossible (CLI claude introuvable). À faire en session Claude.`);
  process.exit(1);
}

// ── Pre-flight: is the CLI logged in? ────────────────────────────────────────
const ping = spawnSync(bin, ['-p', 'Reply with exactly: OK', '--output-format', 'text'],
  { cwd: ROOT, encoding: 'utf-8', timeout: 60000 });
if (/not logged in|please run \/login/i.test((ping.stdout || '') + (ping.stderr || ''))) {
  console.error('⚠️  CLI claude non connecté.');
  await notify(`📄 <b>${company} — ${role}</b> : brouillon CV prêt. Relecture premium en attente (CLI Claude à connecter une fois). Tape ✅ en session, ou je la ferai quand tu ouvres Claude.`);
  process.exit(2);
}

// ── Fetch JD to ground the optimizer ─────────────────────────────────────────
const jd = await fetchJD(url);
const jdText = jd.ok ? jd.text.slice(0, 8000) : '[JD indisponible — utilise le rapport et le brouillon]';

const prompt = `Tu es dans le repo Hireloom (career-ops). Produis la version FINALE, ATS-safe et humanisée, du CV pour cette offre.

OFFRE : ${company} — ${role}
URL : ${url}

UTILISE la skill **cv-ats-optimizer** (pipeline 5 étapes : parse posting, gap analysis, keyword integration, ATS-format, humanizer pass) PUIS la skill **mantu-humanizer** en passe finale.

FICHIERS :
- CV de base (source de vérité) : cv.md
- Brouillon taillé (Gemini) à améliorer : ${draft}
- GARDE-FOUS OBLIGATOIRES (priment sur tout) : modes/_profile.md  ← lis-les et respecte-les À LA LETTRE
  (jamais "net new ARR" sur le 6.4M ; "led/owned" seulement Husky/GE/Philips/Veolia/Nestlé ; "BU footprint includes" McCain/AB InBev/Thomson ; PCC = "a leading Healthcare SaaS platform" ; jamais Roche/Sanofi ; NEXUS = R&D pas prod ; zéro invention).

JOB DESCRIPTION :
${jdText}
${INSTRUCTIONS ? `\n🔧 RETOUCHES DEMANDÉES PAR LE CANDIDAT (priment, applique-les en respectant les garde-fous) :\n${INSTRUCTIONS}\n` : ''}
LIVRABLE :
1. Écris le CV final (markdown complet, ATS-safe, mono-colonne, sections standard) dans le fichier : ${finalOut}
2. Termine ta réponse par le rapport : ATS Match Score /100 + Slop Score /50 + les "Honesty flags" éventuels.
Aucune invention. Tout doit être interview-defensible.`;

console.log(`✂️  Relecture premium (claude -p) : ${company} — ${role}…`);
const run = spawnSync(bin, ['-p', prompt, '--output-format', 'text', '--dangerously-skip-permissions'],
  { cwd: ROOT, encoding: 'utf-8', timeout: 600000, maxBuffer: 1024 * 1024 * 20 });

const out = (run.stdout || '').trim();
console.log(out.slice(-2000));

if (existsSync(join(ROOT, finalOut))) {
  // Render the final PDF from the polished markdown
  const pdfName = `cv-${slug}-final.pdf`;
  spawnSync('node', [join(ROOT, 'generate-cv-pdf.mjs'), '--cv', finalOut, '--out', pdfName],
    { cwd: ROOT, encoding: 'utf-8' });
  const scoreM = out.match(/match\s*score[^\d]{0,10}(\d{1,3})\s*\/\s*100/i);
  // Record the premium final as THE CV for this offer (used on cvok → output/cv.pdf).
  try {
    const ap = loadApprovals();
    if (ap.offers[String(NUM)]) { ap.offers[String(NUM)].cv_pdf = `output/${pdfName}`; ap.offers[String(NUM)].premium = true; saveApprovals(ap); }
  } catch { /* non-fatal */ }
  if (tgConfigured()) {
    const caption =
      `✅ <b>CV premium — à valider</b> — ${company} (${role})${INSTRUCTIONS ? ' (retouché)' : ''}\n` +
      `${scoreM ? `🎯 Match ATS : ${scoreM[1]}/100\n` : ''}` +
      `Relu par Claude (cv-ats-optimizer + humanizer), garde-fous respectés.\n` +
      `Relis le PDF, puis valide ou demande une retouche :`;
    const buttons = [[
      { text: '✅ Valider CV', callback_data: `cvok:${NUM}` },
      { text: '✏️ Retoucher', callback_data: `cvedit:${NUM}` },
    ]];
    try {
      await tgSendDocument(join(ROOT, 'output', pdfName), { caption, buttons });
    } catch (e) {
      // Fallback to a text message if the upload fails.
      await tgSend(caption + `\nFichier : output/${pdfName}`, { buttons });
    }
  }
  console.log(`✅ Final : ${finalOut} + output/${pdfName}`);
} else {
  await notify(`⚠️ <b>${company}</b> : la relecture premium n'a pas produit de fichier final. À vérifier en session.`);
  console.error('⚠️ Pas de fichier final produit.');
  process.exit(1);
}
