/**
 * Gulzor Atelier (Buxoro) — Ultra-Fast, Zero-Jump Mobile-First Bouquet Builder
 * Performance Architecture v2:
 *  - Persistent DOM shell (never wipes #app on tap or tab switch).
 *  - Pre-mounted hidden/visible tab panels (instant 0ms switch, zero scroll jumps).
 *  - All bouquets, presets, flowers, and vases render as single GPU-cached <img>
 *    elements from SVG Blob/data URLs (0 inline SVG DOM overhead while scrolling!).
 *  - Debounced preview regeneration (60fps even when rapidly tapping +1/+5/+10).
 *  - Zero continuous idle animations, zero backdrop-filter blur, zero scroll-collapse jumps.
 */

import './styles/tokens.css';
import './styles/app.css';

import {
  FLOWER_CATEGORIES,
  RIBBON_COLORS,
  RIBBON_STYLES,
  EXTRAS,
  TARGET_SIZES,
  PRESETS,
  BUKHARA_DISTRICTS,
  TIME_SLOTS,
  PRICING_RULES,
} from './data/catalog.js';
import {
  renderGulzorBouquet,
  renderFlowerThumbSvg,
  renderVaseThumbSvg,
} from './engine/bouquetSvg.js';
import {
  calculateOrderTotals,
  formatUZS,
  formatUzPhone,
  validateOrderForm,
} from './engine/calculator.js';
import {
  loadCatalog,
  loadShopSettings,
  loadOrders,
  loadDraft,
  saveDraft,
  appendOrder,
  generateOrderId,
  loadTelegramConfig,
  createDefaultDraft,
} from './engine/storage.js';
import {
  formatOrderMessage,
  renderBouquetPngBlob,
  downloadBouquetPng,
  submitOrderToBackend,
} from './engine/formatter.js';
import { el, ICONS } from './ui/icons.js';
import { createAdminController } from './admin/adminPanel.js';

const appRoot = document.getElementById('app');

// Fast image URL caches (1 <img> GPU texture instead of hundreds of SVG DOM nodes!)
const svgDataUrlCache = new Map();
let activeMainBlobUrl = null;
let activeMainSvgMarkup = '';
let previewDebounceTimer = 0;

function svgToDataUrl(svg) {
  return URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
}

function getFlowerThumbUrl(id) {
  const key = `fl:${id}`;
  if (!svgDataUrlCache.has(key)) svgDataUrlCache.set(key, svgToDataUrl(renderFlowerThumbSvg(id, 'fth')));
  return svgDataUrlCache.get(key);
}

function getVaseThumbUrl(vase) {
  const key = `vs:${vase.id}`;
  if (!svgDataUrlCache.has(key)) svgDataUrlCache.set(key, svgToDataUrl(renderVaseThumbSvg(vase, 'vth')));
  return svgDataUrlCache.get(key);
}

function getPresetThumbUrl(preset, papers, vases) {
  const key = `pr:${preset.id}:${preset.presentationMode}:${preset.paperId}:${preset.vaseId}`;
  if (!svgDataUrlCache.has(key)) {
    const svg = renderGulzorBouquet({
      id: `pr-${preset.id}`,
      items: preset.items,
      presentationMode: preset.presentationMode,
      paperId: preset.paperId,
      vaseId: preset.vaseId,
      ribbonColorId: preset.ribbonColorId,
      ribbonStyleId: preset.ribbonStyleId,
      seed: 1009,
      papersCatalog: papers,
      vasesCatalog: vases,
      decorative: true,
    });
    svgDataUrlCache.set(key, svgToDataUrl(svg));
  }
  return svgDataUrlCache.get(key);
}

function buildMainSvgMarkup(id = 'main', decorative = false) {
  return renderGulzorBouquet({
    id,
    items: state.draft.items,
    presentationMode: state.draft.presentationMode,
    paperId: state.draft.paperId,
    vaseId: state.draft.vaseId,
    ribbonColorId: state.draft.ribbonColorId,
    ribbonStyleId: state.draft.ribbonStyleId,
    seed: state.draft.seed,
    papersCatalog: state.catalog.papers,
    vasesCatalog: state.catalog.vases,
    decorative,
  });
}

// Persistent state
const state = {
  route: window.location.hash === '#/admin' ? 'admin' : 'store',
  tab: 'flowers',
  category: 'all',
  catalog: loadCatalog(),
  settings: loadShopSettings(),
  orders: [],
  draft: null,
  tiltEnabled: false,
  formErrors: {},
  isSubmitting: false,
  modal: null,
  lastPresetId: 'klassik_51',
};
state.orders = loadOrders(state.catalog, state.settings);
state.draft = loadDraft(state.catalog);

let undoSnapshot = null;
let toastTimer = 0;
let currentToastEl = null;
let lastFocusedBeforeModal = null;
let saveDraftTimer = 0;

// Persistent DOM references (updated in-place — zero flicker, zero scroll jump!)
const refs = {};

const srLive = el('div', { id: 'sr-live', className: 'sr-only', 'aria-live': 'polite', 'aria-atomic': 'true' });
document.body.appendChild(srLive);

function announce(msg) {
  srLive.textContent = String(msg || '');
}

function showToast(message, undoFn = null) {
  if (currentToastEl) currentToastEl.remove();
  if (toastTimer) clearTimeout(toastTimer);

  const nodes = [el('span', { text: message })];
  if (undoFn) {
    nodes.push(el('button', {
      className: 'toast-undo',
      text: 'Bekor qilish',
      onClick: () => {
        undoFn();
        if (currentToastEl) currentToastEl.remove();
      },
    }));
  }
  const t = el('div', { className: 'toast', role: 'status', 'aria-live': 'polite' }, nodes);
  const startTimer = () => {
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.remove(); currentToastEl = null; }, undoFn ? 4500 : 2500);
  };
  t.addEventListener('pointerenter', () => { if (toastTimer) clearTimeout(toastTimer); });
  t.addEventListener('pointerleave', startTimer);
  document.body.appendChild(t);
  currentToastEl = t;
  announce(message);
  startTimer();
}

function scheduleSaveDraft() {
  if (saveDraftTimer) clearTimeout(saveDraftTimer);
  saveDraftTimer = setTimeout(() => {
    state.draft = saveDraft(state.draft, state.catalog);
  }, 120);
}

function updateDraft(patch, opts = {}) {
  state.draft = { ...state.draft, ...patch };
  if (opts.immediateSave) state.draft = saveDraft(state.draft, state.catalog);
  else scheduleSaveDraft();

  updateLiveMetrics();
  if (opts.refreshFlowers) updateFlowerCardsInPlace();
  if (opts.refreshStyle) syncStyleSelections();
  if (opts.refreshReceipt) renderReceiptAndTotals();
  if (opts.refreshPresets) syncPresetSelections();
  if (opts.refreshPreview !== false) schedulePreviewImageUpdate(Boolean(opts.instantPreview));
}

function schedulePreviewImageUpdate(instant = false) {
  if (previewDebounceTimer) clearTimeout(previewDebounceTimer);
  const run = () => {
    previewDebounceTimer = 0;
    const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
    if (totals.isEmpty) {
      refs.bouquetBox.hidden = true;
      refs.emptyStage.hidden = false;
      refs.stageHint.hidden = true;
      refs.dockMiniBtn.hidden = true;
      activeMainSvgMarkup = '';
      return;
    }
    refs.bouquetBox.hidden = false;
    refs.emptyStage.hidden = true;
    refs.stageHint.hidden = !state.tiltEnabled;
    refs.dockMiniBtn.hidden = false;

    const markup = buildMainSvgMarkup('stage');
    activeMainSvgMarkup = markup;
    const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
    const nextUrl = URL.createObjectURL(blob);
    const oldUrl = activeMainBlobUrl;
    activeMainBlobUrl = nextUrl;

    refs.bouquetImg.src = nextUrl;
    refs.bouquetImg.alt = `Guldasta maketi (${totals.totalStems} dona gul)`;
    refs.dockMiniImg.src = nextUrl;

    if (oldUrl) {
      setTimeout(() => URL.revokeObjectURL(oldUrl), 300);
    }
  };
  if (instant) run();
  else previewDebounceTimer = setTimeout(run, 80);
}

// --- Actions ---
function adjustFlower(flowerId, delta) {
  const fl = state.catalog.flowers.find((f) => f.id === flowerId);
  if (!fl || (!fl.inStock && delta > 0)) return;
  const cur = Number(state.draft.items[flowerId]) || 0;
  const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
  const maxAdd = Math.max(0, PRICING_RULES.maxTotalStems - totals.totalStems);
  const actualDelta = delta > 0 ? Math.min(delta, maxAdd) : delta;
  const nextQty = Math.max(0, Math.min(PRICING_RULES.maxQtyPerFlower, cur + actualDelta));
  if (nextQty === cur) return;

  const items = { ...state.draft.items };
  if (nextQty <= 0) delete items[flowerId];
  else items[flowerId] = nextQty;
  state.lastPresetId = null;

  updateDraft({ items }, { refreshFlowers: true, refreshPresets: true, refreshReceipt: true });
}

function setFlowerQty(flowerId, qtyRaw) {
  const cur = Number(state.draft.items[flowerId]) || 0;
  const parsed = Number(qtyRaw);
  const target = Number.isFinite(parsed)
    ? Math.max(0, Math.min(PRICING_RULES.maxQtyPerFlower, Math.floor(parsed)))
    : 0;
  adjustFlower(flowerId, target - cur);
}

function fillToTarget() {
  const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
  if (!totals.targetSize || totals.targetRemaining <= 0) return;
  undoSnapshot = JSON.parse(JSON.stringify(state.draft));

  const items = { ...state.draft.items };
  let ids = Object.keys(items).filter((id) => items[id] > 0);
  if (!ids.length) ids = [state.catalog.flowers.find((f) => f.inStock)?.id || 'qizil'];

  const rem = totals.targetRemaining;
  const per = Math.floor(rem / ids.length);
  let extra = rem - per * ids.length;
  for (const id of ids) {
    items[id] = (items[id] || 0) + per + (extra > 0 ? 1 : 0);
    if (extra > 0) extra--;
  }
  updateDraft({ items }, { refreshFlowers: true, refreshReceipt: true, instantPreview: true });
  showToast(`${rem} dona gul qoʻshildi!`, () => {
    if (undoSnapshot) {
      updateDraft(undoSnapshot, { refreshFlowers: true, refreshStyle: true, refreshReceipt: true, refreshPresets: true, instantPreview: true });
    }
  });
}

function trimToTarget() {
  const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
  if (!totals.targetSize || totals.targetRemaining >= 0) return;
  undoSnapshot = JSON.parse(JSON.stringify(state.draft));
  let excess = Math.abs(totals.targetRemaining);
  const items = { ...state.draft.items };
  const keys = Object.keys(items).sort((a, b) => items[b] - items[a]);
  for (const id of keys) {
    if (excess <= 0) break;
    const take = Math.min(items[id], excess);
    items[id] -= take;
    if (items[id] <= 0) delete items[id];
    excess -= take;
  }
  updateDraft({ items }, { refreshFlowers: true, refreshReceipt: true, instantPreview: true });
  showToast(`${totals.targetSize} donaga moslandi`, () => {
    if (undoSnapshot) {
      updateDraft(undoSnapshot, { refreshFlowers: true, refreshStyle: true, refreshReceipt: true, refreshPresets: true, instantPreview: true });
    }
  });
}

function applyPreset(preset) {
  undoSnapshot = JSON.parse(JSON.stringify(state.draft));
  state.lastPresetId = preset.id;
  updateDraft({
    presentationMode: preset.presentationMode || 'paper',
    targetSize: preset.targetSize,
    items: { ...preset.items },
    paperId: preset.paperId,
    vaseId: preset.vaseId || state.draft.vaseId,
    ribbonColorId: preset.ribbonColorId,
    ribbonStyleId: preset.ribbonStyleId,
    extraIds: [...preset.extraIds],
  }, {
    refreshFlowers: true,
    refreshStyle: true,
    refreshPresets: true,
    refreshReceipt: true,
    instantPreview: true,
    immediateSave: true,
  });
  showToast(`"${preset.title}" andozasi qoʻllandi`, () => {
    if (undoSnapshot) {
      updateDraft(undoSnapshot, { refreshFlowers: true, refreshStyle: true, refreshPresets: true, refreshReceipt: true, instantPreview: true });
    }
  });
}

// Optional lightweight on-demand drag tilt (zero idle cost)
function attachOptionalTilt(box, imgEl) {
  let dragging = false;
  let sx = 0;
  let sy = 0;
  box.addEventListener('pointerdown', (e) => {
    if (!state.tiltEnabled) return;
    dragging = true;
    sx = e.clientX;
    sy = e.clientY;
    box.setPointerCapture?.(e.pointerId);
  });
  box.addEventListener('pointermove', (e) => {
    if (!dragging || !state.tiltEnabled) return;
    const ry = Math.max(-22, Math.min(22, (e.clientX - sx) * 0.16));
    const rx = Math.max(-12, Math.min(12, (sy - e.clientY) * 0.1));
    imgEl.style.transform = `rotateX(${rx.toFixed(1)}deg) rotateY(${ry.toFixed(1)}deg)`;
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    imgEl.style.transform = '';
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
}

// --- Build Persistent Shell ONCE ---
const adminCtrl = createAdminController({
  getState: () => state,
  onStateChange: (patch) => {
    Object.assign(state, patch);
    if (patch.catalog) {
      rebuildFlowerGrid();
      rebuildStylePanel();
      updateLiveMetrics();
      schedulePreviewImageUpdate(true);
    }
    if (patch.settings) {
      refs.brandName.textContent = state.settings.shopName.toUpperCase();
      refs.brandSub.textContent = `${state.settings.city} · Guldasta va 3D guldon`;
      refs.footerCopy.textContent = `© ${new Date().getFullYear()} ${state.settings.shopName} · ${state.settings.city}`;
      renderReceiptAndTotals();
      updateLiveMetrics();
    }
    if (state.route === 'admin') adminCtrl.render(refs.adminShell);
  },
  onToast: (msg) => showToast(msg),
  onExit: () => setRoute('store'),
});

function buildAppShell() {
  appRoot.innerHTML = '';

  // 1. Topbar
  refs.brandName = el('span', { className: 'brand-name', text: state.settings.shopName.toUpperCase() });
  refs.brandSub = el('span', { className: 'brand-sub', text: `${state.settings.city} · Guldasta va 3D guldon` });
  refs.resetBtn = el('button', {
    className: 'icon-btn',
    title: 'Boshidan boshlash',
    'aria-label': 'Guldastani tozalash',
    trustedSvg: ICONS.reset,
    onClick: () => {
      undoSnapshot = JSON.parse(JSON.stringify(state.draft));
      state.lastPresetId = null;
      updateDraft({ ...createDefaultDraft(), items: {}, targetSize: 51 }, {
        refreshFlowers: true, refreshStyle: true, refreshPresets: true, refreshReceipt: true, instantPreview: true, immediateSave: true,
      });
      showToast('Guldasta tozalandi', () => {
        if (undoSnapshot) updateDraft(undoSnapshot, { refreshFlowers: true, refreshStyle: true, refreshPresets: true, refreshReceipt: true, instantPreview: true });
      });
    },
  });
  refs.adminToggleBtn = el('button', {
    className: 'icon-btn',
    title: 'Admin panel',
    'aria-label': 'Admin panelni ochish',
    trustedSvg: ICONS.lock,
    onClick: () => setRoute(state.route === 'admin' ? 'store' : 'admin'),
  });
  const topbar = el('header', { className: 'topbar' }, [
    el('button', {
      type: 'button',
      className: 'brand-lockup',
      'aria-label': 'Bosh sahifa',
      onClick: () => setRoute('store'),
    }, [refs.brandName, refs.brandSub]),
    el('div', { className: 'topbar-actions' }, [refs.resetBtn, refs.adminToggleBtn]),
  ]);

  // 2. Storefront Shell
  refs.h1 = el('h1', { className: 'sr-only', text: `${state.settings.shopName} — guldasta konstruktori` });
  refs.storeShell = el('main', { className: 'studio-shell' });

  // Preview Stage (fixed steady layout — zero scroll jumps!)
  refs.modePaperBtn = el('button', {
    className: 'mode-btn',
    text: 'Qogʻoz oʻram',
    onClick: () => updateDraft({ presentationMode: 'paper' }, { refreshStyle: true, refreshReceipt: true, instantPreview: true, immediateSave: true }),
  });
  refs.modeVaseBtn = el('button', {
    className: 'mode-btn',
    text: '3D Guldon',
    onClick: () => updateDraft({ presentationMode: 'vase' }, { refreshStyle: true, refreshReceipt: true, instantPreview: true, immediateSave: true }),
  });
  refs.tiltBtn = el('button', {
    className: 'stage-pill-btn',
    title: '3D burish',
    'aria-label': '3D burish rejimini yoqish yoki oʻchirish',
    onClick: () => {
      state.tiltEnabled = !state.tiltEnabled;
      refs.tiltBtn.classList.toggle('is-active', state.tiltEnabled);
      refs.tiltBtn.setAttribute('aria-pressed', String(state.tiltEnabled));
      refs.bouquetBox.classList.toggle('is-tilt-on', state.tiltEnabled);
      refs.stageHint.hidden = !state.tiltEnabled || calculateOrderTotals(state.draft, state.catalog, state.settings).isEmpty;
      if (!state.tiltEnabled) refs.bouquetImg.style.transform = '';
    },
  }, [el('span', { trustedSvg: ICONS.cube }), el('span', { text: '3D' })]);

  refs.bouquetImg = el('img', { className: 'bouquet-img', alt: 'Guldasta maketi', decoding: 'async' });
  refs.bouquetBox = el('div', { className: 'bouquet-stage-box' }, [refs.bouquetImg]);
  attachOptionalTilt(refs.bouquetBox, refs.bouquetImg);

  refs.emptyStage = el('div', { className: 'empty-stage', hidden: true }, [
    el('p', { text: 'Guldastangiz maketi shu yerda koʻrinadi' }),
    el('button', { className: 'btn-mini', text: '51 talik klassikdan boshlash', onClick: () => applyPreset(PRESETS[0]) }),
  ]);
  refs.stageHint = el('div', { className: 'stage-hint', hidden: true, text: 'Barmoq bilan chapga-oʻngga burib koʻring' });

  refs.progressTitle = el('span', { className: 'progress-title tabular' });
  refs.progressMeta = el('span', { className: 'progress-meta' });
  refs.progressFill = el('div', { className: 'progress-fill' });
  refs.progressTrack = el('div', { className: 'progress-track', role: 'progressbar', 'aria-label': 'Guldasta hajmi', 'aria-valuemin': '0' }, [refs.progressFill]);
  refs.desktopLegend = el('div', { className: 'desktop-legend' });

  const stage = el('section', { className: 'preview-stage', 'aria-label': 'Jonli guldasta maketi' }, [
    el('div', { className: 'stage-top-bar' }, [
      el('div', { className: 'mode-switch', role: 'group', 'aria-label': 'Koʻrinish turi' }, [refs.modePaperBtn, refs.modeVaseBtn]),
      el('div', { className: 'stage-actions' }, [
        refs.tiltBtn,
        el('button', {
          className: 'stage-pill-btn',
          title: 'Aralashtirish',
          'aria-label': 'Gullar joylashuvini oʻzgartirish',
          onClick: () => updateDraft({ seed: (state.draft.seed + 79) % 99999 }, { instantPreview: true }),
        }, [el('span', { trustedSvg: ICONS.shuffle })]),
        el('button', {
          className: 'stage-pill-btn',
          title: 'Kattalashtirish',
          'aria-label': 'Toʻliq ekranda koʻrish',
          onClick: () => openModal({ type: 'zoom' }),
        }, [el('span', { trustedSvg: ICONS.expand })]),
        el('button', {
          className: 'stage-pill-btn',
          title: 'PNG yuklab olish',
          'aria-label': 'PNG rasm saqlash',
          onClick: async () => {
            const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
            if (totals.isEmpty) { showToast('Avval kamida 1 dona gul tanlang'); return; }
            try {
              await downloadBouquetPng(activeMainSvgMarkup || buildMainSvgMarkup('png'), totals, null, state.settings);
              showToast('PNG rasm yuklandi!');
            } catch {
              showToast('Rasmni saqlashda xatolik');
            }
          },
        }, [el('span', { trustedSvg: ICONS.download })]),
      ]),
    ]),
    el('div', { className: 'bouquet-viewport' }, [
      refs.bouquetBox,
      refs.emptyStage,
      refs.stageHint,
      el('div', { className: 'progress-wrap' }, [
        el('div', { className: 'progress-row' }, [refs.progressTitle, refs.progressMeta]),
        refs.progressTrack,
      ]),
    ]),
    refs.desktopLegend,
  ]);

  // Config Pane with 3 PERSISTENT tab panels (zero rebuild on switch!)
  refs.configPane = el('div', { className: 'config-pane' });
  refs.panelFlowers = el('div', { role: 'tabpanel', id: 'panel-flowers', 'aria-labelledby': 'tab-flowers' });
  refs.panelStyle = el('div', { role: 'tabpanel', id: 'panel-style', 'aria-labelledby': 'tab-style', hidden: true });
  refs.panelOrder = el('div', { role: 'tabpanel', id: 'panel-order', 'aria-labelledby': 'tab-order', hidden: true });

  buildFlowersPanel();
  rebuildStylePanel();
  buildOrderPanel();

  refs.footerCopy = el('span', { text: `© ${new Date().getFullYear()} ${state.settings.shopName} · ${state.settings.city}` });
  const footer = el('footer', { className: 'studio-footer' }, [
    refs.footerCopy,
    el('button', {
      className: 'admin-link-btn',
      onClick: () => setRoute('admin'),
    }, [el('span', { trustedSvg: ICONS.lock, style: { width: '13px', height: '13px', display: 'inline-flex' } }), el('span', { text: 'Admin panel' })]),
  ]);

  refs.configPane.append(refs.panelFlowers, refs.panelStyle, refs.panelOrder, footer);
  refs.storeShell.append(stage, refs.configPane);

  // 3. Persistent Bottom Dock (with mini bouquet preview thumbnail on mobile!)
  refs.tabBtns = {};
  refs.tabCountEl = el('span', { className: 'tab-count tabular' });
  const tabsNav = el('nav', { className: 'step-tabs', role: 'tablist', 'aria-label': 'Bosqichlar' });
  [['flowers', 'Gullar'], ['style', 'Qogʻoz'], ['order', 'Buyurtma']].forEach(([id, label]) => {
    const labelSpan = el('span', { text: label });
    const btn = el('button', {
      id: `tab-${id}`,
      className: 'tab-btn',
      role: 'tab',
      'aria-controls': `panel-${id}`,
      onClick: () => setTab(id),
    }, id === 'flowers' ? [labelSpan, refs.tabCountEl] : [labelSpan]);
    refs.tabBtns[id] = { btn, labelSpan };
    tabsNav.appendChild(btn);
  });

  refs.dockMiniImg = el('img', { alt: '' });
  refs.dockMiniBtn = el('button', {
    className: 'dock-mini-btn',
    'aria-label': 'Guldasta maketini kattalashtirib koʻrish',
    onClick: () => openModal({ type: 'zoom' }),
  }, [refs.dockMiniImg]);
  refs.dockStems = el('span', { className: 'checkout-stems tabular' });
  refs.dockPrice = el('span', { className: 'checkout-price tabular' });
  refs.dockCtaText = el('span', { text: 'Qogʻoz va lenta →' });
  refs.dockSpinner = el('span', { className: 'spinner', hidden: true });
  refs.dockCta = el('button', {
    className: 'btn-primary',
    onClick: onPrimaryCta,
  }, [refs.dockSpinner, refs.dockCtaText]);

  refs.bottomDock = el('div', { className: 'bottom-dock' }, [
    tabsNav,
    el('div', { className: 'checkout-bar' }, [
      refs.dockMiniBtn,
      el('div', { className: 'checkout-summary' }, [refs.dockStems, refs.dockPrice]),
      refs.dockCta,
    ]),
  ]);

  // 4. Admin Shell
  refs.adminShell = el('main', { className: 'admin-shell', hidden: true });

  appRoot.append(topbar, refs.h1, refs.storeShell, refs.bottomDock, refs.adminShell);

  // Hydrate initial state
  setRoute(state.route, true);
  setTab(state.tab, true);
  updateLiveMetrics();
  syncPresetSelections();
  syncStyleSelections();
  renderReceiptAndTotals();
  schedulePreviewImageUpdate(true);
}

// --- Build Flowers Panel ONCE (in-place updates thereafter!) ---
function buildFlowersPanel() {
  refs.panelFlowers.innerHTML = '';

  // Presets carousel
  const presetStrip = el('div', { className: 'preset-strip' });
  refs.presetCards = new Map();
  for (const preset of PRESETS) {
    const pTot = calculateOrderTotals(preset, state.catalog, state.settings);
    const metaEl = el('div', { className: 'preset-meta tabular', text: `${preset.subtitle} · ${formatUZS(pTot.total)}` });
    const card = el('button', {
      className: 'preset-card',
      onClick: () => applyPreset(preset),
    }, [
      el('div', { className: 'preset-thumb' }, [
        el('img', { src: getPresetThumbUrl(preset, state.catalog.papers, state.catalog.vases), alt: '', loading: 'lazy', decoding: 'async' }),
      ]),
      el('div', { className: 'preset-name', text: preset.title }),
      metaEl,
    ]);
    refs.presetCards.set(preset.id, { card, metaEl, preset });
    presetStrip.appendChild(card);
  }
  refs.panelFlowers.appendChild(el('div', { className: 'section-block' }, [
    el('div', { className: 'section-head' }, [
      el('h2', { className: 'section-title', text: 'Tayyor andozalar' }),
      el('span', { className: 'section-sub', text: 'Bitta bosishda' }),
    ]),
    presetStrip,
  ]));

  // Target chips + dynamic smart banners container
  const sizeStrip = el('div', { className: 'chip-strip' });
  refs.targetChips = new Map();
  for (const ts of TARGET_SIZES) {
    const chip = el('button', {
      className: 'chip',
      onClick: () => updateDraft({ targetSize: ts.target }, { refreshReceipt: true }),
    }, [
      el('span', { text: ts.label }),
      ts.badge ? el('span', { className: 'chip-badge', text: ts.badge }) : null,
    ]);
    refs.targetChips.set(ts.target, chip);
    sizeStrip.appendChild(chip);
  }
  refs.smartBanners = el('div');
  refs.panelFlowers.appendChild(el('div', { className: 'section-block' }, [
    el('div', { className: 'section-head' }, [
      el('h2', { className: 'section-title', text: 'Guldasta hajmi' }),
      el('span', { className: 'section-sub', text: '50+ donada -8% + sovgʻa' }),
    ]),
    sizeStrip,
    refs.smartBanners,
  ]));

  // Category chips
  const catStrip = el('div', { className: 'chip-strip', style: { marginBottom: '10px' } });
  refs.catChips = new Map();
  for (const cat of FLOWER_CATEGORIES) {
    const chip = el('button', {
      className: `chip ${state.category === cat.id ? 'is-active' : ''}`,
      text: cat.label,
      onClick: () => {
        state.category = cat.id;
        for (const [cid, cEl] of refs.catChips.entries()) {
          cEl.classList.toggle('is-active', cid === state.category);
          cEl.setAttribute('aria-pressed', String(cid === state.category));
        }
        for (const [, entry] of refs.flowerCards.entries()) {
          entry.card.hidden = state.category !== 'all' && entry.flower.category !== state.category;
        }
      },
    });
    refs.catChips.set(cat.id, chip);
    catStrip.appendChild(chip);
  }

  refs.flowerGrid = el('div', { className: 'flower-grid' });
  rebuildFlowerGrid();

  refs.panelFlowers.appendChild(el('div', { className: 'section-block' }, [
    el('div', { className: 'section-head' }, [
      el('h2', { className: 'section-title', text: 'Gullarni bitta-bitta tanlang' }),
      el('span', { className: 'section-sub', text: 'Buxoro eng sara navlari' }),
    ]),
    catStrip,
    refs.flowerGrid,
  ]));
}

function rebuildFlowerGrid() {
  refs.flowerGrid.innerHTML = '';
  refs.flowerCards = new Map();

  for (const fl of state.catalog.flowers) {
    const qty = Number(state.draft.items[fl.id]) || 0;
    const isOos = !fl.inStock;
    const badgeEl = isOos
      ? el('span', { className: 'tag tag-oos', text: 'Tugagan' })
      : fl.badge
        ? el('span', { className: `tag tag-${fl.badgeTone || 'sage'}`, text: fl.badge })
        : null;

    const minusBtn = el('button', {
      className: 'step-btn',
      'aria-label': `${fl.name} — 1 dona kamaytirish`,
      disabled: qty <= 0,
      text: '−',
      onClick: () => adjustFlower(fl.id, -1),
    });
    const qtyInp = el('input', {
      type: 'number',
      inputmode: 'numeric',
      min: '0',
      max: String(PRICING_RULES.maxQtyPerFlower),
      value: String(qty),
      className: 'qty-input',
      disabled: isOos && qty === 0,
      'aria-label': `${fl.name} soni`,
      onChange: (e) => setFlowerQty(fl.id, e.target.value),
    });
    const plusBtn = el('button', {
      className: 'step-btn is-plus',
      'aria-label': `${fl.name} — 1 dona qoʻshish`,
      disabled: isOos,
      text: '+',
      onClick: () => adjustFlower(fl.id, 1),
    });

    const card = el('article', {
      className: `flower-card ${qty > 0 ? 'is-selected' : ''} ${isOos ? 'is-oos' : ''}`,
      hidden: state.category !== 'all' && fl.category !== state.category,
    }, [
      el('div', { className: 'flower-top' }, [
        el('div', { className: 'flower-thumb' }, [
          el('img', { src: getFlowerThumbUrl(fl.id), alt: '', loading: 'lazy', decoding: 'async' }),
        ]),
        el('div', { className: 'flower-info' }, [
          el('div', { className: 'flower-name-row' }, [
            el('span', { className: 'flower-name', text: fl.name }),
            badgeEl,
          ]),
          el('div', { className: 'flower-price tabular', text: `${formatUZS(fl.price)} / dona` }),
          el('div', { className: 'flower-desc', text: fl.description }),
        ]),
      ]),
      el('div', { className: 'flower-controls' }, [
        el('div', { className: 'stepper' }, [minusBtn, qtyInp, plusBtn]),
        el('div', { className: 'burst-group' }, [
          el('button', { className: 'burst-btn', 'aria-label': `${fl.name} — 5 dona qoʻshish`, disabled: isOos, text: '+5', onClick: () => adjustFlower(fl.id, 5) }),
          el('button', { className: 'burst-btn', 'aria-label': `${fl.name} — 10 dona qoʻshish`, disabled: isOos, text: '+10', onClick: () => adjustFlower(fl.id, 10) }),
        ]),
      ]),
    ]);

    refs.flowerCards.set(fl.id, { card, flower: fl, minusBtn, qtyInp });
    refs.flowerGrid.appendChild(card);
  }
}

function updateFlowerCardsInPlace() {
  for (const [id, entry] of refs.flowerCards.entries()) {
    const qty = Number(state.draft.items[id]) || 0;
    entry.card.classList.toggle('is-selected', qty > 0);
    entry.minusBtn.disabled = qty <= 0;
    if (document.activeElement !== entry.qtyInp) entry.qtyInp.value = String(qty);
  }
}

function syncPresetSelections() {
  for (const [id, entry] of refs.presetCards.entries()) {
    const active = state.lastPresetId === id;
    entry.card.classList.toggle('is-active', active);
    entry.card.setAttribute('aria-pressed', String(active));
  }
}

// --- Build Style Panel (Wrapping Papers / 3D Vases / Ribbons / Extras) ---
function rebuildStylePanel() {
  refs.panelStyle.innerHTML = '';

  refs.stylePaperSeg = el('button', {
    className: 'seg-btn',
    text: 'Gul qogʻozi va lenta',
    onClick: () => updateDraft({ presentationMode: 'paper' }, { refreshStyle: true, refreshReceipt: true, instantPreview: true, immediateSave: true }),
  });
  refs.styleVaseSeg = el('button', {
    className: 'seg-btn',
    text: '3D Guldon (Vaza)',
    onClick: () => updateDraft({ presentationMode: 'vase' }, { refreshStyle: true, refreshReceipt: true, instantPreview: true, immediateSave: true }),
  });
  refs.panelStyle.appendChild(el('div', { className: 'section-block' }, [
    el('h2', { className: 'section-title', style: { marginBottom: '9px' }, text: 'Taqdimot usuli' }),
    el('div', { className: 'segmented', role: 'group', 'aria-label': 'Taqdimot usuli' }, [refs.stylePaperSeg, refs.styleVaseSeg]),
  ]));

  // Vase section
  refs.vaseCards = new Map();
  const vGrid = el('div', { className: 'option-grid' });
  for (const v of state.catalog.vases) {
    const card = el('button', {
      className: 'option-card',
      onClick: () => updateDraft({ vaseId: v.id }, { refreshStyle: true, refreshReceipt: true, instantPreview: true }),
    }, [
      el('div', { className: 'vase-swatch-wrap' }, [
        el('img', { src: getVaseThumbUrl(v), alt: '', loading: 'lazy', decoding: 'async' }),
      ]),
      el('div', { className: 'option-name', text: v.name }),
      el('div', { className: 'option-sub', text: v.subtitle }),
      el('div', { className: 'option-price tabular', text: formatUZS(v.price) }),
    ]);
    refs.vaseCards.set(v.id, card);
    vGrid.appendChild(card);
  }
  refs.vaseSection = el('div', { className: 'section-block' }, [
    el('div', { className: 'section-head' }, [
      el('h2', { className: 'section-title', text: 'Trenddagi 3D guldonlar' }),
      el('span', { className: 'section-sub', text: 'Buxoro sopol & shisha' }),
    ]),
    vGrid,
  ]);

  // Paper section
  refs.paperCards = new Map();
  const pGrid = el('div', { className: 'option-grid' });
  for (const p of state.catalog.papers) {
    const card = el('button', {
      className: 'option-card',
      onClick: () => updateDraft({ paperId: p.id }, { refreshStyle: true, refreshReceipt: true, instantPreview: true }),
    }, [
      el('div', { className: 'paper-swatch', style: { background: `linear-gradient(135deg, ${p.light} 0%, ${p.mid} 45%, ${p.deep} 100%)` } }),
      el('div', { className: 'option-name', text: p.name }),
      el('div', { className: 'option-sub', text: p.subtitle }),
      el('div', { className: 'option-price tabular', text: p.price === 0 ? 'Bepul' : `+${formatUZS(p.price)}` }),
    ]);
    refs.paperCards.set(p.id, card);
    pGrid.appendChild(card);
  }
  refs.ribbonColorBtns = new Map();
  const ribRow = el('div', { className: 'ribbon-row', role: 'group', 'aria-label': 'Lenta rangi', style: { marginBottom: '10px' } });
  for (const rc of RIBBON_COLORS) {
    const b = el('button', {
      className: 'swatch-dot-btn',
      onClick: () => updateDraft({ ribbonColorId: rc.id }, { refreshStyle: true, refreshReceipt: true, instantPreview: true }),
    }, [
      el('span', { className: 'swatch-dot', style: { background: `linear-gradient(135deg, ${rc.sheen}, ${rc.base})` } }),
      el('span', { text: rc.name }),
    ]);
    refs.ribbonColorBtns.set(rc.id, b);
    ribRow.appendChild(b);
  }
  refs.ribbonStyleBtns = new Map();
  const ribStyleRow = el('div', { className: 'segmented is-3', role: 'group', 'aria-label': 'Bant uslubi' });
  for (const rs of RIBBON_STYLES) {
    const b = el('button', {
      className: 'seg-btn',
      text: rs.price ? `${rs.name} (+${rs.price / 1000}k)` : rs.name,
      onClick: () => updateDraft({ ribbonStyleId: rs.id }, { refreshStyle: true, refreshReceipt: true, instantPreview: true }),
    });
    refs.ribbonStyleBtns.set(rs.id, b);
    ribStyleRow.appendChild(b);
  }
  refs.paperSection = el('div', {}, [
    el('div', { className: 'section-block' }, [
      el('div', { className: 'section-head' }, [
        el('h2', { className: 'section-title', text: 'Gul qogʻozini tanlang' }),
        el('span', { className: 'section-sub', text: 'Maketda koʻrinadi' }),
      ]),
      pGrid,
    ]),
    el('div', { className: 'section-block' }, [
      el('h2', { className: 'section-title', style: { marginBottom: '9px' }, text: 'Atlas lenta va bant' }),
      ribRow,
      ribStyleRow,
    ]),
  ]);

  // Extras
  refs.extraRows = new Map();
  const eList = el('div', { className: 'extras-list' });
  for (const ex of EXTRAS) {
    const check = el('span', { className: 'extra-check' });
    const priceTag = el('span', { className: 'tabular', style: { fontWeight: '700', fontSize: '0.8rem', whiteSpace: 'nowrap' } });
    const row = el('button', {
      className: 'extra-row',
      role: 'checkbox',
      onClick: () => {
        const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
        if (ex.freeAtStems !== null && totals.totalStems >= ex.freeAtStems) return;
        const next = new Set(state.draft.extraIds);
        if (next.has(ex.id)) next.delete(ex.id);
        else next.add(ex.id);
        updateDraft({ extraIds: Array.from(next) }, { refreshStyle: true, refreshReceipt: true, refreshPreview: false });
        refs.cardNoteWrap.hidden = !next.has('greeting_card');
      },
    }, [
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: '0' } }, [
        check,
        el('div', { style: { minWidth: '0' } }, [
          el('div', { style: { fontWeight: '600', fontSize: '0.88rem' }, text: ex.name }),
          el('div', { style: { fontSize: '0.72rem', color: 'var(--color-text-muted)' }, text: ex.description }),
        ]),
      ]),
      priceTag,
    ]);
    refs.extraRows.set(ex.id, { row, check, priceTag, extra: ex });
    eList.appendChild(row);
  }

  refs.panelStyle.append(refs.vaseSection, refs.paperSection, el('div', { className: 'section-block' }, [
    el('div', { className: 'section-head' }, [
      el('h2', { className: 'section-title', text: 'Qoʻshimcha sovgʻalar' }),
      el('span', { className: 'section-sub', text: '50+ donada ozuqa bepul' }),
    ]),
    eList,
  ]));
}

function syncStyleSelections() {
  const isVase = state.draft.presentationMode === 'vase';
  refs.stylePaperSeg.classList.toggle('is-active', !isVase);
  refs.styleVaseSeg.classList.toggle('is-active', isVase);
  refs.vaseSection.hidden = !isVase;
  refs.paperSection.hidden = isVase;
  refs.modePaperBtn.classList.toggle('is-active', !isVase);
  refs.modeVaseBtn.classList.toggle('is-active', isVase);
  refs.tabBtns.style.labelSpan.textContent = isVase ? 'Guldon' : 'Qogʻoz';

  for (const [id, c] of refs.vaseCards.entries()) c.classList.toggle('is-active', state.draft.vaseId === id);
  for (const [id, c] of refs.paperCards.entries()) c.classList.toggle('is-active', state.draft.paperId === id);
  for (const [id, b] of refs.ribbonColorBtns.entries()) b.classList.toggle('is-active', state.draft.ribbonColorId === id);
  for (const [id, b] of refs.ribbonStyleBtns.entries()) b.classList.toggle('is-active', state.draft.ribbonStyleId === id);
}

// --- Build Order Panel ONCE (preserves focus while typing!) ---
function buildOrderPanel() {
  refs.panelOrder.innerHTML = '';
  refs.receiptCard = el('div', { className: 'receipt-card' });
  refs.freeDeliveryHint = el('div', { className: 'smart-banner is-gold', hidden: true });
  refs.panelOrder.appendChild(el('div', { className: 'section-block' }, [
    el('h2', { className: 'section-title', style: { marginBottom: '9px' }, text: 'Buyurtma tarkibi' }),
    refs.receiptCard,
    refs.freeDeliveryHint,
  ]));

  const c = state.draft.customer;
  const updCust = (patch) => {
    state.draft = { ...state.draft, customer: { ...state.draft.customer, ...patch } };
    scheduleSaveDraft();
  };

  refs.delBtn = el('button', {
    className: 'seg-btn',
    text: 'Yetkazib berish',
    onClick: () => {
      updateDraft({ deliveryMethod: 'delivery' }, { refreshReceipt: true, refreshPreview: false });
      syncDeliveryModeUI();
    },
  });
  refs.pickBtn = el('button', {
    className: 'seg-btn',
    text: 'Oʻzim olib ketaman',
    onClick: () => {
      updateDraft({ deliveryMethod: 'pickup' }, { refreshReceipt: true, refreshPreview: false });
      syncDeliveryModeUI();
    },
  });

  refs.errName = el('span', { id: 'err-name', className: 'field-error', role: 'alert', hidden: true });
  refs.errPhone = el('span', { id: 'err-phone', className: 'field-error', role: 'alert', hidden: true });
  refs.errAddr = el('span', { id: 'err-addr', className: 'field-error', role: 'alert', hidden: true });

  refs.inputName = el('input', {
    id: 'cust-name', type: 'text', placeholder: 'Masalan: Aziza', maxlength: '80', value: c.name,
    onInput: (e) => { updCust({ name: e.target.value }); refs.errName.hidden = true; },
  });
  refs.inputPhone = el('input', {
    id: 'cust-phone', type: 'tel', inputmode: 'tel', placeholder: '+998 90 123 45 67', value: c.phone,
    onInput: (e) => {
      const f = formatUzPhone(e.target.value);
      e.target.value = f;
      updCust({ phone: f });
      refs.errPhone.hidden = true;
    },
  });
  refs.inputDistrict = el('select', {
    id: 'cust-district',
    onChange: (e) => {
      updCust({ districtId: e.target.value });
      renderReceiptAndTotals();
      updateLiveMetrics();
    },
  }, BUKHARA_DISTRICTS.map((d) => el('option', {
    value: d.id,
    selected: c.districtId === d.id,
    text: `${d.label} (${formatUZS(d.fee)})`,
  })));
  refs.inputAddr = el('input', {
    id: 'cust-addr', type: 'text', placeholder: 'Koʻcha, uy, xonadon, moʻljal', maxlength: '220', value: c.address,
    onInput: (e) => { updCust({ address: e.target.value }); refs.errAddr.hidden = true; },
  });
  refs.deliveryFields = el('div', {}, [
    el('div', { className: 'field' }, [el('label', { for: 'cust-district', text: 'Tuman / shahar (Buxoro viloyati)' }), refs.inputDistrict]),
    el('div', { className: 'field' }, [el('label', { for: 'cust-addr', text: 'Aniq manzil va moʻljal *' }), refs.inputAddr, refs.errAddr]),
  ]);
  refs.pickupBanner = el('div', { className: 'smart-banner', hidden: true, text: `Manzil: ${state.settings.address} · ${state.settings.workHours}` });

  refs.inputNote = el('textarea', {
    id: 'card-note', maxlength: '240', placeholder: 'Iliq tilaklaringizni yozing...', text: state.draft.cardNote,
    onInput: (e) => { state.draft.cardNote = e.target.value; scheduleSaveDraft(); },
  });
  refs.cardNoteWrap = el('div', { className: 'field', hidden: !state.draft.extraIds.includes('greeting_card') }, [
    el('label', { for: 'card-note', text: 'Tabriknoma otkritkasi matni' }),
    refs.inputNote,
  ]);

  refs.payBtns = new Map();
  const payRow = el('div', { className: 'segmented is-3', style: { marginBottom: '0' } });
  [['naqd', 'Naqd'], ['click', 'Click'], ['payme', 'Payme']].forEach(([id, lbl]) => {
    const b = el('button', {
      type: 'button',
      className: 'seg-btn',
      text: lbl,
      onClick: () => {
        state.draft.paymentMethod = id;
        scheduleSaveDraft();
        syncPaymentUI();
      },
    });
    refs.payBtns.set(id, b);
    payRow.appendChild(b);
  });

  refs.panelOrder.appendChild(el('div', { className: 'section-block' }, [
    el('h2', { className: 'section-title', style: { marginBottom: '9px' }, text: 'Yetkazib berish maʼlumotlari' }),
    el('div', { className: 'segmented', role: 'group', 'aria-label': 'Yetkazib berish turi' }, [refs.delBtn, refs.pickBtn]),
    el('div', { className: 'field' }, [el('label', { for: 'cust-name', text: 'Ismingiz *' }), refs.inputName, refs.errName]),
    el('div', { className: 'field' }, [el('label', { for: 'cust-phone', text: 'Telefon raqamingiz *' }), refs.inputPhone, refs.errPhone]),
    refs.deliveryFields,
    refs.pickupBanner,
    el('div', { className: 'field-grid-2' }, [
      el('div', { className: 'field' }, [
        el('label', { for: 'cust-date', text: 'Sana' }),
        el('input', { id: 'cust-date', type: 'date', value: c.deliveryDate, onChange: (e) => updCust({ deliveryDate: e.target.value }) }),
      ]),
      el('div', { className: 'field' }, [
        el('label', { for: 'cust-slot', text: 'Vaqt oraligʻi' }),
        el('select', { id: 'cust-slot', onChange: (e) => updCust({ timeSlot: e.target.value }) },
          TIME_SLOTS.map((ts) => el('option', { value: ts, selected: c.timeSlot === ts, text: ts }))),
      ]),
    ]),
    refs.cardNoteWrap,
    el('fieldset', { className: 'field', style: { border: 'none', padding: '0', margin: '0' } }, [
      el('legend', { style: { fontSize: '0.78rem', fontWeight: '600', color: 'var(--color-text-secondary)', marginBottom: '6px' }, text: 'Toʻlov turi' }),
      payRow,
    ]),
  ]));

  syncDeliveryModeUI();
  syncPaymentUI();
}

function syncDeliveryModeUI() {
  const isPickup = state.draft.deliveryMethod === 'pickup';
  refs.delBtn.classList.toggle('is-active', !isPickup);
  refs.pickBtn.classList.toggle('is-active', isPickup);
  refs.deliveryFields.hidden = isPickup;
  refs.pickupBanner.hidden = !isPickup;
}

function syncPaymentUI() {
  for (const [id, b] of refs.payBtns.entries()) b.classList.toggle('is-active', state.draft.paymentMethod === id);
}

function renderReceiptAndTotals() {
  const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
  refs.receiptCard.innerHTML = '';

  if (totals.isEmpty) {
    refs.receiptCard.appendChild(el('div', { style: { textAlign: 'center', padding: '12px', color: 'var(--color-text-muted)' }, text: 'Avval gullarni tanlang.' }));
    refs.freeDeliveryHint.hidden = true;
    return;
  }

  for (const line of totals.flowerLines) {
    refs.receiptCard.appendChild(el('div', { className: 'receipt-line' }, [
      el('span', { text: `${line.name} × ${line.qty}` }),
      el('span', { className: 'tabular', text: formatUZS(line.lineTotal) }),
    ]));
  }
  if (totals.presentationMode === 'vase') {
    refs.receiptCard.appendChild(el('div', { className: 'receipt-line' }, [
      el('span', { text: `3D Guldon: ${totals.vase.name}` }),
      el('span', { className: 'tabular', text: formatUZS(totals.vasePrice) }),
    ]));
  } else {
    refs.receiptCard.appendChild(el('div', { className: 'receipt-line' }, [
      el('span', { text: `Oʻram: ${totals.paper.name}` }),
      el('span', { className: 'tabular', text: totals.paperPrice === 0 ? 'Bepul' : formatUZS(totals.paperPrice) }),
    ]));
    refs.receiptCard.appendChild(el('div', { className: 'receipt-line' }, [
      el('span', { text: `Lenta: ${totals.ribbonColor.name} (${totals.ribbonStyle.name})` }),
      el('span', { className: 'tabular', text: totals.ribbonPrice === 0 ? 'Bepul' : formatUZS(totals.ribbonPrice) }),
    ]));
  }
  for (const ex of totals.extrasBreakdown) {
    refs.receiptCard.appendChild(el('div', { className: 'receipt-line' }, [
      el('span', { text: ex.name }),
      el('span', { className: 'tabular', text: ex.isAutoGift ? 'Bepul (50+)' : formatUZS(ex.effectivePrice) }),
    ]));
  }
  if (totals.discountAmount > 0) {
    refs.receiptCard.appendChild(el('div', { className: 'receipt-line is-discount' }, [
      el('span', { text: `Hajm chegirmasi (${totals.discountTier.badge})` }),
      el('span', { className: 'tabular', text: `−${formatUZS(totals.discountAmount)}` }),
    ]));
  }
  refs.receiptCard.appendChild(el('div', { className: 'receipt-line' }, [
    el('span', { text: totals.deliveryMethod === 'pickup' ? 'Olib ketish (Buxoro)' : `Yetkazish (${totals.district.label})` }),
    el('span', { className: 'tabular', text: totals.deliveryFee === 0 ? 'Bepul' : formatUZS(totals.deliveryFee) }),
  ]));
  refs.receiptCard.appendChild(el('div', { className: 'receipt-line is-total' }, [
    el('span', { text: 'Jami toʻlov' }),
    el('span', { className: 'tabular', text: formatUZS(totals.total) }),
  ]));

  if (totals.amountToFreeDelivery > 0) {
    refs.freeDeliveryHint.hidden = false;
    refs.freeDeliveryHint.textContent = `Bepul yetkazishgacha (Buxoro sh.) yana ${formatUZS(totals.amountToFreeDelivery)}`;
  } else {
    refs.freeDeliveryHint.hidden = true;
  }
}

// Fast in-place numeric & banner updater (< 0.2ms!)
function updateLiveMetrics() {
  const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);

  // Target chips active states
  for (const [val, chip] of refs.targetChips.entries()) {
    chip.classList.toggle('is-active', state.draft.targetSize === val);
  }

  // Progress bar
  const maxT = totals.targetSize || Math.max(51, totals.totalStems);
  const pct = totals.targetSize ? Math.min(100, Math.round((totals.totalStems / totals.targetSize) * 100)) : Math.min(100, totals.totalStems * 2);
  refs.progressTitle.textContent = totals.targetSize ? `${totals.totalStems} / ${totals.targetSize} dona` : `${totals.totalStems} dona gul`;
  refs.progressTrack.setAttribute('aria-valuemax', String(maxT));
  refs.progressTrack.setAttribute('aria-valuenow', String(totals.totalStems));
  refs.progressFill.style.width = `${pct}%`;

  refs.progressMeta.className = 'progress-meta';
  refs.progressFill.className = 'progress-fill';
  if (totals.isTargetMatched) {
    refs.progressMeta.textContent = `Ideal hajm ✓ ${totals.discountTier ? totals.discountTier.badge : ''}`;
    refs.progressMeta.classList.add('is-done');
    refs.progressFill.classList.add('is-done');
  } else if (totals.isOverTarget) {
    refs.progressMeta.textContent = `+${Math.abs(totals.targetRemaining)} ortiqcha`;
    refs.progressMeta.classList.add('is-over');
    refs.progressFill.classList.add('is-over');
  } else if (totals.targetSize && totals.targetRemaining > 0) {
    refs.progressMeta.textContent = `Yana ${totals.targetRemaining} ta`;
  } else {
    refs.progressMeta.textContent = totals.discountTier ? `${totals.discountTier.badge} chegirma` : 'Erkin hajm';
  }

  // Smart helper banners
  refs.smartBanners.innerHTML = '';
  if (state.draft.targetSize === 50) {
    refs.smartBanners.appendChild(el('div', { className: 'smart-banner is-gold' }, [
      el('span', { text: 'Bayram uchun odatda 51 dona (toq son) tavsiya etiladi.' }),
      el('button', { className: 'btn-mini', text: '51 qilish', onClick: () => updateDraft({ targetSize: 51 }, { refreshReceipt: true }) }),
    ]));
  }
  if (totals.targetSize && totals.targetRemaining > 0 && totals.totalStems > 0) {
    refs.smartBanners.appendChild(el('div', { className: 'smart-banner' }, [
      el('span', { text: `Maqsadga yana ${totals.targetRemaining} dona gul kerak.` }),
      el('button', { className: 'btn-mini', text: `Qolgan ${totals.targetRemaining} tani toʻldirish`, onClick: fillToTarget }),
    ]));
  }
  if (totals.isOverTarget) {
    refs.smartBanners.appendChild(el('div', { className: 'smart-banner is-warn' }, [
      el('span', { text: `Maqsaddan +${Math.abs(totals.targetRemaining)} dona koʻp.` }),
      el('div', { className: 'banner-actions' }, [
        el('button', { className: 'btn-mini is-outline', text: `${totals.targetSize} ga moslash`, onClick: trimToTarget }),
        el('button', { className: 'btn-mini', text: `Maqsadni ${totals.totalStems} qilish`, onClick: () => updateDraft({ targetSize: totals.totalStems }, { refreshReceipt: true }) }),
      ]),
    ]));
  }

  // Sync extra checkboxes (auto-free floral food at 50+)
  const selExtras = new Set(state.draft.extraIds);
  for (const [id, item] of refs.extraRows.entries()) {
    const autoFree = item.extra.freeAtStems !== null && totals.totalStems >= item.extra.freeAtStems;
    const isOn = autoFree || selExtras.has(id);
    item.row.classList.toggle('is-free', autoFree);
    item.row.classList.toggle('is-active', !autoFree && isOn);
    item.row.setAttribute('aria-checked', String(isOn));
    item.check.innerHTML = isOn ? ICONS.check : '';
    item.priceTag.textContent = autoFree ? 'BEPUL sovgʻa' : `+${formatUZS(item.extra.price)}`;
    item.priceTag.style.color = autoFree ? 'var(--color-success)' : 'var(--color-gold-text)';
  }

  // Bottom dock
  refs.tabCountEl.hidden = totals.totalStems <= 0;
  refs.tabCountEl.textContent = String(totals.totalStems);
  refs.dockStems.textContent = totals.isEmpty
    ? 'Gullar tanlanmagan'
    : `${totals.totalStems} dona · ${totals.presentationMode === 'vase' ? totals.vase.name : totals.paper.name}`;
  refs.dockPrice.textContent = totals.isEmpty ? formatUZS(0) : formatUZS(totals.total);
  refs.dockCta.disabled = totals.isEmpty || state.isSubmitting;
  refs.dockSpinner.hidden = !state.isSubmitting;
  refs.dockCtaText.textContent = state.isSubmitting
    ? 'Yuborilmoqda...'
    : state.tab === 'flowers'
      ? (state.draft.presentationMode === 'vase' ? 'Guldon →' : 'Qogʻoz →')
      : state.tab === 'style'
        ? 'Buyurtma →'
        : 'Buyurtma berish';

  // Desktop legend
  refs.desktopLegend.innerHTML = '';
  for (const line of totals.flowerLines) {
    refs.desktopLegend.appendChild(el('button', {
      className: 'legend-chip',
      'aria-label': `${line.name} 1 dona olib tashlash`,
      onClick: () => adjustFlower(line.id, -1),
    }, [
      el('span', { className: 'legend-dot', style: { background: line.color } }),
      el('span', { text: `${line.name} ×${line.qty}` }),
    ]));
  }
}

// Instant 0ms tab switcher (zero DOM rebuild, zero jump!)
function setTab(tabId, skipScroll = false) {
  state.tab = tabId;
  refs.panelFlowers.hidden = tabId !== 'flowers';
  refs.panelStyle.hidden = tabId !== 'style';
  refs.panelOrder.hidden = tabId !== 'order';

  for (const [id, entry] of Object.entries(refs.tabBtns)) {
    const active = id === tabId;
    entry.btn.classList.toggle('is-active', active);
    entry.btn.setAttribute('aria-selected', String(active));
    entry.btn.setAttribute('tabindex', active ? '0' : '-1');
  }
  if (tabId === 'order') renderReceiptAndTotals();
  updateLiveMetrics();

  if (!skipScroll) {
    if (window.innerWidth >= 920) refs.configPane.scrollTop = 0;
    else window.scrollTo(0, 0);
  }
}

function setRoute(route, skipHash = false) {
  state.route = route === 'admin' ? 'admin' : 'store';
  if (!skipHash) window.location.hash = state.route === 'admin' ? '#/admin' : '';

  const isAdmin = state.route === 'admin';
  refs.storeShell.hidden = isAdmin;
  refs.bottomDock.hidden = isAdmin;
  refs.resetBtn.hidden = isAdmin;
  refs.adminShell.hidden = !isAdmin;
  refs.adminToggleBtn.classList.toggle('is-active', isAdmin);
  refs.adminToggleBtn.innerHTML = isAdmin ? ICONS.back : ICONS.lock;
  refs.adminToggleBtn.setAttribute('aria-label', isAdmin ? 'Doʻkonga qaytish' : 'Admin panelni ochish');

  if (isAdmin) adminCtrl.render(refs.adminShell);
  window.scrollTo(0, 0);
}

function onPrimaryCta() {
  const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
  if (totals.isEmpty) { showToast('Avval kamida 1 dona gul tanlang'); return; }
  if (state.tab === 'flowers') setTab('style');
  else if (state.tab === 'style') setTab('order');
  else handleSubmitOrder();
}

async function handleSubmitOrder() {
  if (state.isSubmitting) return;
  const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
  const errors = validateOrderForm(state.draft, totals);
  refs.errName.hidden = !errors.name;
  refs.errName.textContent = errors.name || '';
  refs.errPhone.hidden = !errors.phone;
  refs.errPhone.textContent = errors.phone || '';
  refs.errAddr.hidden = !errors.address;
  refs.errAddr.textContent = errors.address || '';

  if (Object.keys(errors).length > 0) {
    const firstId = errors.name ? 'cust-name' : errors.phone ? 'cust-phone' : 'cust-addr';
    document.getElementById(firstId)?.focus();
    showToast(Object.values(errors)[0]);
    return;
  }

  state.isSubmitting = true;
  updateLiveMetrics();
  try {
    const orderId = generateOrderId();
    const svgMarkup = buildMainSvgMarkup('rcpt', true);
    const summaryText = formatOrderMessage(state.draft, totals, orderId, state.settings);

    let pngBlob = null;
    try {
      pngBlob = await renderBouquetPngBlob(svgMarkup, totals, orderId, state.settings);
    } catch { /* fallback without image */ }

    const tgResult = await submitOrderToBackend({
      orderId, summaryText, draft: state.draft, totals, pngBlob, tgConfig: loadTelegramConfig(),
    });
    const { record, orders } = appendOrder(state.draft, summaryText, state.catalog, state.settings, tgResult.sent, orderId);
    state.orders = orders;

    openModal({
      type: 'receipt',
      order: record,
      totals,
      summary: formatOrderMessage(state.draft, totals, record.id, state.settings),
      tgSent: tgResult.sent,
      svg: svgMarkup,
    });
  } finally {
    state.isSubmitting = false;
    updateLiveMetrics();
  }
}

function openModal(data) {
  lastFocusedBeforeModal = document.activeElement;
  state.modal = data;
  appRoot.inert = true;
  document.body.style.overflow = 'hidden';
  renderModal();
}

function closeModal() {
  state.modal = null;
  appRoot.inert = false;
  document.body.style.overflow = '';
  document.getElementById('modal-layer')?.remove();
  lastFocusedBeforeModal?.focus?.();
}

function renderModal() {
  document.getElementById('modal-layer')?.remove();
  if (!state.modal) return;

  const layer = el('div', {
    id: 'modal-layer',
    className: 'modal-backdrop',
    onClick: (e) => { if (e.target === layer) closeModal(); },
  });

  if (state.modal.type === 'zoom') {
    const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
    const closeBtn = el('button', { className: 'icon-btn', 'aria-label': 'Yopish', trustedSvg: ICONS.close, onClick: closeModal });
    const imgEl = el('img', { src: activeMainBlobUrl || svgToDataUrl(buildMainSvgMarkup('zoom')), alt: `${totals.totalStems} dona guldasta maketi` });
    const sheet = el('div', { className: 'modal-sheet is-fullscreen', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'modal-title' }, [
      el('div', { className: 'modal-head' }, [
        el('h2', { id: 'modal-title', className: 'modal-title', text: `${totals.totalStems} dona · ${totals.presentationMode === 'vase' ? totals.vase.name : totals.paper.name}` }),
        closeBtn,
      ]),
      el('div', { className: 'zoom-stage' }, [imgEl]),
      el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' } }, [
        el('button', {
          className: 'btn-secondary',
          text: 'Joylashtirishni oʻzgartirish',
          onClick: () => {
            updateDraft({ seed: (state.draft.seed + 79) % 99999 }, { instantPreview: true });
            imgEl.src = activeMainBlobUrl;
          },
        }),
        el('button', {
          className: 'btn-primary',
          text: 'PNG saqlash',
          onClick: async () => {
            try {
              await downloadBouquetPng(activeMainSvgMarkup || buildMainSvgMarkup('png'), totals, null, state.settings);
              showToast('PNG rasm yuklandi!');
            } catch {
              showToast('Rasmni saqlashda xatolik');
            }
          },
        }),
      ]),
    ]);
    layer.appendChild(sheet);
    setTimeout(() => closeBtn.focus(), 20);
  } else if (state.modal.type === 'receipt') {
    const { order, totals, summary, tgSent, svg } = state.modal;
    const tgUser = (state.settings.telegramUsername || '').replace(/[^a-zA-Z0-9_]/g, '');
    const tgHref = tgUser ? `https://t.me/${tgUser}?text=${encodeURIComponent(summary)}` : `https://t.me/share/url?url=${encodeURIComponent(window.location.href)}&text=${encodeURIComponent(summary)}`;
    const closeBtn = el('button', { className: 'icon-btn', 'aria-label': 'Yopish', trustedSvg: ICONS.close, onClick: closeModal });

    const sheet = el('div', { className: 'modal-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'modal-title' }, [
      el('div', { className: 'modal-head', style: { justifyContent: 'flex-end', marginBottom: '0' } }, [closeBtn]),
      el('div', { style: { textAlign: 'center', marginBottom: '8px' } }, [
        el('div', { className: 'confirm-icon', trustedSvg: '<svg aria-hidden="true" viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg>' }),
        el('h2', { id: 'modal-title', className: 'modal-title', text: 'Buyurtmangiz tayyor!' }),
        el('div', { style: { fontSize: '0.82rem', color: 'var(--color-text-muted)' }, text: `Raqam: #${order.id} · Admin panelga saqlandi` }),
      ]),
      el('div', { className: `smart-banner ${tgSent ? '' : 'is-gold'}`, style: { justifyContent: 'center', textAlign: 'center' }, text: tgSent ? 'Guldasta rasmi va tarkibi Telegram botga yuborildi!' : 'Quyidagi tugma orqali Telegramga yuborishingiz yoki PNG rasmni saqlashingiz mumkin.' }),
      el('pre', { className: 'tg-preview', text: summary }),
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        el('a', { className: 'btn-telegram', href: tgHref, target: '_blank', rel: 'noopener noreferrer', text: 'Telegramga yuborish' }),
        el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } }, [
          el('button', {
            className: 'btn-secondary',
            text: 'Nusxalash',
            onClick: () => navigator.clipboard?.writeText(summary).then(() => showToast('Nusxalandi!')).catch(() => showToast('Matnni belgilab nusxalang')),
          }),
          el('button', {
            className: 'btn-secondary',
            text: 'PNG rasm',
            onClick: async () => {
              try {
                await downloadBouquetPng(svg, totals, order.id, state.settings);
                showToast('PNG rasm yuklandi!');
              } catch {
                showToast('Rasmni saqlashda xatolik');
              }
            },
          }),
        ]),
        el('button', { className: 'btn-mini is-outline', style: { minHeight: '44px' }, text: 'Yopish', onClick: closeModal }),
      ]),
    ]);
    layer.appendChild(sheet);
    setTimeout(() => closeBtn.focus(), 20);
  }

  document.body.appendChild(layer);
}

window.addEventListener('hashchange', () => setRoute(window.location.hash === '#/admin' ? 'admin' : 'store', true));
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.modal) closeModal(); });

buildAppShell();
