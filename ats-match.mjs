#!/usr/bin/env node
/**
 * ats-match.mjs — Score a CV the way an ATS keyword filter + an AI resume
 * screener would. Tells you the match %, which JD requirements/keywords are
 * MET / PARTIAL / MISSING, and which gaps you can close TRUTHFULLY.
 *
 * It plays the recruiter's screening agent: same lens, so optimising to it
 * is optimising to pass the real filter. It never invents — "truthful_additions"
 * are only JD terms you already have the experience for but didn't word that way.
 *
 * Usage:
 *   node ats-match.mjs --num 16                 # uses the tailored CV for offer #16 if present
 *   node ats-match.mjs --url <offer> --cv cv.md # explicit CV vs a JD url
 *   node ats-match.mjs --num 16 --cv cv.md      # test the BASE cv against the offer
 *   node ats-match.mjs --num 16 --json          # machine-readable
 */

import { join } from 'path';
import { existsSync, readdirSync } from 'fs';
import { ROOT, loadEnv, readSafe, slugify, atsScore } from './auto-lib.mjs';

loadEnv();
const argv = process.argv.slice(2);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const JSON_ONLY = argv.includes('--json');
const NUM = opt('--num');
let url = opt('--url');
let cvPath = opt('--cv');

// Resolve offer (company/role/url) + default tailored CV from the report
let company = '', role = '';
if (NUM) {
  const dir = join(ROOT, 'reports');
  const pad = String(NUM).padStart(3, '0');
  const rf = existsSync(dir) && readdirSync(dir).find(f => f.startsWith(pad + '-') && f.endsWith('.md'));
  if (rf) {
    const t = readSafe(join(dir, rf));
    const g = (k) => (t.match(new RegExp(`^${k}:\\s*["']?(.+?)["']?\\s*$`, 'm')) || [])[1] || '';
    company = g('company'); role = g('role'); url = url || g('url');
    if (!cvPath) {
      const guess = `output/cv-${slugify(`${company}-${role}`).slice(0, 50)}.md`;
      if (existsSync(join(ROOT, guess))) cvPath = guess;
    }
  }
}
cvPath = cvPath || 'cv.md';

if (!url) { console.error('❌ Donne --num <n> ou --url <offer>.'); process.exit(1); }

const cv = readSafe(join(ROOT, cvPath), '');
if (!cv) { console.error(`❌ CV introuvable : ${cvPath}`); process.exit(1); }

if (!JSON_ONLY) console.log(`🎯 Match ATS : ${company || url} ${role ? '— ' + role : ''}\n   CV testé : ${cvPath}\n`);

let data;
try {
  data = await atsScore({ url, cv, company, role });
} catch (e) {
  console.error(`❌ Analyse échouée : ${e.message}`);
  process.exit(1);
}

if (JSON_ONLY) { console.log(JSON.stringify(data)); process.exit(0); }

// ── Readable report ──────────────────────────────────────────────────────────
const bar = (n) => '█'.repeat(Math.round(n / 5)) + '░'.repeat(20 - Math.round(n / 5));
const icon = (s) => ({ met: '✅', partial: '🟡', missing: '❌' }[s] || '•');
console.log(`📊 MATCH SCORE : ${data.match_score}/100  [${bar(data.match_score)}]  → ${data.verdict?.toUpperCase()}\n`);

console.log('— Exigences (must-have) —');
for (const m of data.must_haves || []) console.log(`  ${icon(m.status)} ${m.req}${m.evidence ? `  · ${m.evidence}` : ''}`);

console.log(`\n— Mots-clés présents (${(data.keywords_present || []).length}) —`);
console.log('  ' + (data.keywords_present || []).join(', '));

console.log(`\n— Mots-clés MANQUANTS qu'un filtre cherche (${(data.keywords_missing || []).length}) —`);
console.log('  ' + ((data.keywords_missing || []).join(', ') || '—'));

console.log(`\n✍️  À AJOUTER en vérité (tu as l'expérience, manque juste le mot de l'offre) :`);
for (const a of data.truthful_additions || []) console.log(`  + ${a}`);

console.log(`\n⚠️  Vrais gaps (ne pas falsifier) :`);
for (const g of data.honest_gaps || []) console.log(`  - ${g}`);
console.log('');
