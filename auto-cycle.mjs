#!/usr/bin/env node
/**
 * auto-cycle.mjs — The daily "radar". Cron/launchd entrypoint.
 *
 *   1. scan.mjs           → append new offers to data/pipeline.md   (free, no LLM)
 *   2. auto-evaluate.mjs  → score new offers with Gemini            (free tier)
 *   3. record each in data/approvals.json as status=pending
 *   4. push a Telegram digest with ✅/❌ buttons                    (your phone)
 *
 * Nothing is applied to. Nothing is submitted. This only finds + scores + asks.
 *
 * Usage:
 *   node auto-cycle.mjs                # full cycle
 *   node auto-cycle.mjs --no-scan      # skip the portal scan, just evaluate
 *   node auto-cycle.mjs --max 10       # cap evaluations this run (default 12)
 *   node auto-cycle.mjs --notify-min 0 # send all (default: notify every scored offer)
 */

import { spawnSync } from 'child_process';
import { join } from 'path';
import { ROOT, loadEnv, today, loadApprovals, saveApprovals } from './auto-lib.mjs';
import { tgConfigured, tgSend, tgSendOffer } from './telegram.mjs';

loadEnv();

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt  = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const MAX        = opt('--max', '12');
const NOTIFY_MIN = parseFloat(opt('--notify-min', '3.0')); // digest offers >= this score (all still tracked)
const NO_SCAN    = flag('--no-scan');

const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
console.log(`\n════════ auto-cycle ${stamp()} ════════`);

// ── 1. Scan ──────────────────────────────────────────────────────────────────
if (!NO_SCAN) {
  console.log('🛰️  Scan des portails…');
  const s = spawnSync('node', [join(ROOT, 'scan.mjs')], { cwd: ROOT, encoding: 'utf-8' });
  const tail = (s.stdout || '').trim().split('\n').slice(-4).join('\n');
  if (tail) console.log(tail);
  if (s.status !== 0 && s.stderr) console.error('scan stderr:', s.stderr.slice(-400));
}

// ── 2. Evaluate (Gemini) ─────────────────────────────────────────────────────
console.log('🤖 Évaluation des nouvelles offres (Gemini)…');
const e = spawnSync('node', [join(ROOT, 'auto-evaluate.mjs'), '--json', '--max', String(MAX)],
  { cwd: ROOT, encoding: 'utf-8' });

let summary;
try {
  const jsonLine = (e.stdout || '').trim().split('\n').filter(Boolean).pop();
  summary = JSON.parse(jsonLine);
} catch {
  console.error('❌ auto-evaluate n’a pas renvoyé de JSON exploitable.');
  console.error((e.stdout || '').slice(-500), (e.stderr || '').slice(-500));
  process.exit(1);
}

if (!summary.ok) {
  console.error(`❌ Évaluation interrompue : ${summary.reason}`);
  if (summary.reason === 'no-gemini-key' && tgConfigured()) {
    await tgSend('⚠️ <b>Hireloom</b> : scan effectué mais GEMINI_API_KEY manquante — impossible de noter les offres. Ajoute la clé au .env.');
  }
  process.exit(1);
}

const newOffers = summary.evaluated || [];
console.log(`📊 ${newOffers.length} offre(s) notée(s) · ${summary.fresh} non évaluées restantes dans le pipeline.`);

// ── 3. Record in approvals store ─────────────────────────────────────────────
const approvals = loadApprovals();
for (const o of newOffers) {
  approvals.offers[String(o.num)] = {
    num: o.num, company: o.company, role: o.role, url: o.url,
    score: o.score, file: o.file, note: o.note || '',
    status: 'pending', ts: today(),
  };
}
saveApprovals(approvals);

// ── 4. Telegram digest ───────────────────────────────────────────────────────
const toNotify = newOffers
  .filter(o => (o.score ?? 0) >= NOTIFY_MIN)
  .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

if (!tgConfigured()) {
  console.log('\nℹ️  Telegram non configuré — digest non envoyé. (node telegram-setup.mjs)');
  for (const o of toNotify) console.log(`   • ${o.company} — ${o.role} : ${o.score}/5`);
} else if (!toNotify.length) {
  await tgSend(`🛰️ <b>Hireloom</b> — cycle du ${today()} : aucune nouvelle offre à valider aujourd’hui.`);
  console.log('✅ Digest envoyé (rien de neuf).');
} else {
  const top = toNotify.filter(o => (o.score ?? 0) >= 4.0).length;
  await tgSend(
    `🛰️ <b>Hireloom — digest du ${today()}</b>\n` +
    `${toNotify.length} nouvelle(s) offre(s) notée(s)${top ? `, dont <b>${top} ≥ 4.0</b>` : ''}.\n` +
    `Valide celles qui t’intéressent avec ✅ — je taillerai le CV des ✅ ≥ 4.0.`
  );
  for (const o of toNotify) {
    try { await tgSendOffer(o); }
    catch (err) { console.error(`   ⚠️ envoi ${o.company}: ${err.message}`); }
  }
  console.log(`✅ Digest envoyé : ${toNotify.length} offre(s) sur Telegram.`);
}

console.log(`════════ fin auto-cycle ${stamp()} ════════\n`);
