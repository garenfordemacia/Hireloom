#!/usr/bin/env node
/**
 * auto-tailor.mjs — Tailor the CV to one approved offer (Gemini) + render PDF.
 *
 * Triggered by telegram-listener.mjs when you ✅ an offer scoring ≥ 4.0, or run
 * by hand. It reads the canonical cv.md + the offer's report + the live JD, asks
 * Gemini to re-order/re-weight (NEVER invent facts), writes a tailored markdown
 * to output/cv-{slug}.md, renders output/cv-{slug}.pdf, and pings Telegram.
 *
 * The tailored CV is a DRAFT for your review — quality polish is best done by
 * Claude when you're at the Mac. Nothing is submitted.
 *
 * Usage:
 *   node auto-tailor.mjs --num 11           # tailor for report #11
 *   node auto-tailor.mjs --url <offer-url>  # tailor by URL
 */

import { spawnSync } from 'child_process';
import { join } from 'path';
import { writeFileSync, existsSync, readFileSync, readdirSync } from 'fs';
import {
  ROOT, loadEnv, readSafe, slugify,
  loadApprovals, saveApprovals, fetchJD, geminiGenerate, atsScore,
} from './auto-lib.mjs';
import { tgConfigured, tgSend, tgSendDocument } from './telegram.mjs';

loadEnv();

const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const NUM = opt('--num');
const URL_ARG = opt('--url');

// ── Resolve the offer (from approvals store, else from report frontmatter) ───
const approvals = loadApprovals();
let offer = null;
if (NUM && approvals.offers[String(NUM)]) offer = approvals.offers[String(NUM)];
else if (URL_ARG) offer = Object.values(approvals.offers).find(o => o.url === URL_ARG);

// Find the report file (for context + to mark PDF ✅ later)
function findReport(num) {
  const dir = join(ROOT, 'reports');
  if (!existsSync(dir)) return null;
  const pad = String(num).padStart(3, '0');
  const f = readdirSync(dir).find(f => f.startsWith(pad + '-') && f.endsWith('.md'));
  return f ? join(dir, f) : null;
}

if (!offer && NUM) {
  const rp = findReport(NUM);
  if (rp) {
    const t = readFileSync(rp, 'utf-8');
    const g = (k) => (t.match(new RegExp(`^${k}:\\s*["']?(.+?)["']?\\s*$`, 'm')) || [])[1] || '';
    offer = { num: NUM, company: g('company'), role: g('role'), url: g('url'), score: g('score'), file: rp.split('/').pop() };
  }
}

if (!offer) {
  console.error('❌ Offre introuvable. Donne --num <n> (validé) ou --url <url>.');
  process.exit(1);
}

const reportPath = findReport(offer.num);
const reportTxt = reportPath ? readSafe(reportPath) : '';
const cv = readSafe(join(ROOT, 'cv.md'), '[cv.md manquant]');
const profileCtx = readSafe(join(ROOT, 'modes', '_profile.md'), '');

console.log(`✂️  Tailoring CV pour ${offer.company} — ${offer.role} (rapport ${String(offer.num).padStart(3, '0')})…`);

// ── Fetch the live JD for grounding ──────────────────────────────────────────
let jdText = '';
try { const jd = await fetchJD(offer.url); if (jd.ok) jdText = jd.text; } catch { /* non-fatal */ }

// ── Ask Gemini to tailor (strict: no fabrication) ────────────────────────────
const prompt = `Tu es un rédacteur de CV senior (humain), expert ATS. Adapte le CV ci-dessous à l'offre.

RÈGLE D'OR — VÉRITÉ ABSOLUE :
- INTERDICTION TOTALE d'inventer ou de gonfler : aucune expérience, chiffre, employeur, diplôme,
  compétence, séniorité ou outil qui ne soit PAS déjà dans le CV original.
- N'écris JAMAIS "expert/expert in" ni "proven track record of [X]" si le CV ne le prouve pas noir sur blanc.
  Ex : un projet perso (NEXUS) = "a construit en autonomie", PAS "expert en agents IA".
- Tu peux SEULEMENT : réordonner, remonter le pertinent, reformuler avec le vocabulaire de l'offre
  (mots-clés ATS), ajuster le résumé, couper le moins pertinent.

COMPLÉTUDE OBLIGATOIRE :
- Reproduis TOUTES les sections du CV original EN ENTIER (Summary, Experience complète avec CHAQUE poste
  et ses puces, Education, Skills, Projects, Certifications, Languages). Ne résume pas, ne tronque pas.

STYLE HUMAIN (anti-détection IA) — applique ces interdits :
- ZÉRO em-dash (—). Utilise virgule, point, parenthèses.
- Mots BANNIS : leverage, robust, comprehensive, scalable, seamless, world-class, cutting-edge,
  best-in-class, synergy, ecosystem, spearheaded, passionate, dynamic, results-driven, "proven ability to".
- Pas de phrases creuses ("plays a crucial role", "is a testament to"). Sois SPÉCIFIQUE et chiffré.
- Verbes d'action concrets + métriques réelles du CV (CAD 6M+, 45+ consultants, 10 clients, 350K€, etc.).
- Garde la VOIX du CV original (sobre, factuelle, bilingue) — pas plus "lisse" que l'original.

GARDE-FOUS DE POSITIONNEMENT (à respecter ABSOLUMENT — priment sur tout) :
${profileCtx ? profileCtx.split('## ⛔')[1] ? '## ⛔' + profileCtx.split('## ⛔')[1].split('## Hidden')[0] : profileCtx : '[aucun]'}

Réponds UNIQUEMENT avec le markdown du CV taillé complet. Aucun commentaire, aucun bloc de code.

═══ OFFRE : ${offer.company} — ${offer.role} ═══
${jdText ? jdText.slice(0, 6000) : '[JD indisponible — appuie-toi sur le rapport ci-dessous]'}

═══ RAPPORT D'ÉVALUATION (points forts / gaps déjà identifiés) ═══
${reportTxt.slice(0, 3000)}

═══ CV ORIGINAL (source de vérité — reproduis tout, n'invente rien au-delà) ═══
${cv}`;

let tailored;
try {
  tailored = await geminiGenerate(prompt, { temperature: 0.4, maxOutputTokens: 8192 });
  tailored = tailored.replace(/^```(?:markdown)?\n?/i, '').replace(/\n?```\s*$/i, '').trim();
} catch (e) {
  console.error(`❌ Gemini: ${e.message}`);
  if (tgConfigured()) await tgSend(`⚠️ <b>${offer.company}</b> : échec du tailoring CV (${e.message}). À faire à la main.`);
  process.exit(1);
}

const slug = slugify(`${offer.company}-${offer.role}`).slice(0, 50);
const mdPath = join(ROOT, 'output', `cv-${slug}.md`);
writeFileSync(mdPath, tailored, 'utf-8');
console.log(`✅ CV taillé (markdown) : output/cv-${slug}.md`);

// ── Auto-score (ATS) + close-the-gaps pass (truthful keywords only) ──────────
// Integration 1 (score in Telegram) + Integration 2 (close-the-gaps). One ats
// call serves both. Non-fatal: if Gemini quota is hit, tailoring still ships.
const guardrails = profileCtx && profileCtx.includes('## ⛔')
  ? '## ⛔' + profileCtx.split('## ⛔')[1].split('## Hidden')[0] : '';
let atsLine = '';
try {
  const score = await atsScore({ url: offer.url, cv: tailored, company, role });
  const before = score.match_score;
  const adds = (score.truthful_additions || []).filter(Boolean);
  console.log(`🎯 Match ATS (brouillon) : ${before}/100 (${score.verdict}) · ${adds.length} ajout(s) honnête(s)`);
  if (adds.length) {
    const gapPrompt = `Tu es rédacteur CV. Voici un CV taillé et des mots-clés/compétences que le candidat
A DÉJÀ en vérité (issus de son expérience réelle) mais n'a pas formulés avec le vocabulaire de l'offre.
Intègre-les NATURELLEMENT et EN VÉRITÉ dans les sections pertinentes (résumé, skills, puces), sans rien
inventer au-delà, sans gonfler, sans répéter. Reproduis TOUT le reste du CV EN ENTIER. Zéro em-dash, zéro mot banni.
Respecte ces garde-fous : ${guardrails || '[aucun]'}

MOTS-CLÉS À INTÉGRER (en vérité seulement) : ${adds.join(', ')}

CV ACTUEL :
${tailored}

Réponds UNIQUEMENT avec le markdown du CV complet amélioré.`;
    let improved = await geminiGenerate(gapPrompt, { temperature: 0.4, maxOutputTokens: 8192 });
    improved = improved.replace(/^```(?:markdown)?\n?/i, '').replace(/\n?```\s*$/i, '').trim();
    if (improved.length > tailored.length * 0.7) {   // sanity guard vs truncation
      tailored = improved;
      writeFileSync(mdPath, tailored, 'utf-8');
      console.log(`✂️  Close-the-gaps : ${adds.length} mot(s)-clé(s) honnête(s) intégré(s).`);
      atsLine = `Match ATS : ${before}/100 → ${adds.length} mots-clés vrais intégrés`;
    } else {
      atsLine = `Match ATS : ${before}/100 (${score.verdict})`;
    }
  } else {
    atsLine = `Match ATS : ${before}/100 (${score.verdict})`;
  }
} catch (e) {
  console.log(`ℹ️  Auto-score ATS sauté (${e.message})`);   // quota etc. — non-fatal
}

// ── Render PDF via the shared generator (--cv / --out) ───────────────────────
const pdfName = `cv-${slug}.pdf`;
const r = spawnSync('node', [join(ROOT, 'generate-cv-pdf.mjs'), '--cv', `output/cv-${slug}.md`, '--out', pdfName],
  { cwd: ROOT, encoding: 'utf-8' });
const pdfOk = r.status === 0 && existsSync(join(ROOT, 'output', pdfName));
console.log(pdfOk ? `✅ PDF : output/${pdfName}` : `⚠️ PDF non généré (${(r.stderr || '').slice(-200)})`);

// ── Mark the offer tailored + notify ─────────────────────────────────────────
if (approvals.offers[String(offer.num)]) {
  approvals.offers[String(offer.num)].tailored = true;
  approvals.offers[String(offer.num)].cv_pdf = pdfOk ? `output/${pdfName}` : null;
  saveApprovals(approvals);
}

const strong = (parseFloat(offer.score) || 0) >= 4.0;
if (tgConfigured()) {
  if (strong) {
    // Premium pass follows and will send the "Valider CV" buttons. Interim note only.
    await tgSend(
      `📄 <b>CV taillé</b> — ${offer.company} (${offer.role})\n` +
      `${atsLine ? '🎯 ' + atsLine + '\n' : ''}` +
      `↪︎ Relecture premium (Claude) en cours, je te le repropose pour validation…`
    );
  } else {
    // No premium pass at this score → ask for CV validation now (send the PDF).
    const caption =
      `📄 <b>CV prêt — à valider</b> — ${offer.company} (${offer.role})\n` +
      `${atsLine ? '🎯 ' + atsLine + '\n' : ''}` +
      `Relis le PDF, puis valide ou demande une retouche :`;
    const buttons = [[
      { text: '✅ Valider CV', callback_data: `cvok:${offer.num}` },
      { text: '✏️ Retoucher', callback_data: `cvedit:${offer.num}` },
    ]];
    if (pdfOk) {
      try { await tgSendDocument(join(ROOT, 'output', pdfName), { caption, buttons }); }
      catch { await tgSend(caption + `\nFichier : output/${pdfName}`, { buttons }); }
    } else {
      await tgSend(caption + '\n(Markdown prêt, PDF à régénérer.)', { buttons });
    }
  }
}
console.log('✅ Terminé.');

// Chain the premium Claude pass (cv-ats-optimizer + humanizer) for strong matches.
if (strong) {
  const { spawn } = await import('child_process');
  const child = spawn('node', [join(ROOT, 'premium-review.mjs'), '--num', String(offer.num)],
    { cwd: ROOT, detached: true, stdio: 'ignore' });
  child.unref();
  console.log('↪︎ Relecture premium (claude -p) lancée en arrière-plan.');
}
