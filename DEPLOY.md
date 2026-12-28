# Gulzor Atelier (Buxoro) — Ishga tushirish va Cloudflare + Telegram Bot ulash qoʻllanmasi

## Loyiha tarkibi
- **Mijoz konstruktori (mobile-first)**: Gullarni bitta-bitta tanlash (`1..201` dona, `+5`/`+10`, aqlli toʻldirish), 6 ta tayyor andoza (jumladan 50 va 51 talik), 6 ta gul qogʻozi, 6 ta **3D keramik/shisha guldon**, lenta va qoʻshimchalar, interaktiv **3D burish**, 1080×1350 PNG maket yuklab olish.
- **Admin Panel (`#/admin`)**: PIN kod bilan kirish (SHA-256 hash), KPI boshqaruv paneli, eng koʻp sotilgan gullar diagrammasi, buyurtmalar roʻyxati (qidiruv, holat oʻzgartirish, tarkib+rasm koʻrish, CSV eksport), narx va zaxira tahrirlash, Telegram Bot test oynasi, JSON zaxira.
- **Telegram Bot Backend (`functions/api/`)**: Cloudflare Pages Functions orqali mijoz buyurtmasi **1080×1350 PNG rasm + tarkibi + narxi + tasdiqlash tugmalari** bilan avtomatik botga boradi!

---

## 1. Telegram Bot yaratish (2 daqiqa)
1. Telegramda **`@BotFather`** ni oching → `/newbot` yozing.
2. Bot nomi va username (masalan, `gulzor_buxoro_bot`) bering → **Bot Token** ni saqlab qoʻying.
3. Oʻz botingizga `/start` bosing.
4. Chat ID ni bilish uchun **`@userinfobot`** ga yozing (yoki buyurtma guruhiga botni qoʻshib guruh ID sini oling, masalan `-100...`).

## 2. Cloudflare Pages ga joylash
1. GitHub repozitoriyini Cloudflare Pages ga ulang.
2. Build sozlamalari:
   - **Framework preset**: `Vite`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
3. **Settings → Environment variables** boʻlimida 3 ta maxfiy oʻzgaruvchi qoʻshing:
   - `TELEGRAM_BOT_TOKEN` = `@BotFather` bergan token
   - `TELEGRAM_ADMIN_CHAT_ID` = sizning Telegram ID yoki guruh ID
   - `TELEGRAM_WEBHOOK_SECRET` = ixtiyoriy uzun maxfiy soʻz (masalan: `gz_buxoro_2026_xK9`)
4. **Deploy** qiling! Endi `https://<saytingiz>/api/order` avtomatik ishlaydi.

## 3. Webhook ulash (tugmalar Telegram ichida ishlashi uchun)
```bash
curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://<SAYTINGIZ_DOMENI>/api/telegram-webhook",
    "secret_token": "<TELEGRAM_WEBHOOK_SECRET>"
  }'
```

## 4. Mahalliy ishga tushirish
```bash
npm install
npm run dev
# Build tekshirish:
npm run build
```

> **Xavfsizlik eslatmasi**: Hech qachon `.env` faylini yoki real `TELEGRAM_BOT_TOKEN` ni GitHub ga yuklamang!
