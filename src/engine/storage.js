/**
 * Safe, schema-validated localStorage persistence for:
 * - Customer draft bouquet
 * - Orders & statuses (shared with Admin Panel)
 * - Dynamic Admin catalog overrides (flowers, papers, vases prices & stock)
 * - Shop settings & salted SHA-256 Admin PIN hash
 *
 * Security: Telegram Bot Token is NEVER stored in localStorage by default
 * (kept only in sessionStorage when admin explicitly tests direct browser send;
 * production uses Cloudflare Pages Functions environment variables!).
 */

import {
  DEFAULT_FLOWERS,
  DEFAULT_WRAPPING_PAPERS,
  DEFAULT_VASES,
  RIBBON_COLORS,
  RIBBON_STYLES,
  EXTRAS,
  TIME_SLOTS,
  BUKHARA_DISTRICTS,
  ORDER_STATUSES,
  PRICING_RULES,
  getDefaultShopSettings,
} from '../data/catalog.js';
import { calculateOrderTotals } from './calculator.js';

export const SCHEMA_VERSION = 2;
const STORAGE_KEYS = {
  DRAFT: 'gulzor_atelier_draft_v2',
  ORDERS: 'gulzor_atelier_orders_v2',
  CATALOG: 'gulzor_atelier_catalog_v2',
  SETTINGS: 'gulzor_atelier_settings_v2',
  ADMIN_AUTH: 'gulzor_atelier_admin_auth_v1',
  TG_CONFIG: 'gulzor_atelier_tg_cfg_v1',
};

const VALID_PAPER_IDS = new Set(DEFAULT_WRAPPING_PAPERS.map((p) => p.id));
const VALID_VASE_IDS = new Set(DEFAULT_VASES.map((v) => v.id));
const VALID_RIBBON_COLOR_IDS = new Set(RIBBON_COLORS.map((c) => c.id));
const VALID_RIBBON_STYLE_IDS = new Set(RIBBON_STYLES.map((s) => s.id));
const VALID_EXTRA_IDS = new Set(EXTRAS.map((e) => e.id));
const VALID_TIME_SLOTS = new Set(TIME_SLOTS);
const VALID_DISTRICTS = new Set(BUKHARA_DISTRICTS.map((d) => d.id));
const VALID_PAYMENTS = new Set(['naqd', 'click', 'payme']);
const VALID_STATUSES = new Set(ORDER_STATUSES.map((s) => s.id));

export function cleanText(val, maxLen = 200) {
  if (typeof val !== 'string') return '';
  return val
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function cleanISODate(val) {
  if (typeof val !== 'string') return new Date().toISOString();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export function getTodayLocalISO() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function readJSON(key) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(key);
    if (!raw || raw.length > 500_000) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeJSON(key, value) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// --- Dynamic Catalog ---
export function getDefaultCatalog() {
  return {
    flowers: DEFAULT_FLOWERS.map((f) => ({ ...f })),
    papers: DEFAULT_WRAPPING_PAPERS.map((p) => ({ ...p })),
    vases: DEFAULT_VASES.map((v) => ({ ...v })),
  };
}

export function loadCatalog() {
  const raw = readJSON(STORAGE_KEYS.CATALOG);
  const base = getDefaultCatalog();
  if (!raw || typeof raw !== 'object') return base;

  const sanitizeList = (saved, defaults, isFlower = false) => {
    if (!Array.isArray(saved) || !saved.length) return defaults;
    const byId = new Map(saved.filter((x) => x && typeof x.id === 'string').map((x) => [x.id, x]));
    return defaults.map((def) => {
      const ov = byId.get(def.id);
      if (!ov) return def;
      const price = Number.isFinite(Number(ov.price)) ? Math.max(0, Math.min(5_000_000, Math.round(Number(ov.price)))) : def.price;
      const out = { ...def, price };
      if (isFlower) {
        out.inStock = ov.inStock !== false;
        if (typeof ov.badge === 'string') out.badge = cleanText(ov.badge, 20) || null;
        else if (ov.badge === null) out.badge = null;
      }
      return out;
    });
  };

  return {
    flowers: sanitizeList(raw.flowers, base.flowers, true),
    papers: sanitizeList(raw.papers, base.papers, false),
    vases: sanitizeList(raw.vases, base.vases, false),
  };
}

export function saveCatalog(catalog) {
  writeJSON(STORAGE_KEYS.CATALOG, catalog);
  return catalog;
}

export function resetCatalog() {
  const fresh = getDefaultCatalog();
  writeJSON(STORAGE_KEYS.CATALOG, fresh);
  return fresh;
}

// --- Shop Settings ---
export function loadShopSettings() {
  const base = getDefaultShopSettings();
  const raw = readJSON(STORAGE_KEYS.SETTINGS);
  if (!raw || typeof raw !== 'object') return base;
  return {
    shopName: cleanText(raw.shopName, 60) || base.shopName,
    city: cleanText(raw.city, 40) || base.city,
    address: cleanText(raw.address, 140) || base.address,
    phone: cleanText(raw.phone, 24) || base.phone,
    telegramUsername: cleanText(raw.telegramUsername, 40).replace(/^@/, '') || base.telegramUsername,
    freeDeliveryThreshold: Number.isFinite(Number(raw.freeDeliveryThreshold))
      ? Math.max(0, Math.min(10_000_000, Math.round(Number(raw.freeDeliveryThreshold))))
      : base.freeDeliveryThreshold,
    workHours: cleanText(raw.workHours, 40) || base.workHours,
  };
}

export function saveShopSettings(settings) {
  const merged = { ...getDefaultShopSettings(), ...settings };
  const safe = {
    shopName: cleanText(merged.shopName, 60) || 'Gulzor Atelier',
    city: cleanText(merged.city, 40) || 'Buxoro',
    address: cleanText(merged.address, 140),
    phone: cleanText(merged.phone, 24),
    telegramUsername: cleanText(merged.telegramUsername, 40).replace(/[^a-zA-Z0-9_]/g, ''),
    freeDeliveryThreshold: Math.max(0, Math.min(10_000_000, Math.round(Number(merged.freeDeliveryThreshold) || 0))),
    workHours: cleanText(merged.workHours, 40),
  };
  writeJSON(STORAGE_KEYS.SETTINGS, safe);
  return safe;
}

// --- Telegram Bot Config (non-secret metadata in localStorage; test token in sessionStorage only) ---
export function loadTelegramConfig() {
  const raw = readJSON(STORAGE_KEYS.TG_CONFIG) || {};
  let sessionToken = '';
  try {
    sessionToken = window.sessionStorage?.getItem('gulzor_tg_test_token') || '';
  } catch { /* ignore */ }
  return {
    adminChatId: cleanText(raw.adminChatId, 40),
    botUsername: cleanText(raw.botUsername, 40).replace(/[^a-zA-Z0-9_]/g, ''),
    autoSendPhoto: raw.autoSendPhoto !== false,
    apiEndpoint: cleanText(raw.apiEndpoint, 120) || '/api/order',
    sessionToken: cleanText(sessionToken, 120),
  };
}

export function saveTelegramConfig(cfg) {
  const ep = cleanText(cfg.apiEndpoint, 120);
  const safe = {
    adminChatId: cleanText(cfg.adminChatId, 40),
    botUsername: cleanText(cfg.botUsername, 40).replace(/[^a-zA-Z0-9_]/g, ''),
    autoSendPhoto: Boolean(cfg.autoSendPhoto),
    apiEndpoint: /^\/(?!\/)/.test(ep) ? ep : '/api/order',
  };
  writeJSON(STORAGE_KEYS.TG_CONFIG, safe);
  try {
    if (cfg.sessionToken && String(cfg.sessionToken).trim()) {
      window.sessionStorage?.setItem('gulzor_tg_test_token', cleanText(cfg.sessionToken, 120));
    } else if (cfg.clearToken) {
      window.sessionStorage?.removeItem('gulzor_tg_test_token');
    }
  } catch { /* ignore */ }
  return loadTelegramConfig();
}

// --- PBKDF2 Salted Admin PIN Auth ---
const PBKDF2_ITERS = 100_000;

async function derivePinHex(pin, saltHex) {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Xavfsiz Web Crypto API mavjud emas (HTTPS kerak)');
  }
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(saltHex), iterations: PBKDF2_ITERS, hash: 'SHA-256' },
    baseKey,
    256
  );
  return Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeHexEq(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function generateOrderId() {
  const bytes = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 4; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const code = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase().slice(0, 6);
  return `GZ-${code}`;
}

export function hasAdminPin() {
  const rec = readJSON(STORAGE_KEYS.ADMIN_AUTH);
  return Boolean(rec && typeof rec.hash === 'string' && typeof rec.salt === 'string');
}

export async function setAdminPin(pin) {
  const clean = String(pin || '').replace(/\D/g, '').slice(0, 8);
  if (clean.length < 4) return false;
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = Array.from(saltBytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  const hash = await derivePinHex(clean, salt);
  writeJSON(STORAGE_KEYS.ADMIN_AUTH, { salt, hash, algo: 'pbkdf2', updatedAt: new Date().toISOString() });
  return true;
}

export async function verifyAdminPin(pin) {
  const rec = readJSON(STORAGE_KEYS.ADMIN_AUTH);
  if (!rec || !rec.salt || !rec.hash) return false;
  const clean = String(pin || '').replace(/\D/g, '').slice(0, 8);
  const hash = await derivePinHex(clean, rec.salt);
  return timingSafeHexEq(hash, rec.hash);
}

function isRealIsoDate(str) {
  const s = String(str || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// --- Draft Bouquet ---
export function createDefaultDraft() {
  return {
    schemaVersion: SCHEMA_VERSION,
    targetSize: 51,
    presentationMode: 'paper',
    items: { qizil: 29, oq: 14, gipsofila: 4, evkalipt: 4 },
    paperId: 'krem_mato',
    vaseId: 'buxoro_firuza',
    ribbonColorId: 'bordo',
    ribbonStyleId: 'double',
    extraIds: ['greeting_card'],
    cardNote: '',
    deliveryMethod: 'delivery',
    paymentMethod: 'naqd',
    seed: 2026,
    customer: {
      name: '',
      phone: '+998 ',
      districtId: 'buxoro_shahar',
      address: '',
      deliveryDate: getTodayLocalISO(),
      timeSlot: TIME_SLOTS[0],
    },
    updatedAt: new Date().toISOString(),
  };
}

export function sanitizeDraft(raw, catalog = null) {
  const base = createDefaultDraft();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

  const validFlowers = new Set((catalog?.flowers || DEFAULT_FLOWERS).map((f) => f.id));
  const items = Object.create(null);
  let runningTotal = 0;
  if (raw.items && typeof raw.items === 'object' && !Array.isArray(raw.items)) {
    for (const [id, qtyRaw] of Object.entries(raw.items)) {
      if (!validFlowers.has(id)) continue;
      const num = Number(qtyRaw);
      const qty = Number.isFinite(num)
        ? Math.min(PRICING_RULES.maxQtyPerFlower, Math.max(0, Math.floor(num)))
        : 0;
      if (qty > 0) {
        const allowed = Math.min(qty, Math.max(0, PRICING_RULES.maxTotalStems - runningTotal));
        if (allowed > 0) {
          items[id] = allowed;
          runningTotal += allowed;
        }
      }
    }
  }

  let targetSize = null;
  if (raw.targetSize === null) targetSize = null;
  else {
    const n = Number(raw.targetSize);
    targetSize = Number.isFinite(n) && n >= 1 && n <= PRICING_RULES.maxTotalStems ? Math.floor(n) : base.targetSize;
  }

  const extraIds = Array.isArray(raw.extraIds)
    ? [...new Set(raw.extraIds.filter((id) => typeof id === 'string' && VALID_EXTRA_IDS.has(id)))]
    : [];

  const cRaw = raw.customer && typeof raw.customer === 'object' && !Array.isArray(raw.customer) ? raw.customer : {};
  return {
    schemaVersion: SCHEMA_VERSION,
    targetSize,
    presentationMode: raw.presentationMode === 'vase' ? 'vase' : 'paper',
    items: { ...items },
    paperId: VALID_PAPER_IDS.has(raw.paperId) ? raw.paperId : base.paperId,
    vaseId: VALID_VASE_IDS.has(raw.vaseId) ? raw.vaseId : base.vaseId,
    ribbonColorId: VALID_RIBBON_COLOR_IDS.has(raw.ribbonColorId) ? raw.ribbonColorId : base.ribbonColorId,
    ribbonStyleId: VALID_RIBBON_STYLE_IDS.has(raw.ribbonStyleId) ? raw.ribbonStyleId : base.ribbonStyleId,
    extraIds,
    cardNote: cleanText(raw.cardNote, 240),
    deliveryMethod: raw.deliveryMethod === 'pickup' ? 'pickup' : 'delivery',
    paymentMethod: VALID_PAYMENTS.has(raw.paymentMethod) ? raw.paymentMethod : 'naqd',
    seed: Number.isFinite(Number(raw.seed)) ? Math.floor(Math.abs(Number(raw.seed))) % 999999 : 2026,
    customer: {
      name: cleanText(cRaw.name, 80),
      phone: cleanText(cRaw.phone, 24) || '+998 ',
      districtId: VALID_DISTRICTS.has(cRaw.districtId) ? cRaw.districtId : 'buxoro_shahar',
      address: cleanText(cRaw.address, 220),
      deliveryDate: isRealIsoDate(cRaw.deliveryDate) ? String(cRaw.deliveryDate) : getTodayLocalISO(),
      timeSlot: VALID_TIME_SLOTS.has(cRaw.timeSlot) ? cRaw.timeSlot : TIME_SLOTS[0],
    },
    updatedAt: cleanISODate(raw.updatedAt),
  };
}

export function loadDraft(catalog = null) {
  const stored = readJSON(STORAGE_KEYS.DRAFT);
  if (!stored) return createDefaultDraft();
  return sanitizeDraft(stored, catalog);
}

export function saveDraft(draft, catalog = null) {
  const safe = sanitizeDraft({ ...draft, updatedAt: new Date().toISOString() }, catalog);
  writeJSON(STORAGE_KEYS.DRAFT, safe);
  return safe;
}

// --- Orders (shared between storefront & Admin Panel) ---
export function loadOrders(catalog = null, shopSettings = null) {
  const raw = readJSON(STORAGE_KEYS.ORDERS);
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const clean = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const id = cleanText(entry.id, 32).replace(/[^A-Za-z0-9_-]/g, '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const draftSnapshot = sanitizeDraft(entry.draftSnapshot, catalog);
    const computed = calculateOrderTotals(draftSnapshot, catalog, shopSettings);
    const storedTotal = Number(entry.total);
    const safeTotal = Number.isFinite(storedTotal) && storedTotal > 0 && storedTotal <= 500_000_000
      ? Math.round(storedTotal)
      : computed.total;
    clean.push({
      schemaVersion: SCHEMA_VERSION,
      id,
      status: VALID_STATUSES.has(entry.status) ? entry.status : 'new',
      telegramSent: Boolean(entry.telegramSent),
      createdAt: cleanISODate(entry.createdAt),
      summaryText: cleanText(entry.summaryText, 3000),
      draftSnapshot,
      totalStems: computed.totalStems,
      total: safeTotal,
    });
    if (clean.length >= PRICING_RULES.maxHistoryOrders) break;
  }
  return clean;
}

export function saveOrders(orders) {
  writeJSON(STORAGE_KEYS.ORDERS, orders.slice(0, PRICING_RULES.maxHistoryOrders));
  return orders;
}

export function appendOrder(draft, summaryText, catalog = null, shopSettings = null, telegramSent = false, explicitOrderId = null) {
  const safeDraft = sanitizeDraft(draft, catalog);
  const totals = calculateOrderTotals(safeDraft, catalog, shopSettings);
  if (totals.isEmpty) return { record: null, orders: loadOrders(catalog, shopSettings) };

  const existing = loadOrders(catalog, shopSettings);
  const existingIds = new Set(existing.map((r) => r.id));
  let id = explicitOrderId ? cleanText(explicitOrderId, 24).replace(/[^A-Za-z0-9_-]/g, '') : generateOrderId();
  while (!id || existingIds.has(id)) id = generateOrderId();

  const record = {
    schemaVersion: SCHEMA_VERSION,
    id,
    status: 'new',
    telegramSent: Boolean(telegramSent),
    createdAt: new Date().toISOString(),
    summaryText: cleanText(summaryText, 3000),
    draftSnapshot: safeDraft,
    totalStems: totals.totalStems,
    total: totals.total,
  };
  const next = [record, ...existing].slice(0, PRICING_RULES.maxHistoryOrders);
  saveOrders(next);
  return { record, orders: next };
}

export function seedDemoOrders(catalog = null) {
  const now = Date.now();
  const samples = [
    {
      id: 'GZ-4821',
      status: 'new',
      hoursAgo: 1,
      draft: {
        presentationMode: 'paper', targetSize: 51,
        items: { qizil: 33, oq: 12, gipsofila: 3, evkalipt: 3 },
        paperId: 'krem_mato', vaseId: 'bordo_mat', ribbonColorId: 'bordo', ribbonStyleId: 'double',
        extraIds: ['greeting_card'], cardNote: 'Tugʻilgan kuningiz muborak boʻlsin!',
        deliveryMethod: 'delivery', paymentMethod: 'click',
        customer: { name: 'Dilshod Karimov', phone: '+998 91 402 18 77', districtId: 'buxoro_shahar', address: 'Buxoro sh., Bahouddin Naqshband koʻchasi 14', deliveryDate: getTodayLocalISO(), timeSlot: '2 soat ichida' },
      },
    },
    {
      id: 'GZ-4819',
      status: 'preparing',
      hoursAgo: 4,
      draft: {
        presentationMode: 'vase', targetSize: 25,
        items: { oq: 9, gortenziya: 4, shaftoli: 6, gipsofila: 3, evkalipt: 3 },
        paperId: 'krem_mato', vaseId: 'buxoro_firuza', ribbonColorId: 'oltin', ribbonStyleId: 'single',
        extraIds: ['greeting_card', 'belgian_chocolate'], cardNote: 'Sizni doim qadrlayman',
        deliveryMethod: 'delivery', paymentMethod: 'payme',
        customer: { name: 'Madina Rahimova', phone: '+998 93 650 44 12', districtId: 'buxoro_shahar', address: 'Buxoro sh., Piridastgir koʻchasi 7/2', deliveryDate: getTodayLocalISO(), timeSlot: '16:00 – 19:00' },
      },
    },
    {
      id: 'GZ-4814',
      status: 'done',
      hoursAgo: 26,
      draft: {
        presentationMode: 'paper', targetSize: 50,
        items: { pion: 10, pushti: 18, shaftoli: 10, gortenziya: 4, evkalipt: 8 },
        paperId: 'chang_pushti', vaseId: 'travertin', ribbonColorId: 'qaymoq', ribbonStyleId: 'double',
        extraIds: ['greeting_card'], cardNote: 'Eng ezgu tilaklar bilan!',
        deliveryMethod: 'delivery', paymentMethod: 'naqd',
        customer: { name: 'Sardor Toshev', phone: '+998 90 715 99 01', districtId: 'kogon', address: 'Kogon sh., Doʻstlik koʻchasi 22', deliveryDate: getTodayLocalISO(), timeSlot: '13:00 – 16:00' },
      },
    },
    {
      id: 'GZ-4808',
      status: 'done',
      hoursAgo: 50,
      draft: {
        presentationMode: 'vase', targetSize: 25,
        items: { pushti_lola: 10, oq_lola: 8, sariq_lola: 4, evkalipt: 3 },
        paperId: 'kraft_tabiiy', vaseId: 'kristall', ribbonColorId: 'zumrad', ribbonStyleId: 'twine',
        extraIds: [], cardNote: '',
        deliveryMethod: 'pickup', paymentMethod: 'naqd',
        customer: { name: 'Nargiza Olimova', phone: '+998 97 302 55 88', districtId: 'buxoro_shahar', address: '', deliveryDate: getTodayLocalISO(), timeSlot: '10:00 – 13:00' },
      },
    },
  ];
  const existing = loadOrders(catalog);
  const existingIds = new Set(existing.map((e) => e.id));
  const added = [];
  for (const s of samples) {
    if (existingIds.has(s.id)) continue;
    const safeDraft = sanitizeDraft(s.draft, catalog);
    const totals = calculateOrderTotals(safeDraft, catalog);
    added.push({
      schemaVersion: SCHEMA_VERSION,
      id: s.id,
      status: s.status,
      telegramSent: true,
      createdAt: new Date(now - s.hoursAgo * 3600_000).toISOString(),
      summaryText: '',
      draftSnapshot: safeDraft,
      totalStems: totals.totalStems,
      total: totals.total,
    });
  }
  const merged = [...added, ...existing].slice(0, PRICING_RULES.maxHistoryOrders);
  saveOrders(merged);
  return merged;
}

export function exportBackupJson(catalog, orders, settings) {
  return JSON.stringify({
    app: 'Gulzor Atelier',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    settings,
    catalog,
    orders,
  }, null, 2);
}
