#!/usr/bin/env node
/**
 * telegram-setup.mjs — One-time Telegram wiring.
 *
 * Prereq: create a bot with @BotFather, copy the token, and add it to .env as
 *   TELEGRAM_BOT_TOKEN=123456:ABC-...
 * Then send ANY message to your new bot (e.g. "hi") from your phone.
 * Finally run:  node telegram-setup.mjs
 *
 * It reads the bot's pending updates, captures YOUR chat id from the message
 * you just sent, writes TELEGRAM_CHAT_ID to .env, and sends a confirmation.
 */

import { loadEnv, upsertEnv } from './auto-lib.mjs';
import { tgGetUpdates, tgSend } from './telegram.mjs';

loadEnv();

if (!process.env.TELEGRAM_BOT_TOKEN) {
  console.error(`
❌ TELEGRAM_BOT_TOKEN manquant dans .env

   1. Sur Telegram, ouvre @BotFather → /newbot → choisis un nom + un username.
   2. Copie le token (ressemble à 123456789:AAH...).
   3. Ajoute-le au .env :   TELEGRAM_BOT_TOKEN=123456789:AAH...
   4. Envoie un message ("salut") à TON bot depuis ton téléphone.
   5. Relance :  node telegram-setup.mjs
`);
  process.exit(1);
}

console.log('🔎 Lecture des messages reçus par le bot…');
let updates;
try {
  updates = await tgGetUpdates(undefined, 0);
} catch (e) {
  console.error(`❌ ${e.message}\n   Vérifie que le TELEGRAM_BOT_TOKEN est correct.`);
  process.exit(1);
}

// Find the most recent private chat that messaged the bot.
const msgs = updates
  .map(u => u.message || u.edited_message)
  .filter(m => m && m.chat && m.chat.type === 'private');

if (!msgs.length) {
  console.error(`
❌ Aucun message trouvé.

   Envoie d'abord un message ("salut") à ton bot depuis ton téléphone,
   puis relance :  node telegram-setup.mjs

   (Si tu as déjà écrit il y a longtemps, les updates ont pu expirer —
    renvoie simplement un nouveau message et relance.)
`);
  process.exit(1);
}

const chat = msgs[msgs.length - 1].chat;
const chatId = String(chat.id);
const who = chat.username ? `@${chat.username}` : (chat.first_name || 'toi');

upsertEnv('TELEGRAM_CHAT_ID', chatId);
console.log(`✅ Chat id capturé : ${chatId} (${who}) → écrit dans .env`);

try {
  await tgSend(`✅ <b>Hireloom</b> est connecté à ce canal, ${who}.\n\nTu recevras ici le digest quotidien des offres notées. Tu valideras avec ✅ / ❌.`);
  console.log('✅ Message de confirmation envoyé sur Telegram.');
} catch (e) {
  console.error(`⚠️  Chat id écrit, mais l'envoi de confirmation a échoué : ${e.message}`);
}
