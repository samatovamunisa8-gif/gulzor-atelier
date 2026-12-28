/**
 * Cloudflare Pages Function — POST /api/telegram-webhook
 * Handles bot commands and inline status buttons.
 *
 * Security:
 *  - Fail-closed if TELEGRAM_WEBHOOK_SECRET or TELEGRAM_ADMIN_CHAT_ID is unset.
 *  - Constant-time SHA-256 comparison on X-Telegram-Bot-Api-Secret-Token.
 */

const STATUS_TEXT = {
  preparing: 'TAYYORLANMOQDA',
  delivery: 'KURYER YOʻLDA',
  done: 'BAJARILDI',
  cancelled: 'BEKOR QILINDI',
};

const MAX_WEBHOOK_BYTES = 128 * 1024;
const SAFE_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function resp(text = 'ok', status = 200) {
  return new Response(text, { status, headers: SAFE_HEADERS });
}

async function timingSafeEquals(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b))),
  ]);
  const ba = new Uint8Array(ha);
  const bb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const botToken = env.TELEGRAM_BOT_TOKEN;
  const expectedSecret = env.TELEGRAM_WEBHOOK_SECRET;
  const adminChatId = String(env.TELEGRAM_ADMIN_CHAT_ID || '').trim();

  // Fail closed when required secrets are missing
  if (!botToken || !expectedSecret || !adminChatId) {
    return resp('webhook_misconfigured', 503);
  }

  const provided = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!provided || !(await timingSafeEquals(provided, expectedSecret))) {
    return resp('forbidden', 403);
  }

  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_WEBHOOK_BYTES) return resp('payload_too_large', 413);

  let update;
  try {
    update = await request.json();
  } catch {
    return resp('ok', 200);
  }
  if (!update || typeof update !== 'object' || Array.isArray(update)) {
    return resp('ok', 200);
  }

  if (update.message?.text && update.message?.chat?.id !== undefined) {
    const chatId = String(update.message.chat.id);
    const text = String(update.message.text).trim();

    if (text.startsWith('/start') || text.startsWith('/help')) {
      const reply = [
        'Gulzor Atelier (Buxoro) buyurtma boti tayyor!',
        '',
        'Har bir buyurtma bu yerga 1080×1350 maket rasmi, tarkibi va tasdiqlash tugmalari bilan keladi.',
        '',
        `Sizning Chat ID: ${chatId}`,
      ].join('\n');

      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: reply }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => {});
    }
    return resp('ok', 200);
  }

  const cb = update.callback_query;
  if (cb?.data && cb.message?.chat?.id !== undefined) {
    const chatId = String(cb.message.chat.id);
    // Strict admin chat authorization (fail-closed already verified above)
    if (chatId !== adminChatId) return resp('ok', 200);

    const match = /^st:([A-Za-z0-9_-]{1,24}):(preparing|delivery|done|cancelled)$/.exec(cb.data);
    if (!match) return resp('ok', 200);

    const [, orderId, statusKey] = match;
    const statusLabel = STATUS_TEXT[statusKey];

    await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query_id: cb.id, text: `#${orderId} holati: ${statusLabel}` }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {});

    const isPhoto = Boolean(cb.message.photo);
    const limit = isPhoto ? 940 : 4000;
    const baseText = String(cb.message.caption || cb.message.text || '')
      .replace(/\n\nHOLAT: (TAYYORLANMOQDA|KURYER YOʻLDA|BAJARILDI|BEKOR QILINDI)$/, '')
      .slice(0, limit);
    const updatedText = `${baseText}\n\nHOLAT: ${statusLabel}`;

    const method = isPhoto ? 'editMessageCaption' : 'editMessageText';
    const body = isPhoto
      ? { chat_id: chatId, message_id: cb.message.message_id, caption: updatedText, reply_markup: cb.message.reply_markup }
      : { chat_id: chatId, message_id: cb.message.message_id, text: updatedText, reply_markup: cb.message.reply_markup };

    await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {});
  }

  return resp('ok', 200);
}
