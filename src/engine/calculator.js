/**
 * Pure pricing, discount, gift, delivery, Bukhara district fees & validation calculator.
 * Supports dynamic catalog overrides edited from the Admin Panel.
 */

import {
  DEFAULT_FLOWERS,
  DEFAULT_WRAPPING_PAPERS,
  DEFAULT_VASES,
  RIBBON_COLORS,
  RIBBON_STYLES,
  EXTRAS,
  DISCOUNT_TIERS,
  PRICING_RULES,
  BUKHARA_DISTRICTS,
  CURRENCY,
} from '../data/catalog.js';

const ribbonColorMap = new Map(RIBBON_COLORS.map((c) => [c.id, c]));
const ribbonStyleMap = new Map(RIBBON_STYLES.map((s) => [s.id, s]));
const districtMap = new Map(BUKHARA_DISTRICTS.map((d) => [d.id, d]));

export function formatUZS(amount) {
  const safe = Math.max(0, Math.round(Number(amount) || 0));
  return `${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0')} ${CURRENCY}`;
}

export function getDiscountTier(totalStems) {
  return DISCOUNT_TIERS.find((t) => totalStems >= t.minStems) || null;
}

export function getNextDiscountTier(totalStems) {
  const ascending = [...DISCOUNT_TIERS].sort((a, b) => a.minStems - b.minStems);
  const next = ascending.find((t) => totalStems < t.minStems);
  if (!next) return null;
  return { ...next, stemsNeeded: next.minStems - totalStems };
}

export function calculateOrderTotals(draft, catalog = null, shopSettings = null) {
  const flowersList = Array.isArray(catalog?.flowers) && catalog.flowers.length ? catalog.flowers : DEFAULT_FLOWERS;
  const papersList = Array.isArray(catalog?.papers) && catalog.papers.length ? catalog.papers : DEFAULT_WRAPPING_PAPERS;
  const vasesList = Array.isArray(catalog?.vases) && catalog.vases.length ? catalog.vases : DEFAULT_VASES;

  const flowerMap = new Map(flowersList.map((f) => [f.id, f]));
  const paperMap = new Map(papersList.map((p) => [p.id, p]));
  const vaseMap = new Map(vasesList.map((v) => [v.id, v]));

  const items = draft && typeof draft.items === 'object' && draft.items ? draft.items : {};
  const flowerLines = [];
  let totalStems = 0;
  let flowerSubtotal = 0;

  for (const [id, rawQty] of Object.entries(items)) {
    const flower = flowerMap.get(id);
    if (!flower) continue;
    const num = Number(rawQty);
    const qty = Number.isFinite(num)
      ? Math.min(PRICING_RULES.maxQtyPerFlower, Math.max(0, Math.floor(num)))
      : 0;
    if (qty <= 0) continue;

    const lineTotal = flower.price * qty;
    totalStems += qty;
    flowerSubtotal += lineTotal;
    flowerLines.push({
      id: flower.id,
      name: flower.name,
      unitPrice: flower.price,
      qty,
      lineTotal,
      color: flower.color,
      isFiller: Boolean(flower.isFiller),
    });
  }

  const isVase = draft?.presentationMode === 'vase';
  const paper = paperMap.get(draft?.paperId) || papersList[0];
  const vase = vaseMap.get(draft?.vaseId) || vasesList[0];
  const ribbonColor = ribbonColorMap.get(draft?.ribbonColorId) || RIBBON_COLORS[0];
  const ribbonStyle = ribbonStyleMap.get(draft?.ribbonStyleId) || RIBBON_STYLES[0];

  const paperPrice = isVase ? 0 : (Number(paper?.price) || 0);
  const vasePrice = isVase ? (Number(vase?.price) || 0) : 0;
  const ribbonPrice = isVase ? 0 : (Number(ribbonStyle?.price) || 0);

  const selectedExtraSet = new Set(Array.isArray(draft?.extraIds) ? draft.extraIds : []);
  const extrasBreakdown = [];
  const freeGifts = [];
  let extrasSubtotal = 0;
  let giftSavings = 0;

  for (const extra of EXTRAS) {
    const isSelected = selectedExtraSet.has(extra.id);
    const qualifiesAsAutoGift = extra.freeAtStems !== null && totalStems >= extra.freeAtStems;
    if (!isSelected && !qualifiesAsAutoGift) continue;

    const effectivePrice = qualifiesAsAutoGift ? 0 : extra.price;
    const savedAmount = qualifiesAsAutoGift ? extra.price : 0;
    const line = {
      id: extra.id,
      name: extra.name,
      originalPrice: extra.price,
      effectivePrice,
      savedAmount,
      isAutoGift: qualifiesAsAutoGift,
    };
    extrasBreakdown.push(line);
    extrasSubtotal += effectivePrice;
    giftSavings += savedAmount;
    if (qualifiesAsAutoGift) freeGifts.push(line);
  }

  const discountTier = getDiscountTier(totalStems);
  const discountRate = discountTier ? discountTier.rate : 0;
  const discountAmount = Math.round(flowerSubtotal * discountRate);
  const nextDiscountTier = getNextDiscountTier(totalStems);

  const subtotalBeforeDiscount = flowerSubtotal + paperPrice + vasePrice + ribbonPrice + extrasSubtotal;
  const subtotalAfterDiscount = subtotalBeforeDiscount - discountAmount;

  const rawThresh = Number(shopSettings?.freeDeliveryThreshold);
  const freeThreshold = Number.isFinite(rawThresh) && rawThresh >= 0 ? rawThresh : PRICING_RULES.freeDeliveryThreshold;
  const deliveryMethod = draft?.deliveryMethod === 'pickup' ? 'pickup' : 'delivery';
  const district = districtMap.get(draft?.customer?.districtId) || BUKHARA_DISTRICTS[0];

  let deliveryFee = 0;
  let deliveryReason = 'flat_rate';

  if (totalStems === 0) {
    deliveryFee = 0;
    deliveryReason = 'empty';
  } else if (deliveryMethod === 'pickup') {
    deliveryFee = 0;
    deliveryReason = 'pickup';
  } else if (district.id === 'buxoro_shahar' && subtotalAfterDiscount >= freeThreshold) {
    deliveryFee = 0;
    deliveryReason = 'free_threshold';
  } else {
    deliveryFee = district.fee;
    deliveryReason = 'flat_rate';
  }

  const amountToFreeDelivery =
    deliveryMethod === 'pickup' || totalStems === 0 || district.id !== 'buxoro_shahar'
      ? 0
      : Math.max(0, freeThreshold - subtotalAfterDiscount);

  const total = subtotalAfterDiscount + deliveryFee;
  const totalSavings = discountAmount + giftSavings;

  const targetSize =
    typeof draft?.targetSize === 'number' && Number.isFinite(draft.targetSize) && draft.targetSize > 0
      ? Math.floor(draft.targetSize)
      : null;

  return {
    isEmpty: totalStems === 0,
    totalStems,
    targetSize,
    targetRemaining: targetSize === null ? null : targetSize - totalStems,
    isTargetMatched: targetSize !== null && totalStems === targetSize,
    isOverTarget: targetSize !== null && totalStems > targetSize,
    presentationMode: isVase ? 'vase' : 'paper',
    flowerLines,
    flowerSubtotal,
    paper,
    paperPrice,
    vase,
    vasePrice,
    ribbonColor,
    ribbonStyle,
    ribbonPrice,
    extrasBreakdown,
    freeGifts,
    extrasSubtotal,
    subtotalBeforeDiscount,
    discountTier,
    discountRate,
    discountAmount,
    nextDiscountTier,
    subtotalAfterDiscount,
    deliveryMethod,
    district,
    deliveryFee,
    deliveryReason,
    freeDeliveryThreshold: freeThreshold,
    amountToFreeDelivery,
    total,
    giftSavings,
    totalSavings,
  };
}

export function formatUzPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  let local = digits;
  if (local.startsWith('998')) local = local.slice(3);
  else if (local.startsWith('8') && local.length === 10) local = local.slice(1);
  local = local.slice(0, 9);
  if (!local) return '+998 ';
  const parts = ['+998'];
  if (local.length > 0) parts.push(local.slice(0, 2));
  if (local.length > 2) parts.push(local.slice(2, 5));
  if (local.length > 5) parts.push(local.slice(5, 7));
  if (local.length > 7) parts.push(local.slice(7, 9));
  return parts.join(' ');
}

export function isValidUzPhone(formatted) {
  const digits = String(formatted || '').replace(/\D/g, '');
  return /^998\d{9}$/.test(digits);
}

export function validateOrderForm(draft, totals) {
  const errors = {};
  if (totals.isEmpty) {
    errors.items = 'Kamida 1 dona gul tanlang.';
  }
  const c = draft?.customer || {};
  if (!String(c.name || '').trim() || String(c.name).trim().length < 2) {
    errors.name = 'Ismingizni kiriting (kamida 2 harf).';
  }
  if (!isValidUzPhone(c.phone)) {
    errors.phone = 'Telefon raqamini toʻliq kiriting (+998 90 123 45 67).';
  }
  if (draft?.deliveryMethod !== 'pickup') {
    if (!String(c.address || '').trim() || String(c.address).trim().length < 4) {
      errors.address = 'Yetkazib berish manzilini kiriting.';
    }
  }
  return errors;
}
