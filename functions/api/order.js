/**
 * Cloudflare Pages Function — POST /api/order
 * Receives validated customer order payload + optional 1080×1350 bouquet PNG photo.
 * Reconstructs Telegram message STRICTLY server-side to prevent client caption spoofing.
 *
 * Required Cloudflare Pages Environment Variables:
 *   TELEGRAM_BOT_TOKEN      — Token from @BotFather
 *   TELEGRAM_ADMIN_CHAT_ID  — Owner's Telegram chat ID or group ID
 */

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_BYTES = 6 * 1024 * 1024;
const MAX_PAYLOAD_CHARS = 32_000;
const PAYMENT_LABELS = {
  naqd: 'Naqd pul (yetkazganda)',
  click: 'Click orqali',
  payme: 'Payme orqali',
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function safeSliceHtml(escaped, maxLen) {
  if (escaped.length <= maxLen) return escaped;
  return escaped.slice(0, maxLen).replace(/&[^;\s]*$/, '') + '…';
}

function cleanStr(val, maxLen = 200) {
  return String(val || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function isPngSignature(bytes) {
  if (!bytes || bytes.length < 24) return false;
  return (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  );
}

function formatSom(num) {
  const safe = Math.max(0, Math.round(Number(num) || 0));
  return `${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} soʻm`;
}

function buildServerOrderMessage(orderId, payload) {
  const lines = [`🌸 <b>Gulzor Atelier — Buyurtma #${escapeHtml(orderId)}</b>`, '━━━━━━━━━━━━━━━━━━━━'];
  const items = payload.items.slice(0, 25);
  let totalStems = 0;
  let estFlowerTotal = 0;

  lines.push('<b>💐 Tarkib:</b>');
  for (const it of items) {
    const name = escapeHtml(cleanStr(it?.name, 60));
    const qty = Math.min(201, Math.max(1, Math.floor(Number(it?.qty) || 0)));
    const unit = Math.min(5_000_000, Math.max(0, Math.round(Number(it?.unitPrice) || 0)));
    if (!name || qty <= 0) continue;
    totalStems += qty;
    estFlowerTotal += qty * unit;
    lines.push(`• ${name} × ${qty} — ${formatSom(qty * unit)}`);
  }

  lines.push('');
  const modeLabel = payload.presentationMode === 'vase' ? '🏺 3D Guldon' : '🎀 Oʻram qogʻozi';
  lines.push(`${modeLabel}: ${escapeHtml(cleanStr(payload.container, 60))}`);
  if (payload.presentationMode !== 'vase' && payload.ribbon) {
    lines.push(`🎗 Lenta: ${escapeHtml(cleanStr(payload.ribbon, 60))}`);
  }
  const cardNote = cleanStr(payload.cardNote, 240);
  if (cardNote) lines.push(`💌 Otkritka: "${escapeHtml(cardNote)}"`);

  const payKey = Object.hasOwn(PAYMENT_LABELS, payload.paymentMethod) ? payload.paymentMethod : 'naqd';
  const delMethod = payload.deliveryMethod === 'pickup' ? 'Olib ketish' : 'Yetkazib berish';
  const clientTotal = Math.min(500_000_000, Math.max(0, Math.round(Number(payload.total) || estFlowerTotal)));

  lines.push('────────────────────');
  lines.push(`Dona: <b>${totalStems}</b> · ${delMethod}`);
  lines.push(`Toʻlov: ${escapeHtml(PAYMENT_LABELS[payKey])}`);
  lines.push(`Jami (mijoz hisobi): <b>${formatSom(clientTotal)}</b>`);

  const c = payload.customer || {};
  lines.push('────────────────────');
  lines.push(`👤 Mijoz: ${escapeHtml(cleanStr(c.name, 80))}`);
  lines.push(`📞 Tel: ${escapeHtml(cleanStr(c.phone, 24))}`);
  if (payload.deliveryMethod !== 'pickup' && c.address) {
    lines.push(`📍 Manzil: ${escapeHtml(cleanStr(c.address, 220))}`);
  }
  if (c.deliveryDate) {
    lines.push(`📅 Sana: ${escapeHtml(cleanStr(c.deliveryDate, 16))} ${escapeHtml(cleanStr(c.timeSlot, 32))}`);
  }
  return lines.join('\n');
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const botToken = env.TELEGRAM_BOT_TOKEN;
  const adminChatId = env.TELEGRAM_ADMIN_CHAT_ID;

  if (!botToken || !adminChatId) {
    return jsonResponse({ ok: false, error: 'telegram_env_missing' }, 503);
  }

  // Same-origin check when Origin header is present
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) {
        return jsonResponse({ ok: false, error: 'forbidden_origin' }, 403);
      }
    } catch {
      return jsonResponse({ ok: false, error: 'invalid_origin' }, 403);
    }
  }

  // Content-Length guard prior to buffering multipart form data
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > MAX_REQUEST_BYTES) {
    return jsonResponse({ ok: false, error: 'request_too_large' }, 413);
  }

  const ct = (request.headers.get('content-type') || '').toLowerCase();
  if (!ct.startsWith('multipart/form-data')) {
    return jsonResponse({ ok: false, error: 'unsupported_content_type' }, 415);
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_form_data' }, 400);
  }

  const orderId = cleanStr(formData.get('orderId'), 24).replace(/[^A-Za-z0-9_-]/g, '');
  const rawPayload = formData.get('payload');
  const photoFile = formData.get('photo');

  if (!orderId || typeof rawPayload !== 'string' || rawPayload.length > MAX_PAYLOAD_CHARS) {
    return jsonResponse({ ok: false, error: 'missing_or_invalid_fields' }, 400);
  }

  let payload;
  try {
    payload = JSON.parse(rawPayload);
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_payload_json' }, 400);
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonResponse({ ok: false, error: 'invalid_payload_shape' }, 400);
  }
  if (!Array.isArray(payload.items) || payload.items.length === 0 || payload.items.length > 30) {
    return jsonResponse({ ok: false, error: 'invalid_items' }, 400);
  }
  const name = cleanStr(payload?.customer?.name, 80);
  if (name.length < 2) {
    return jsonResponse({ ok: false, error: 'invalid_name' }, 400);
  }
  const phoneDigits = String(payload?.customer?.phone || '').replace(/\D/g, '');
  if (!/^998\d{9}$/.test(phoneDigits)) {
    return jsonResponse({ ok: false, error: 'invalid_phone' }, 400);
  }
  if (payload.deliveryMethod !== 'pickup' && cleanStr(payload?.customer?.address, 220).length < 4) {
    return jsonResponse({ ok: false, error: 'invalid_address' }, 400);
  }

  const serverMessage = buildServerOrderMessage(orderId, payload);
  const captionSafe = safeSliceHtml(serverMessage, 1000);
  const replyMarkup = {
    inline_keyboard: [
      [
        { text: '✅ Qabul qilish', callback_data: `st:${orderId}:preparing` },
        { text: '🚗 Yoʻlda', callback_data: `st:${orderId}:delivery` },
      ],
      [
        { text: '🎉 Bajarildi', callback_data: `st:${orderId}:done` },
        { text: '❌ Bekor', callback_data: `st:${orderId}:cancelled` },
      ],
    ],
  };

  try {
    let tgRes;
    if (photoFile && typeof photoFile === 'object' && 'arrayBuffer' in photoFile && photoFile.size > 0) {
      if (photoFile.size > MAX_PHOTO_BYTES) {
        return jsonResponse({ ok: false, error: 'photo_too_large' }, 413);
      }
      const bytes = new Uint8Array(await photoFile.arrayBuffer());
      if (!isPngSignature(bytes)) {
        return jsonResponse({ ok: false, error: 'invalid_png_file' }, 400);
      }

      const tgForm = new FormData();
      tgForm.append('chat_id', adminChatId);
      tgForm.append('photo', new Blob([bytes], { type: 'image/png' }), `gulzor-${orderId}.png`);
      tgForm.append('caption', captionSafe);
      tgForm.append('parse_mode', 'HTML');
      tgForm.append('reply_markup', JSON.stringify(replyMarkup));

      tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
        method: 'POST',
        body: tgForm,
        signal: AbortSignal.timeout(10_000),
      });
    } else {
      tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: adminChatId,
          text: safeSliceHtml(serverMessage, 4000),
          parse_mode: 'HTML',
          reply_markup: replyMarkup,
        }),
        signal: AbortSignal.timeout(10_000),
      });
    }

    const tgJson = await tgRes.json().catch(() => ({ ok: false }));
    if (!tgJson.ok) {
      return jsonResponse({ ok: false, error: 'telegram_api_error' }, 502);
    }

    if (serverMessage.length > 980 && tgJson.result?.message_id) {
      await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: adminChatId,
          reply_to_message_id: tgJson.result.message_id,
          text: safeSliceHtml(serverMessage, 4000),
          parse_mode: 'HTML',
        }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => {});
    }

    return jsonResponse({ ok: true, orderId });
  } catch {
    return jsonResponse({ ok: false, error: 'network_error' }, 502);
  }
}
