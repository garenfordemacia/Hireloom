#!/usr/bin/env node
/**
 * telegram-listener.mjs — Processes your ✅ / ❌ taps from Telegram.
 *
 * Long-running daemon (launchd KeepAlive). For each tap:
 *   ✅ Valider → mark offer approved, add to data/apply-queue.md, set tracker
 *               status "Applied?" → actually "Evaluated" stays; queue carries intent.
 *               If score ≥ 4.0 → auto-tailor a CV draft (Gemini) in the background.
 *   ❌ Passer  → mark offer rejected, set tracker status "Discarded".
 *
 * It NEVER submits an application. Approval only queues the offer for the
 * autopilot, which you launch yourself from the dashboard. Quality gate intact.
 *
 * Usage:
 *   node telegram-listener.mjs           # run forever (long-poll)
 *   node telegram-listener.mjs --once    # drain pending updates once, then exit
 */

import { spawn } from 'child_process';
import { join } from 'path';
import { existsSync, readFileSync, writeFileSync, copyFileSync } from 'fs';
import {
  ROOT, loadEnv, loadApprovals, saveApprovals,
  updateTrackerStatus, appendApplyQueue,
} from './auto-lib.mjs';
import { tgConfigured, tgGetUpdates, tgAnswerCallback, tgEditText, tgSend } from './telegram.mjs';

loadEnv();

const ONCE = process.argv.includes('--once');
const TAILOR_MIN = 4.0;            // ✅ at/above this score → auto-tailor a CV
const OFFSET_PATH = join(ROOT, 'data', 'telegram-offset.json');

if (!tgConfigured()) {
  console.error('❌ Telegram non configuré. Lance : node telegram-setup.mjs');
  process.exit(1);
}

function getOffset() {
  try { return JSON.parse(readFileSync(OFFSET_PATH, 'utf-8')).offset || 0; } catch { return 0; }
}
function setOffset(o) {
  writeFileSync(OFFSET_PATH, JSON.stringify({ offset: o }), 'utf-8');
}

async function handleCallback(cb) {
  const data = cb.data || '';
  const m = data.match(/^(ok|no|cvok|cvedit):(\d+)$/);
  if (!m) { await tgAnswerCallback(cb.id, 'Action inconnue'); return; }
  const [, action, num] = m;
  const approvals = loadApprovals();
  const offer = approvals.offers[num];

  if (!offer) {
    await tgAnswerCallback(cb.id, 'Offre introuvable (déjà traitée ?)');
    return;
  }

  const chatId = cb.message.chat.id;
  const msgId  = cb.message.message_id;
  const head   = `🏢 <b>${offer.company}</b> — ${offer.role}\n📊 ${offer.score}/5`;

  // ── Offer rejected ──────────────────────────────────────────────────────────
  if (action === 'no') {
    offer.status = 'rejected';
    saveApprovals(approvals);
    updateTrackerStatus(offer.num, 'Discarded', { note: `Passé via Telegram. ${offer.note || ''}`.trim() });
    await tgAnswerCallback(cb.id, '❌ Passé');
    await tgEditText(chatId, msgId, `${head}\n❌ <i>Passé — marqué Discarded.</i>`);
    return;
  }

  // ── CV validation gate: only NOW does the offer enter the apply queue ────────
  if (action === 'cvok') {
    offer.cv_validated = true;
    offer.status = 'queued';
    // Make this the active CV the dashboard autopilot will upload (output/cv.pdf).
    let activated = false;
    if (offer.cv_pdf && existsSync(join(ROOT, offer.cv_pdf))) {
      try { copyFileSync(join(ROOT, offer.cv_pdf), join(ROOT, 'output', 'cv.pdf')); activated = true; } catch {}
    }
    saveApprovals(approvals);
    appendApplyQueue(offer);
    updateTrackerStatus(offer.num, 'Evaluated', { note: `✅ CV validé, en file d'attente. ${offer.note || ''}`.trim() });
    await tgAnswerCallback(cb.id, '✅ CV validé — en file');
    await tgEditText(chatId, msgId,
      `${head}\n✅ <i>CV validé → file d'attente.</i>${activated ? '\n📎 CV actif pour l’autopilot (output/cv.pdf).' : ''}\n▶️ Ouvre le dashboard et lance l’autopilot quand tu es prêt (il s’arrête avant Submit).`);
    return;
  }

  if (action === 'cvedit') {
    offer.status = 'cv_rework';
    approvals.rework = String(num);   // next text message = instructions for this offer
    saveApprovals(approvals);
    await tgAnswerCallback(cb.id, '✏️ Dis-moi quoi changer');
    await tgEditText(chatId, msgId,
      `${head}\n✏️ <i>Retouche.</i> Réponds-moi ici avec tes instructions (ex : « plus court », « moins IA, plus commercial », « mets le GenAI PoC en avant »). Je régénère et je te renvoie le PDF.`);
    return;
  }

  // ── action === 'ok' : interest approved → prepare CV (NOT queued yet) ────────
  offer.status = 'approved';
  const willTailor = (offer.score ?? 0) >= TAILOR_MIN;
  offer.tailored = willTailor || offer.tailored || false;
  saveApprovals(approvals);
  updateTrackerStatus(offer.num, 'Evaluated', { note: `✅ Retenu, CV en préparation. ${offer.note || ''}`.trim() });

  await tgAnswerCallback(cb.id, '✅ Retenu — je prépare le CV');
  await tgEditText(chatId, msgId,
    `${head}\n✅ <i>Retenu — je prépare ton CV taillé. Tu le valideras avant la file d'attente.</i>`);

  // Fire-and-forget: tailor (+ premium for ≥4.0) runs in background and sends
  // the CV with a "✅ Valider CV" button when ready.
  const child = spawn('node', [join(ROOT, 'auto-tailor.mjs'), '--num', String(offer.num)],
    { cwd: ROOT, detached: true, stdio: 'ignore' });
  child.unref();
}

async function drain() {
  let offset = getOffset();
  const updates = await tgGetUpdates(offset || undefined, ONCE ? 0 : 25);
  for (const u of updates) {
    offset = u.update_id + 1;
    try {
      if (u.callback_query) await handleCallback(u.callback_query);
      else if (u.message && (u.message.text || '').trim()) {
        const text = u.message.text.trim();
        const a = loadApprovals();
        if (/^\/?(status|file|queue)/i.test(text)) {
          const all = Object.values(a.offers);
          const queued = all.filter(o => o.status === 'queued');
          const prep   = all.filter(o => o.status === 'approved' || o.status === 'cv_rework');
          const fmt = (o) => `• ${o.company} — ${o.role} (${o.score}/5)`;
          const parts = [];
          if (queued.length) parts.push(`✅ <b>Prêtes à postuler</b> (${queued.length}) :\n` + queued.map(fmt).join('\n'));
          if (prep.length)   parts.push(`🛠️ <b>CV en préparation</b> (${prep.length}) :\n` + prep.map(fmt).join('\n'));
          await tgSend(parts.length ? parts.join('\n\n') : '📋 Rien en file.');
        } else if (a.rework) {
          // The pending offer is awaiting rework instructions — this message is them.
          const num = a.rework;
          delete a.rework;
          saveApprovals(a);
          const offer = a.offers[num];
          await tgSend(`🔧 Reçu. Je retouche le CV${offer ? ` (${offer.company})` : ''} avec : « ${text.slice(0, 180)} »…\nJe te renvoie le PDF dans 2-3 min.`);
          const child = spawn('node',
            [join(ROOT, 'premium-review.mjs'), '--num', String(num), '--instructions', text],
            { cwd: ROOT, detached: true, stdio: 'ignore' });
          child.unref();
        }
        // else: plain chatter, ignore.
      }
    } catch (e) {
      console.error('handler error:', e.message);
    }
    setOffset(offset);
  }
  return updates.length;
}

if (ONCE) {
  const n = await drain();
  console.log(`✅ ${n} update(s) traité(s).`);
  process.exit(0);
} else {
  console.log('👂 Listener Telegram démarré (Ctrl-C pour arrêter)…');
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try { await drain(); }
    catch (e) {
      console.error('poll error:', e.message);
      await new Promise(r => setTimeout(r, 5000));
    }
  }
}
