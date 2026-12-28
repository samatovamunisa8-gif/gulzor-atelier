/**
 * Order message formatter (Telegram/phone), PNG blob renderer (for Telegram sendPhoto),
 * and Telegram Bot submission client (uses Cloudflare Pages Function `/api/order` first,
 * never leaks secrets to client code).
 */

import { formatUZS } from './calculator.js';

const PAYMENT_LABELS = {
  naqd: 'Naqd pul (yetkazganda)',
  click: 'Click orqali',
  payme: 'Payme orqali',
};

export function formatOrderMessage(draft, totals, orderId = null, shopSettings = null) {
  const shopName = shopSettings?.shopName || 'Gulzor Atelier';
  const lines = [];
  lines.push(orderId ? `🌸 ${shopName} — Buyurtma #${orderId}` : `🌸 ${shopName} — Yangi buyurtma`);
  lines.push('━━━━━━━━━━━━━━━━━━━━');

  if (totals.flowerLines.length === 0) {
    lines.push('• Gullar hali tanlanmagan');
  } else {
    lines.push(`💐 Guldasta tarkibi (${totals.totalStems} dona):`);
    for (const f of totals.flowerLines) {
      lines.push(`  • ${f.name} × ${f.qty} — ${formatUZS(f.lineTotal)}`);
    }
  }

  lines.push('');
  if (totals.presentationMode === 'vase') {
    lines.push(`🏺 Guldon (3D vaza): ${totals.vase.name} (${formatUZS(totals.vasePrice)})`);
  } else {
    lines.push(`🎀 Oʻram qogʻozi: ${totals.paper.name} (${totals.paperPrice === 0 ? 'Bepul' : formatUZS(totals.paperPrice)})`);
    lines.push(`🎗 Lenta: ${totals.ribbonColor.name} · ${totals.ribbonStyle.name} (${totals.ribbonPrice === 0 ? 'Bepul' : formatUZS(totals.ribbonPrice)})`);
  }

  if (totals.extrasBreakdown.length > 0) {
    lines.push('');
    lines.push('🎁 Qoʻshimchalar:');
    for (const ex of totals.extrasBreakdown) {
      const label = ex.isAutoGift ? 'Bepul (50+ sovgʻa)' : formatUZS(ex.effectivePrice);
      lines.push(`  • ${ex.name} — ${label}`);
    }
  }

  const cardNote = String(draft?.cardNote || '').trim();
  if (cardNote && totals.extrasBreakdown.some((e) => e.id === 'greeting_card')) {
    lines.push('');
    lines.push(`💌 Otkritka matni: "${cardNote}"`);
  }

  lines.push('');
  lines.push('────────────────────');
  lines.push(`Gullar qiymati: ${formatUZS(totals.flowerSubtotal)}`);
  if (totals.discountAmount > 0 && totals.discountTier) {
    lines.push(`Chegirma (${totals.discountTier.badge}): −${formatUZS(totals.discountAmount)}`);
  }

  const deliveryLabel = totals.deliveryMethod === 'pickup'
    ? 'Olib ketish (Bepul)'
    : totals.deliveryFee === 0
      ? `Yetkazish · ${totals.district.label} (Bepul)`
      : `Yetkazish · ${totals.district.label} (${formatUZS(totals.deliveryFee)})`;

  lines.push(`🚚 ${deliveryLabel}`);
  lines.push(`💳 Toʻlov: ${PAYMENT_LABELS[draft?.paymentMethod] || PAYMENT_LABELS.naqd}`);
  lines.push(`💰 JAMI: ${formatUZS(totals.total)}`);

  if (totals.totalSavings > 0) {
    lines.push(`✨ Tejaldi: ${formatUZS(totals.totalSavings)}`);
  }

  const c = draft?.customer || {};
  const meta = [];
  if (String(c.name || '').trim()) meta.push(`👤 Mijoz: ${String(c.name).trim()}`);
  if (String(c.phone || '').trim()) meta.push(`📞 Tel: ${String(c.phone).trim()}`);
  if (totals.deliveryMethod === 'delivery' && String(c.address || '').trim()) {
    meta.push(`📍 Manzil: ${String(c.address).trim()}`);
  }
  if (String(c.deliveryDate || '').trim()) {
    meta.push(`📅 Sana: ${String(c.deliveryDate).trim()}${c.timeSlot ? ` (${c.timeSlot})` : ''}`);
  }

  if (meta.length > 0) {
    lines.push('────────────────────');
    lines.push(...meta);
  }

  lines.push('');
  lines.push(`${shopName} · ${shopSettings?.city || 'Buxoro'} 🌿`);
  return lines.join('\n');
}

/**
 * Renders the live SVG bouquet onto an offscreen 1080×1350 editorial PNG Blob.
 */
export function renderBouquetPngBlob(svgMarkup, totals, orderId = null, shopSettings = null) {
  return new Promise((resolve, reject) => {
    try {
      const W = 1080;
      const H = 1350;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas mavjud emas'));
        return;
      }

      const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();

      img.onload = () => {
        try {
          const grad = ctx.createLinearGradient(0, 0, 0, H);
          grad.addColorStop(0, '#FCF9F4');
          grad.addColorStop(1, '#F0E7DA');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, W, H);

          ctx.strokeStyle = 'rgba(180, 146, 90, 0.36)';
          ctx.lineWidth = 2;
          ctx.strokeRect(42, 42, W - 84, H - 84);

          const shopName = (shopSettings?.shopName || 'GULZOR ATELIER').toUpperCase();
          ctx.fillStyle = '#2A231E';
          ctx.textAlign = 'center';
          ctx.font = '500 44px Georgia, serif';
          ctx.fillText(shopName, W / 2, 126);

          ctx.fillStyle = '#756B60';
          ctx.font = '400 22px -apple-system, BlinkMacSystemFont, sans-serif';
          const subtitle = orderId
            ? `Buyurtma maketi · #${orderId} · ${shopSettings?.city || 'Buxoro'}`
            : `Shaxsiy guldasta maketi · ${shopSettings?.city || 'Buxoro'}`;
          ctx.fillText(subtitle, W / 2, 166);

          const bw = 820;
          const bh = Math.round((480 / 420) * bw);
          ctx.drawImage(img, (W - bw) / 2, 186, bw, bh);

          ctx.strokeStyle = '#DDD3C4';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(140, 1146);
          ctx.lineTo(W - 140, 1146);
          ctx.stroke();

          ctx.fillStyle = '#2E473B';
          ctx.font = '600 32px -apple-system, BlinkMacSystemFont, sans-serif';
          ctx.fillText(`${totals.totalStems} dona gul  ·  ${formatUZS(totals.total)}`, W / 2, 1204);

          const mix = totals.flowerLines.slice(0, 4).map((l) => `${l.name} ×${l.qty}`).join(' · ');
          const extraSuffix = totals.flowerLines.length > 4 ? ` +${totals.flowerLines.length - 4}` : '';
          ctx.fillStyle = '#5C5147';
          ctx.font = '400 21px -apple-system, BlinkMacSystemFont, sans-serif';
          ctx.fillText((mix + extraSuffix).slice(0, 74), W / 2, 1244);

          ctx.fillStyle = '#826535';
          ctx.font = '400 20px -apple-system, BlinkMacSystemFont, sans-serif';
          const containerText = totals.presentationMode === 'vase'
            ? `Guldon: ${totals.vase.name}`
            : `Oʻram: ${totals.paper.name}  ·  Lenta: ${totals.ribbonColor.name}`;
          ctx.fillText(containerText, W / 2, 1280);

          URL.revokeObjectURL(url);
          canvas.toBlob((blob) => {
            if (!blob) reject(new Error('PNG yaratib boʻlmadi'));
            else resolve(blob);
          }, 'image/png');
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };

      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Rasmni yuklashda xatolik'));
      };
      img.src = url;
    } catch (err) {
      reject(err);
    }
  });
}

export async function downloadBouquetPng(svgMarkup, totals, orderId = null, shopSettings = null) {
  const blob = await renderBouquetPngBlob(svgMarkup, totals, orderId, shopSettings);
  const dlUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = dlUrl;
  a.download = `gulzor-${totals.totalStems}-dona${orderId ? `-${orderId}` : ''}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
  return blob;
}

/**
 * Sends order + bouquet PNG photo to Cloudflare Pages Function `/api/order`.
 * Falls back gracefully when running offline / in static preview without backend.
 */
export async function submitOrderToBackend({ orderId, summaryText, draft, totals, pngBlob, tgConfig }) {
  const endpoint = tgConfig?.apiEndpoint || '/api/order';
  // In local file/data preview or if user explicitly skipped backend
  if (typeof window === 'undefined' || window.location.protocol === 'file:' || window.location.protocol === 'about:') {
    return { sent: false, reason: 'preview_mode' };
  }

  try {
    const fd = new FormData();
    fd.append('orderId', orderId);
    fd.append('caption', summaryText.slice(0, 1020));
    fd.append('fullText', summaryText.slice(0, 3500));
    fd.append('payload', JSON.stringify({
      id: orderId,
      totalStems: totals.totalStems,
      total: totals.total,
      presentationMode: totals.presentationMode,
      container: totals.presentationMode === 'vase' ? totals.vase.name : totals.paper.name,
      ribbon: totals.presentationMode === 'vase' ? null : `${totals.ribbonColor.name} · ${totals.ribbonStyle.name}`,
      items: totals.flowerLines.map((l) => ({ name: l.name, qty: l.qty, unitPrice: l.unitPrice, lineTotal: l.lineTotal })),
      customer: draft.customer,
      deliveryMethod: draft.deliveryMethod,
      paymentMethod: draft.paymentMethod,
      cardNote: draft.cardNote,
    }));
    if (pngBlob) {
      fd.append('photo', pngBlob, `gulzor-${orderId}.png`);
    }

    const res = await fetch(endpoint, { method: 'POST', body: fd });
    if (!res.ok) {
      return { sent: false, reason: `http_${res.status}` };
    }
    const data = await res.json().catch(() => ({}));
    return { sent: Boolean(data.ok), reason: data.ok ? 'ok' : (data.error || 'backend_error') };
  } catch {
    return { sent: false, reason: 'offline_or_no_backend' };
  }
}

/**
 * Optional admin-only direct test send using a session-scoped Bot Token (never committed).
 */
export async function sendDirectTelegramTest({ token, chatId, text, pngBlob }) {
  const cleanTok = String(token || '').trim();
  const cleanChat = String(chatId || '').trim();
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(cleanTok)) {
    throw new Error('Bot token formati notoʻgʻri');
  }
  if (!/^-?\d{4,20}$/.test(cleanChat)) {
    throw new Error('Chat ID notoʻgʻri (masalan: 123456789 yoki -1001234567890)');
  }

  if (pngBlob) {
    const fd = new FormData();
    fd.append('chat_id', cleanChat);
    fd.append('caption', text.slice(0, 1020));
    fd.append('photo', pngBlob, 'gulzor-test.png');
    const r = await fetch(`https://api.telegram.org/bot${cleanTok}/sendPhoto`, { method: 'POST', body: fd });
    const json = await r.json();
    if (!json.ok) throw new Error(json.description || 'Telegram xatosi');
    return json;
  }
  const r = await fetch(`https://api.telegram.org/bot${cleanTok}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: cleanChat, text: text.slice(0, 4000) }),
  });
  const json = await r.json();
  if (!json.ok) throw new Error(json.description || 'Telegram xatosi');
  return json;
}
