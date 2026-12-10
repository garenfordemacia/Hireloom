#!/usr/bin/env node
/**
 * telegram.mjs — Telegram Bot bridge for the autonomous pipeline.
 *
 * The external validation channel: the radar sends a daily digest of newly
 * scored offers to your phone; you tap ✅ / ❌ on each one. No website needed.
 *
 * Zero dependency (native fetch). Reads from .env:
 *   TELEGRAM_BOT_TOKEN   (from @BotFather)
 *   TELEGRAM_CHAT_ID     (captured once by telegram-setup.mjs)
 *
 * This file is a MODULE (exports helpers). Run telegram-setup.mjs to configure,
 * and telegram-listener.mjs to process approvals.
 */

import { loadEnv } from './auto-lib.mjs';
loadEnv();

const TOKEN = () => process.env.TELEGRAM_BOT_TOKEN || '';
const CHAT  = () => process.env.TELEGRAM_CHAT_ID || '';

export function tgConfigured() {
  return Boolean(TOKEN() && CHAT());
}
export function tgHasToken() {
  return Boolean(TOKEN());
}

// Low-level Bot API call
export async function tgApi(method, payload = {}) {
  const token = TOKEN();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN missing');
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`telegram-${method}: ${j.description || r.status}`);
  return j.result;
}

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Plain message (HTML parse mode). buttons = [[{text,callback_data|url}], …]
export async function tgSend(text, { buttons, chatId } = {}) {
  const payload = {
    chat_id: chatId || CHAT(),
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (buttons) payload.reply_markup = { inline_keyboard: buttons };
  return tgApi('sendMessage', payload);
}

// One message per offer, with ✅ / ❌ / 📄 buttons. Returns the sent message.
export async function tgSendOffer(o) {
  const score = (o.score ?? '?');
  const stars = typeof o.score === 'number'
    ? '⭐'.repeat(Math.max(0, Math.round(o.score))) : '';
  const lines = [
    `🏢 <b>${esc(o.company)}</b> — ${esc(o.role)}`,
    `📊 <b>${score}/5</b> ${stars}${o.location ? ` · 📍 ${esc(o.location)}` : ''}`,
    o.note ? `💬 ${esc(o.note)}` : '',
    `🔗 ${esc(o.url)}`,
  ].filter(Boolean);
  const buttons = [[
    { text: '✅ Valider', callback_data: `ok:${o.num}` },
    { text: '❌ Passer',  callback_data: `no:${o.num}` },
  ]];
  return tgSend(lines.join('\n'), { buttons });
}

// Long-poll for updates since `offset`. Returns array of updates.
export async function tgGetUpdates(offset, timeout = 25) {
  const token = TOKEN();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN missing');
  const url = `https://api.telegram.org/bot${token}/getUpdates?timeout=${timeout}` +
    (offset ? `&offset=${offset}` : '') +
    `&allowed_updates=${encodeURIComponent('["message","callback_query"]')}`;
  const r = await fetch(url);
  const j = await r.json();
  if (!j.ok) throw new Error(`telegram-getUpdates: ${j.description || r.status}`);
  return j.result;
}

export async function tgAnswerCallback(id, text = '') {
  return tgApi('answerCallbackQuery', { callback_query_id: id, text });
}

// Send a file (the rendered CV PDF) into the chat, with optional caption + buttons.
export async function tgSendDocument(filePath, { caption = '', buttons, chatId } = {}) {
  const token = TOKEN();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN missing');
  const { readFile } = await import('fs/promises');
  const { basename } = await import('path');
  const buf = await readFile(filePath);
  const fd = new FormData();
  fd.append('chat_id', String(chatId || CHAT()));
  if (caption) { fd.append('caption', caption); fd.append('parse_mode', 'HTML'); }
  if (buttons) fd.append('reply_markup', JSON.stringify({ inline_keyboard: buttons }));
  fd.append('document', new Blob([buf], { type: 'application/pdf' }), basename(filePath));
  const r = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: fd });
  const j = await r.json();
  if (!j.ok) throw new Error(`telegram-sendDocument: ${j.description || r.status}`);
  return j.result;
}

// Replace a sent message's text (used to mark an offer ✅/❌ after the tap).
export async function tgEditText(chatId, messageId, text) {
  return tgApi('editMessageText', {
    chat_id: chatId, message_id: messageId, text,
    parse_mode: 'HTML', disable_web_page_preview: true,
  });
}

// CLI: `node telegram.mjs test` sends a test message.
if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2];
  if (cmd === 'test') {
    if (!tgConfigured()) {
      console.error('❌ Telegram non configuré. Lance d’abord : node telegram-setup.mjs');
      process.exit(1);
    }
    await tgSend('✅ <b>Hireloom</b> — test de connexion réussi. Le canal de validation est prêt.');
    console.log('✅ Message de test envoyé.');
  } else {
    console.log('Usage: node telegram.mjs test');
  }
}
