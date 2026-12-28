/**
 * Gulzor Atelier (Buxoro) — Mobile-First Custom 3D Bouquet & Vase Builder
 * Features: SVG caching, scroll-collapse hysteresis, ARIA tabs/live regions,
 * modal focus trap/restore, crypto-safe unified Order ID, and prefers-reduced-motion.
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
const prefersReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Persistent caches so thumbnails & presets are generated only once
const flowerThumbCache = new Map();
const vaseThumbCache = new Map();
const presetSvgCache = new Map();

function getCachedFlowerThumb(id) {
  if (!flowerThumbCache.has(id)) flowerThumbCache.set(id, renderFlowerThumbSvg(id, 'card'));
  return flowerThumbCache.get(id);
}

function getCachedVaseThumb(vase) {
  if (!vaseThumbCache.has(vase.id)) vaseThumbCache.set(vase.id, renderVaseThumbSvg(vase, 'vgrid'));
  return vaseThumbCache.get(vase.id);
}

function getCachedPresetSvg(preset, papers, vases) {
  const key = `${preset.id}:${preset.presentationMode}:${preset.paperId}:${preset.vaseId}`;
  if (!presetSvgCache.has(key)) {
    presetSvgCache.set(key, renderGulzorBouquet({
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
    }));
  }
  return presetSvgCache.get(key);
}

// Persistent screen-reader live region
const srLive = el('div', { id: 'sr-live', className: 'sr-only', 'aria-live': 'polite', 'aria-atomic': 'true' });
document.body.appendChild(srLive);

function announce(msg) {
  srLive.textContent = '';
  setTimeout(() => { srLive.textContent = String(msg || ''); }, 30);
}

let state = {
  route: window.location.hash === '#/admin' ? 'admin' : 'store',
  tab: 'flowers',
  category: 'all',
  catalog: null,
  settings: null,
  orders: [],
  draft: null,
  autoOrbit: !prefersReduced,
  isCompactStage: false,
  formErrors: {},
  isSubmitting: false,
  modal: null,
  lastPresetId: 'klassik_51',
};

state.catalog = loadCatalog();
state.settings = loadShopSettings();
state.orders = loadOrders(state.catalog, state.settings);
state.draft = loadDraft(state.catalog);

let undoSnapshot = null;
let toastTimer = null;
let currentToastEl = null;
let shouldPopStage = false;
let tiltState = { rx: 0, ry: 0 };
let lastFocusedBeforeModal = null;
let scrollRaf = 0;

const adminCtrl = createAdminController({
  getState: () => state,
  onStateChange: (patch) => {
    state = { ...state, ...patch };
    render();
  },
  onToast: (msg) => showToast(msg),
  onExit: () => {
    window.location.hash = '';
    state.route = 'store';
    render();
  },
});

window.addEventListener('hashchange', () => {
  state.route = window.location.hash === '#/admin' ? 'admin' : 'store';
  render();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.modal) {
    closeModal();
  }
});

// Scroll-collapse with hysteresis & rAF throttle to prevent mobile bounce/CLS
window.addEventListener('scroll', () => {
  if (scrollRaf || state.route !== 'store' || window.innerWidth >= 960) return;
  scrollRaf = window.requestAnimationFrame(() => {
    scrollRaf = 0;
    const y = window.scrollY;
    if (!state.isCompactStage && y > 150) {
      state.isCompactStage = true;
      document.querySelector('.preview-stage')?.classList.add('is-compact');
    } else if (state.isCompactStage && y < 50) {
      state.isCompactStage = false;
      document.querySelector('.preview-stage')?.classList.remove('is-compact');
    }
  });
}, { passive: true });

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
    toastTimer = setTimeout(() => {
      t.remove();
      currentToastEl = null;
    }, undoFn ? 5000 : 2800);
  };
  t.addEventListener('pointerenter', () => { if (toastTimer) clearTimeout(toastTimer); });
  t.addEventListener('focusin', () => { if (toastTimer) clearTimeout(toastTimer); });
  t.addEventListener('pointerleave', startTimer);
  t.addEventListener('focusout', startTimer);

  document.body.appendChild(t);
  currentToastEl = t;
  announce(message);
  startTimer();
}

function haptic(pattern = 10) {
  try {
    if (navigator.vibrate) navigator.vibrate(pattern);
  } catch { /* ignore */ }
}

function scrollTopSmooth() {
  window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
}

function persistDraft(nextDraft, pop = false) {
  state.draft = saveDraft(nextDraft, state.catalog);
  shouldPopStage = pop;
  render();
}

function adjustFlower(flowerId, delta) {
  const fl = state.catalog.flowers.find((f) => f.id === flowerId);
  if (!fl || (!fl.inStock && delta > 0)) return;
  const cur = Number(state.draft.items[flowerId]) || 0;
  const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
  const maxAllowedAdd = Math.max(0, PRICING_RULES.maxTotalStems - totals.totalStems);
  const actualDelta = delta > 0 ? Math.min(delta, maxAllowedAdd) : delta;
  const nextQty = Math.max(0, Math.min(PRICING_RULES.maxQtyPerFlower, cur + actualDelta));
  if (nextQty === cur) return;

  const items = { ...state.draft.items };
  if (nextQty <= 0) delete items[flowerId];
  else items[flowerId] = nextQty;
  state.lastPresetId = null;
  haptic(delta >= 10 ? [8, 18, 10] : 8);
  persistDraft({ ...state.draft, items }, delta > 0);
  const updated = calculateOrderTotals(state.draft, state.catalog, state.settings);
  announce(`${fl.name}: ${nextQty} dona. Jami ${updated.totalStems} dona, ${formatUZS(updated.total)}`);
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
  let selectedIds = Object.keys(items).filter((id) => items[id] > 0);
  if (selectedIds.length === 0) {
    selectedIds = [state.catalog.flowers.find((f) => f.inStock)?.id || 'qizil'];
  }
  const rem = totals.targetRemaining;
  const per = Math.floor(rem / selectedIds.length);
  let extra = rem - per * selectedIds.length;
  for (const id of selectedIds) {
    items[id] = (items[id] || 0) + per + (extra > 0 ? 1 : 0);
    if (extra > 0) extra--;
  }
  haptic([12, 24, 18]);
  persistDraft({ ...state.draft, items }, true);
  showToast(`${rem} dona gul qoʻshildi!`, () => {
    if (undoSnapshot) persistDraft(undoSnapshot, false);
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
  persistDraft({ ...state.draft, items }, true);
  showToast(`${totals.targetSize} donaga moslandi`, () => {
    if (undoSnapshot) persistDraft(undoSnapshot, false);
  });
}

function attach3DTilt(frameEl) {
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let baseRx = tiltState.rx;
  let baseRy = tiltState.ry;

  const applyTransform = (rx, ry, lightX = 38, lightY = 28) => {
    frameEl.style.transform = `rotateX(${rx.toFixed(1)}deg) rotateY(${ry.toFixed(1)}deg)`;
    frameEl.style.setProperty('--light-x', `${lightX.toFixed(1)}%`);
    frameEl.style.setProperty('--light-y', `${lightY.toFixed(1)}%`);
  };

  frameEl.addEventListener('pointerdown', (e) => {
    if (state.isCompactStage && window.innerWidth < 960) return;
    dragging = true;
    state.autoOrbit = false;
    frameEl.classList.remove('is-auto-orbit');
    startX = e.clientX;
    startY = e.clientY;
    baseRx = tiltState.rx;
    baseRy = tiltState.ry;
    frameEl.setPointerCapture?.(e.pointerId);
  });

  frameEl.addEventListener('pointermove', (e) => {
    if (state.isCompactStage && window.innerWidth < 960) return;
    if (dragging) {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      tiltState.ry = Math.max(-24, Math.min(24, baseRy + dx * 0.16));
      tiltState.rx = Math.max(-14, Math.min(14, baseRx - dy * 0.1));
      applyTransform(tiltState.rx, tiltState.ry, 50 + tiltState.ry * 1.4, 38 - tiltState.rx * 1.6);
    } else if (e.pointerType === 'mouse' && !state.autoOrbit && !prefersReduced) {
      const rect = frameEl.getBoundingClientRect();
      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;
      applyTransform((0.5 - py) * 8, (px - 0.5) * 14, px * 100, py * 100);
    }
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    tiltState = { rx: 0, ry: 0 };
    applyTransform(0, 0, 38, 28);
  };
  frameEl.addEventListener('pointerup', endDrag);
  frameEl.addEventListener('pointercancel', endDrag);
}

function getMainBouquetSvg(idPrefix = 'stage', decorative = false) {
  return renderGulzorBouquet({
    id: idPrefix,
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

function renderTopbar() {
  const isAdmin = state.route === 'admin';
  return el('header', { className: 'topbar' }, [
    el('button', {
      type: 'button',
      className: 'brand-lockup',
      'aria-label': `${state.settings.shopName} bosh sahifa`,
      onClick: () => { window.location.hash = ''; state.route = 'store'; render(); },
    }, [
      el('span', { className: 'brand-name', text: state.settings.shopName.toUpperCase() }),
      el('span', { className: 'brand-sub', text: `${state.settings.city} · Guldasta va 3D guldon` }),
    ]),
    el('div', { className: 'topbar-actions' }, [
      !isAdmin ? el('button', {
        className: 'icon-btn',
        title: 'Boshidan boshlash',
        'aria-label': 'Guldastani tozalash',
        trustedSvg: ICONS.reset,
        onClick: () => {
          undoSnapshot = JSON.parse(JSON.stringify(state.draft));
          state.lastPresetId = null;
          persistDraft({ ...createDefaultDraft(), items: {}, targetSize: 51 }, false);
          showToast('Guldasta tozalandi', () => { if (undoSnapshot) persistDraft(undoSnapshot, false); });
        },
      }) : null,
      el('button', {
        className: `icon-btn ${isAdmin ? 'is-active' : ''}`,
        title: isAdmin ? 'Doʻkonga qaytish' : 'Admin panel',
        'aria-label': isAdmin ? 'Doʻkonga qaytish' : 'Admin panelni ochish',
        trustedSvg: isAdmin ? ICONS.back : ICONS.lock,
        onClick: () => {
          window.location.hash = isAdmin ? '' : '#/admin';
          state.route = isAdmin ? 'store' : 'admin';
          render();
        },
      }),
    ]),
  ]);
}

function renderPreviewStage(totals) {
  const svgMarkup = totals.isEmpty ? '' : getMainBouquetSvg('stage');
  const stage = el('section', { className: `preview-stage ${state.isCompactStage ? 'is-compact' : ''}`, 'aria-label': 'Jonli guldasta maketi' });

  const topBar = el('div', { className: 'stage-top-bar' }, [
    el('div', { className: 'mode-switch', role: 'group', 'aria-label': 'Koʻrinish turi' }, [
      el('button', {
        className: `mode-btn ${state.draft.presentationMode === 'paper' ? 'is-active' : ''}`,
        'aria-pressed': state.draft.presentationMode === 'paper',
        text: 'Qogʻoz oʻram',
        onClick: () => { haptic(8); persistDraft({ ...state.draft, presentationMode: 'paper' }, true); },
      }),
      el('button', {
        className: `mode-btn ${state.draft.presentationMode === 'vase' ? 'is-active' : ''}`,
        'aria-pressed': state.draft.presentationMode === 'vase',
        text: '3D Guldon',
        onClick: () => { haptic(8); persistDraft({ ...state.draft, presentationMode: 'vase' }, true); },
      }),
    ]),
    el('div', { className: 'stage-actions' }, [
      el('button', {
        className: `stage-pill-btn ${state.autoOrbit ? 'is-active' : ''}`,
        title: '3D aylanish',
        'aria-label': '3D aylanishni yoqish yoki oʻchirish',
        'aria-pressed': state.autoOrbit,
        onClick: () => { state.autoOrbit = !state.autoOrbit; render(); },
      }, [el('span', { trustedSvg: ICONS.cube }), el('span', { text: '3D' })]),
      el('button', {
        className: 'stage-pill-btn',
        title: 'Joylashtirishni aralashtirish',
        'aria-label': 'Gullar joylashuvini oʻzgartirish',
        onClick: () => { haptic(12); persistDraft({ ...state.draft, seed: (state.draft.seed + 79) % 99999 }, true); },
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
        'aria-label': 'Maketni PNG rasm qilib saqlash',
        onClick: async () => {
          if (totals.isEmpty) { showToast('Avval kamida 1 dona gul tanlang'); return; }
          try {
            await downloadBouquetPng(getMainBouquetSvg('png'), totals, null, state.settings);
            showToast('Maket rasmi (PNG) yuklandi!');
          } catch {
            showToast('Rasmni saqlashda xatolik');
          }
        },
      }, [el('span', { trustedSvg: ICONS.download })]),
    ]),
  ]);
  stage.appendChild(topBar);

  const viewport = el('div', { className: 'bouquet-viewport' });

  if (totals.isEmpty) {
    viewport.appendChild(el('div', { className: 'empty-stage' }, [
      el('p', { text: 'Guldastangiz maketi shu yerda jonli koʻrinadi' }),
      el('button', {
        className: 'btn-mini',
        text: '51 talik klassikdan boshlash',
        onClick: () => applyPreset(PRESETS[0]),
      }),
    ]));
  } else {
    const frame = el('div', {
      className: `bouquet-3d-frame ${state.autoOrbit ? 'is-auto-orbit' : ''} ${shouldPopStage ? 'is-pop' : ''}`,
      onClick: () => {
        if (state.isCompactStage && window.innerWidth < 960) scrollTopSmooth();
      },
    }, [
      el('div', { className: 'bouquet-svg-wrap', trustedSvg: svgMarkup }),
      el('div', { className: 'bouquet-sheen' }),
    ]);
    shouldPopStage = false;
    attach3DTilt(frame);
    viewport.appendChild(frame);
    viewport.appendChild(el('div', { className: 'drag-hint', text: 'Barmoq yoki sichqoncha bilan 3D burib koʻring' }));
  }

  const maxTarget = totals.targetSize || Math.max(51, totals.totalStems);
  const pct = totals.targetSize ? Math.min(100, Math.round((totals.totalStems / totals.targetSize) * 100)) : Math.min(100, totals.totalStems * 2);
  const progressTitle = totals.targetSize ? `${totals.totalStems} / ${totals.targetSize} dona` : `${totals.totalStems} dona gul`;
  let progressMeta = totals.discountTier ? `${totals.discountTier.badge} chegirma` : 'Erkin hajm';
  let metaCls = '';
  let fillCls = '';
  if (totals.isTargetMatched) {
    progressMeta = `Ideal hajm ✓ ${totals.discountTier ? totals.discountTier.badge : ''}`;
    metaCls = 'is-done';
    fillCls = 'is-done';
  } else if (totals.isOverTarget) {
    progressMeta = `+${Math.abs(totals.targetRemaining)} ortiqcha`;
    metaCls = 'is-over';
    fillCls = 'is-over';
  } else if (totals.targetSize && totals.targetRemaining > 0) {
    progressMeta = `Yana ${totals.targetRemaining} ta`;
  }

  viewport.appendChild(el('div', { className: 'progress-wrap' }, [
    el('div', { className: 'progress-row' }, [
      el('span', { className: 'progress-title tabular', text: progressTitle }),
      el('span', { className: `progress-meta ${metaCls}`, text: progressMeta }),
    ]),
    el('div', {
      className: 'progress-track',
      role: 'progressbar',
      'aria-label': 'Guldasta hajmi',
      'aria-valuemin': '0',
      'aria-valuemax': String(maxTarget),
      'aria-valuenow': String(totals.totalStems),
    }, [
      el('div', { className: `progress-fill ${fillCls}`, style: { width: `${pct}%` } }),
    ]),
  ]));

  viewport.appendChild(el('div', { className: 'compact-actions' }, [
    el('button', {
      className: 'icon-btn',
      'aria-label': 'Toʻliq ekranda koʻrish',
      trustedSvg: ICONS.expand,
      onClick: () => openModal({ type: 'zoom' }),
    }),
  ]));

  stage.appendChild(viewport);

  if (!totals.isEmpty) {
    stage.appendChild(el('div', { className: 'desktop-legend' }, totals.flowerLines.map((line) => el('button', {
      className: 'legend-chip',
      'aria-label': `${line.name} (${line.qty} dona) — 1 dona olib tashlash`,
      onClick: () => adjustFlower(line.id, -1),
    }, [
      el('span', { className: 'legend-dot', style: { background: line.color } }),
      el('span', { text: `${line.name} ×${line.qty}` }),
    ]))));
  }

  return stage;
}

function applyPreset(preset) {
  undoSnapshot = JSON.parse(JSON.stringify(state.draft));
  state.lastPresetId = preset.id;
  haptic([10, 18]);
  persistDraft({
    ...state.draft,
    presentationMode: preset.presentationMode || 'paper',
    targetSize: preset.targetSize,
    items: { ...preset.items },
    paperId: preset.paperId,
    vaseId: preset.vaseId || state.draft.vaseId,
    ribbonColorId: preset.ribbonColorId,
    ribbonStyleId: preset.ribbonStyleId,
    extraIds: [...preset.extraIds],
  }, true);
  showToast(`"${preset.title}" andozasi qoʻllandi`, () => {
    if (undoSnapshot) persistDraft(undoSnapshot, false);
  });
}

function renderFlowersTab(container, totals) {
  const presetBlock = el('div', { className: 'section-block' }, [
    el('div', { className: 'section-head' }, [
      el('h2', { className: 'section-title', text: 'Tayyor andozalar' }),
      el('span', { className: 'section-sub', text: 'Bitta bosishda boshlang' }),
    ]),
  ]);
  const strip = el('div', { className: 'preset-strip' });
  for (const preset of PRESETS) {
    const pSvg = getCachedPresetSvg(preset, state.catalog.papers, state.catalog.vases);
    const pTot = calculateOrderTotals({ ...preset, extraIds: [] }, state.catalog, state.settings);
    strip.appendChild(el('button', {
      className: `preset-card ${state.lastPresetId === preset.id ? 'is-active' : ''}`,
      'aria-pressed': state.lastPresetId === preset.id,
      onClick: () => applyPreset(preset),
    }, [
      el('div', { className: 'preset-thumb', trustedSvg: pSvg }),
      el('div', { className: 'preset-name', text: preset.title }),
      el('div', { className: 'preset-meta tabular', text: `${preset.subtitle} · ${formatUZS(pTot.flowerSubtotal + (preset.presentationMode === 'vase' ? pTot.vasePrice : pTot.paperPrice))}` }),
    ]));
  }
  presetBlock.appendChild(strip);
  container.appendChild(presetBlock);

  const sizeBlock = el('div', { className: 'section-block' }, [
    el('div', { className: 'section-head' }, [
      el('h2', { className: 'section-title', text: 'Guldasta hajmi' }),
      el('span', { className: 'section-sub', text: '50+ donada -8% + sovgʻa' }),
    ]),
  ]);
  const sizeStrip = el('div', { className: 'chip-strip' });
  for (const ts of TARGET_SIZES) {
    const active = state.draft.targetSize === ts.target;
    sizeStrip.appendChild(el('button', {
      className: `chip ${active ? 'is-active' : ''}`,
      'aria-pressed': active,
      onClick: () => { haptic(8); persistDraft({ ...state.draft, targetSize: ts.target }, false); },
    }, [
      el('span', { text: ts.label }),
      ts.badge ? el('span', { className: 'chip-badge', text: ts.badge }) : null,
    ]));
  }
  sizeBlock.appendChild(sizeStrip);

  if (state.draft.targetSize === 50) {
    sizeBlock.appendChild(el('div', { className: 'smart-banner is-gold' }, [
      el('span', { text: 'Oʻzbekistonda bayram uchun odatda 51 dona (toq son) tavsiya etiladi.' }),
      el('button', { className: 'btn-mini', text: '+1 → 51 qilish', onClick: () => persistDraft({ ...state.draft, targetSize: 51 }, false) }),
    ]));
  }
  if (totals.targetSize && totals.targetRemaining > 0 && totals.totalStems > 0) {
    sizeBlock.appendChild(el('div', { className: 'smart-banner' }, [
      el('span', { text: `Maqsadga yetish uchun yana ${totals.targetRemaining} dona gul kerak.` }),
      el('button', { className: 'btn-mini', text: `Qolgan ${totals.targetRemaining} tani toʻldirish`, onClick: fillToTarget }),
    ]));
  }
  if (totals.isOverTarget) {
    sizeBlock.appendChild(el('div', { className: 'smart-banner is-warn' }, [
      el('span', { text: `Tanlangan maqsaddan +${Math.abs(totals.targetRemaining)} dona koʻp.` }),
      el('div', { className: 'banner-actions' }, [
        el('button', { className: 'btn-mini is-outline', text: `${totals.targetSize} ga moslash`, onClick: trimToTarget }),
        el('button', { className: 'btn-mini', text: `Maqsadni ${totals.totalStems} qilish`, onClick: () => persistDraft({ ...state.draft, targetSize: totals.totalStems }, false) }),
      ]),
    ]));
  }
  container.appendChild(sizeBlock);

  const flBlock = el('div', { className: 'section-block' }, [
    el('div', { className: 'section-head' }, [
      el('h2', { className: 'section-title', text: 'Gullarni bitta-bitta tanlang' }),
      el('span', { className: 'section-sub', text: 'Buxoro eng sara navlari' }),
    ]),
  ]);

  const catStrip = el('div', { className: 'chip-strip', style: { marginBottom: '10px' } });
  for (const cat of FLOWER_CATEGORIES) {
    catStrip.appendChild(el('button', {
      className: `chip ${state.category === cat.id ? 'is-active' : ''}`,
      'aria-pressed': state.category === cat.id,
      text: cat.label,
      onClick: () => { state.category = cat.id; render(); },
    }));
  }
  flBlock.appendChild(catStrip);

  const visible = state.category === 'all'
    ? state.catalog.flowers
    : state.catalog.flowers.filter((f) => f.category === state.category);

  const grid = el('div', { className: 'flower-grid' });
  for (const fl of visible) {
    const qty = Number(state.draft.items[fl.id]) || 0;
    const isOos = !fl.inStock;
    const badgeEl = isOos
      ? el('span', { className: 'tag tag-oos', text: 'Tugagan' })
      : fl.badge
        ? el('span', { className: `tag tag-${fl.badgeTone || 'sage'}`, text: fl.badge })
        : null;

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

    grid.appendChild(el('article', { className: `flower-card ${qty > 0 ? 'is-selected' : ''} ${isOos ? 'is-oos' : ''}` }, [
      el('div', { className: 'flower-top' }, [
        el('div', { className: 'flower-thumb', trustedSvg: getCachedFlowerThumb(fl.id) }),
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
        el('div', { className: 'stepper' }, [
          el('button', {
            className: 'step-btn',
            'aria-label': `${fl.name} — 1 dona kamaytirish`,
            disabled: qty <= 0,
            text: '−',
            onClick: () => adjustFlower(fl.id, -1),
          }),
          qtyInp,
          el('button', {
            className: 'step-btn is-plus',
            'aria-label': `${fl.name} — 1 dona qoʻshish`,
            disabled: isOos,
            text: '+',
            onClick: () => adjustFlower(fl.id, 1),
          }),
        ]),
        el('div', { className: 'burst-group' }, [
          el('button', { className: 'burst-btn', 'aria-label': `${fl.name} — 5 dona qoʻshish`, disabled: isOos, text: '+5', onClick: () => adjustFlower(fl.id, 5) }),
          el('button', { className: 'burst-btn', 'aria-label': `${fl.name} — 10 dona qoʻshish`, disabled: isOos, text: '+10', onClick: () => adjustFlower(fl.id, 10) }),
        ]),
      ]),
    ]));
  }
  flBlock.appendChild(grid);
  container.appendChild(flBlock);
}

function renderStyleTab(container, totals) {
  container.appendChild(el('div', { className: 'section-block' }, [
    el('h2', { className: 'section-title', style: { marginBottom: '10px' }, text: 'Taqdimot usuli' }),
    el('div', { className: 'segmented', role: 'group', 'aria-label': 'Taqdimot usuli' }, [
      el('button', {
        className: `seg-btn ${state.draft.presentationMode === 'paper' ? 'is-active' : ''}`,
        'aria-pressed': state.draft.presentationMode === 'paper',
        text: 'Gul qogʻozi va lenta',
        onClick: () => persistDraft({ ...state.draft, presentationMode: 'paper' }, true),
      }),
      el('button', {
        className: `seg-btn ${state.draft.presentationMode === 'vase' ? 'is-active' : ''}`,
        'aria-pressed': state.draft.presentationMode === 'vase',
        text: '3D Guldon (Vaza)',
        onClick: () => persistDraft({ ...state.draft, presentationMode: 'vase' }, true),
      }),
    ]),
  ]));

  if (state.draft.presentationMode === 'vase') {
    const vaseBlock = el('div', { className: 'section-block' }, [
      el('div', { className: 'section-head' }, [
        el('h2', { className: 'section-title', text: 'Trenddagi 3D guldonlar' }),
        el('span', { className: 'section-sub', text: 'Buxoro sopol & shisha' }),
      ]),
    ]);
    const vGrid = el('div', { className: 'option-grid' });
    for (const v of state.catalog.vases) {
      vGrid.appendChild(el('button', {
        className: `option-card ${state.draft.vaseId === v.id ? 'is-active' : ''}`,
        'aria-pressed': state.draft.vaseId === v.id,
        onClick: () => { haptic(8); persistDraft({ ...state.draft, vaseId: v.id }, true); },
      }, [
        el('div', { className: 'vase-swatch-wrap', trustedSvg: getCachedVaseThumb(v) }),
        el('div', { className: 'option-name', text: v.name }),
        el('div', { className: 'option-sub', text: v.subtitle }),
        el('div', { className: 'option-price tabular', text: formatUZS(v.price) }),
      ]));
    }
    vaseBlock.appendChild(vGrid);
    container.appendChild(vaseBlock);
  } else {
    const pBlock = el('div', { className: 'section-block' }, [
      el('div', { className: 'section-head' }, [
        el('h2', { className: 'section-title', text: 'Gul qogʻozini tanlang' }),
        el('span', { className: 'section-sub', text: 'Maketda darhol koʻrinadi' }),
      ]),
    ]);
    const pGrid = el('div', { className: 'option-grid' });
    for (const p of state.catalog.papers) {
      pGrid.appendChild(el('button', {
        className: `option-card ${state.draft.paperId === p.id ? 'is-active' : ''}`,
        'aria-pressed': state.draft.paperId === p.id,
        onClick: () => { haptic(8); persistDraft({ ...state.draft, paperId: p.id }, true); },
      }, [
        el('div', {
          className: 'paper-swatch',
          style: { background: `linear-gradient(135deg, ${p.light} 0%, ${p.mid} 45%, ${p.deep} 100%)` },
        }),
        el('div', { className: 'option-name', text: p.name }),
        el('div', { className: 'option-sub', text: p.subtitle }),
        el('div', { className: 'option-price tabular', text: p.price === 0 ? 'Bepul' : `+${formatUZS(p.price)}` }),
      ]));
    }
    pBlock.appendChild(pGrid);
    container.appendChild(pBlock);

    const rBlock = el('div', { className: 'section-block' }, [
      el('h2', { className: 'section-title', style: { marginBottom: '10px' }, text: 'Atlas lenta va bant' }),
      el('div', { className: 'ribbon-row', role: 'group', 'aria-label': 'Lenta rangi', style: { marginBottom: '12px' } }, RIBBON_COLORS.map((rc) => el('button', {
        className: `swatch-dot-btn ${state.draft.ribbonColorId === rc.id ? 'is-active' : ''}`,
        'aria-pressed': state.draft.ribbonColorId === rc.id,
        onClick: () => { haptic(6); persistDraft({ ...state.draft, ribbonColorId: rc.id }, false); },
      }, [
        el('span', { className: 'swatch-dot', style: { background: `linear-gradient(135deg, ${rc.sheen}, ${rc.base})` } }),
        el('span', { text: rc.name }),
      ]))),
      el('div', { className: 'segmented is-3', role: 'group', 'aria-label': 'Bant uslubi' }, RIBBON_STYLES.map((rs) => el('button', {
        className: `seg-btn ${state.draft.ribbonStyleId === rs.id ? 'is-active' : ''}`,
        'aria-pressed': state.draft.ribbonStyleId === rs.id,
        text: rs.price ? `${rs.name} (+${rs.price / 1000}k)` : rs.name,
        onClick: () => { haptic(6); persistDraft({ ...state.draft, ribbonStyleId: rs.id }, false); },
      }))),
    ]);
    container.appendChild(rBlock);
  }

  const eBlock = el('div', { className: 'section-block' }, [
    el('div', { className: 'section-head' }, [
      el('h2', { className: 'section-title', text: 'Qoʻshimcha sovgʻalar' }),
      el('span', { className: 'section-sub', text: '50+ donada gul ozuqasi bepul' }),
    ]),
  ]);
  const eList = el('div', { className: 'extras-list' });
  const selectedExtras = new Set(state.draft.extraIds);
  for (const ex of EXTRAS) {
    const autoFree = ex.freeAtStems !== null && totals.totalStems >= ex.freeAtStems;
    const isActive = autoFree || selectedExtras.has(ex.id);
    eList.appendChild(el('button', {
      className: `extra-row ${autoFree ? 'is-free' : isActive ? 'is-active' : ''}`,
      role: 'checkbox',
      'aria-checked': isActive,
      'aria-disabled': autoFree,
      onClick: () => {
        if (autoFree) return;
        const next = new Set(state.draft.extraIds);
        if (next.has(ex.id)) next.delete(ex.id);
        else next.add(ex.id);
        persistDraft({ ...state.draft, extraIds: Array.from(next) }, false);
      },
    }, [
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: '0' } }, [
        el('span', { className: 'extra-check', trustedSvg: isActive ? ICONS.check : '' }),
        el('div', { style: { minWidth: '0' } }, [
          el('div', { style: { fontWeight: '600', fontSize: '0.88rem' }, text: ex.name }),
          el('div', { style: { fontSize: '0.72rem', color: 'var(--color-text-muted)' }, text: ex.description }),
        ]),
      ]),
      el('span', {
        className: 'tabular',
        style: { fontWeight: '700', fontSize: '0.8rem', whiteSpace: 'nowrap', color: autoFree ? 'var(--color-success)' : 'var(--color-gold-text)' },
        text: autoFree ? 'BEPUL sovgʻa' : `+${formatUZS(ex.price)}`,
      }),
    ]));
  }
  eBlock.appendChild(eList);
  container.appendChild(eBlock);
}

function renderOrderTab(container, totals) {
  const receipt = el('div', { className: 'section-block' }, [
    el('h2', { className: 'section-title', style: { marginBottom: '10px' }, text: 'Buyurtma tarkibi' }),
  ]);
  const card = el('div', { className: 'receipt-card' });
  if (totals.isEmpty) {
    card.appendChild(el('div', { style: { textAlign: 'center', padding: '14px', color: 'var(--color-text-muted)' }, text: 'Avval gullarni tanlang.' }));
  } else {
    for (const line of totals.flowerLines) {
      card.appendChild(el('div', { className: 'receipt-line' }, [
        el('span', { text: `${line.name} × ${line.qty}` }),
        el('span', { className: 'tabular', text: formatUZS(line.lineTotal) }),
      ]));
    }
    if (totals.presentationMode === 'vase') {
      card.appendChild(el('div', { className: 'receipt-line' }, [
        el('span', { text: `3D Guldon: ${totals.vase.name}` }),
        el('span', { className: 'tabular', text: formatUZS(totals.vasePrice) }),
      ]));
    } else {
      card.appendChild(el('div', { className: 'receipt-line' }, [
        el('span', { text: `Oʻram: ${totals.paper.name}` }),
        el('span', { className: 'tabular', text: totals.paperPrice === 0 ? 'Bepul' : formatUZS(totals.paperPrice) }),
      ]));
      card.appendChild(el('div', { className: 'receipt-line' }, [
        el('span', { text: `Lenta: ${totals.ribbonColor.name} (${totals.ribbonStyle.name})` }),
        el('span', { className: 'tabular', text: totals.ribbonPrice === 0 ? 'Bepul' : formatUZS(totals.ribbonPrice) }),
      ]));
    }
    for (const ex of totals.extrasBreakdown) {
      card.appendChild(el('div', { className: 'receipt-line' }, [
        el('span', { text: ex.name }),
        el('span', { className: 'tabular', text: ex.isAutoGift ? 'Bepul (50+)' : formatUZS(ex.effectivePrice) }),
      ]));
    }
    if (totals.discountAmount > 0) {
      card.appendChild(el('div', { className: 'receipt-line is-discount' }, [
        el('span', { text: `Hajm chegirmasi (${totals.discountTier.badge})` }),
        el('span', { className: 'tabular', text: `−${formatUZS(totals.discountAmount)}` }),
      ]));
    }
    card.appendChild(el('div', { className: 'receipt-line' }, [
      el('span', { text: totals.deliveryMethod === 'pickup' ? 'Olib ketish (Buxoro atelieri)' : `Yetkazish (${totals.district.label})` }),
      el('span', { className: 'tabular', text: totals.deliveryFee === 0 ? 'Bepul' : formatUZS(totals.deliveryFee) }),
    ]));
    card.appendChild(el('div', { className: 'receipt-line is-total' }, [
      el('span', { text: 'Jami toʻlov' }),
      el('span', { className: 'tabular', text: formatUZS(totals.total) }),
    ]));
  }
  receipt.appendChild(card);

  if (totals.amountToFreeDelivery > 0) {
    receipt.appendChild(el('div', { className: 'smart-banner is-gold' }, [
      el('span', { text: `Bepul yetkazishgacha (Buxoro sh.) yana ${formatUZS(totals.amountToFreeDelivery)}` }),
    ]));
  }
  container.appendChild(receipt);

  const formBlock = el('div', { className: 'section-block' }, [
    el('h2', { className: 'section-title', style: { marginBottom: '10px' }, text: 'Yetkazib berish maʼlumotlari' }),
  ]);

  formBlock.appendChild(el('div', { className: 'segmented', role: 'group', 'aria-label': 'Yetkazib berish turi' }, [
    el('button', {
      className: `seg-btn ${state.draft.deliveryMethod === 'delivery' ? 'is-active' : ''}`,
      'aria-pressed': state.draft.deliveryMethod === 'delivery',
      text: 'Yetkazib berish',
      onClick: () => persistDraft({ ...state.draft, deliveryMethod: 'delivery' }, false),
    }),
    el('button', {
      className: `seg-btn ${state.draft.deliveryMethod === 'pickup' ? 'is-active' : ''}`,
      'aria-pressed': state.draft.deliveryMethod === 'pickup',
      text: 'Oʻzim olib ketaman',
      onClick: () => persistDraft({ ...state.draft, deliveryMethod: 'pickup' }, false),
    }),
  ]));

  const c = state.draft.customer;
  const updateCustomer = (patch) => {
    state.draft = saveDraft({ ...state.draft, customer: { ...state.draft.customer, ...patch } }, state.catalog);
  };

  formBlock.appendChild(el('div', { className: 'field' }, [
    el('label', { for: 'cust-name', text: 'Ismingiz *' }),
    el('input', {
      id: 'cust-name', type: 'text', placeholder: 'Masalan: Aziza', maxlength: '80', value: c.name,
      'aria-invalid': state.formErrors.name ? 'true' : undefined,
      'aria-describedby': state.formErrors.name ? 'err-name' : undefined,
      onInput: (e) => updateCustomer({ name: e.target.value }),
    }),
    state.formErrors.name ? el('span', { id: 'err-name', className: 'field-error', role: 'alert', text: state.formErrors.name }) : null,
  ]));

  formBlock.appendChild(el('div', { className: 'field' }, [
    el('label', { for: 'cust-phone', text: 'Telefon raqamingiz *' }),
    el('input', {
      id: 'cust-phone', type: 'tel', inputmode: 'tel', placeholder: '+998 90 123 45 67', value: c.phone,
      'aria-invalid': state.formErrors.phone ? 'true' : undefined,
      'aria-describedby': state.formErrors.phone ? 'err-phone' : undefined,
      onInput: (e) => {
        const formatted = formatUzPhone(e.target.value);
        e.target.value = formatted;
        updateCustomer({ phone: formatted });
      },
    }),
    state.formErrors.phone ? el('span', { id: 'err-phone', className: 'field-error', role: 'alert', text: state.formErrors.phone }) : null,
  ]));

  if (state.draft.deliveryMethod === 'delivery') {
    const distSel = el('select', {
      id: 'cust-district',
      onChange: (e) => persistDraft({ ...state.draft, customer: { ...state.draft.customer, districtId: e.target.value } }, false),
    }, BUKHARA_DISTRICTS.map((d) => el('option', {
      value: d.id,
      selected: c.districtId === d.id,
      text: `${d.label} (${formatUZS(d.fee)})`,
    })));
    formBlock.appendChild(el('div', { className: 'field' }, [
      el('label', { for: 'cust-district', text: 'Tuman / shahar (Buxoro viloyati)' }),
      distSel,
    ]));

    formBlock.appendChild(el('div', { className: 'field' }, [
      el('label', { for: 'cust-addr', text: 'Aniq manzil va moʻljal *' }),
      el('input', {
        id: 'cust-addr', type: 'text', placeholder: 'Koʻcha, uy, xonadon, moʻljal', maxlength: '220', value: c.address,
        'aria-invalid': state.formErrors.address ? 'true' : undefined,
        'aria-describedby': state.formErrors.address ? 'err-addr' : undefined,
        onInput: (e) => updateCustomer({ address: e.target.value }),
      }),
      state.formErrors.address ? el('span', { id: 'err-addr', className: 'field-error', role: 'alert', text: state.formErrors.address }) : null,
    ]));
  } else {
    formBlock.appendChild(el('div', { className: 'smart-banner' }, [
      el('span', { text: `Manzil: ${state.settings.address} · Ish vaqti: ${state.settings.workHours}` }),
    ]));
  }

  formBlock.appendChild(el('div', { className: 'field-grid-2' }, [
    el('div', { className: 'field' }, [
      el('label', { for: 'cust-date', text: 'Sana' }),
      el('input', {
        id: 'cust-date', type: 'date', value: c.deliveryDate,
        onChange: (e) => updateCustomer({ deliveryDate: e.target.value }),
      }),
    ]),
    el('div', { className: 'field' }, [
      el('label', { for: 'cust-slot', text: 'Vaqt oraligʻi' }),
      el('select', {
        id: 'cust-slot',
        onChange: (e) => updateCustomer({ timeSlot: e.target.value }),
      }, TIME_SLOTS.map((ts) => el('option', { value: ts, selected: c.timeSlot === ts, text: ts }))),
    ]),
  ]));

  if (state.draft.extraIds.includes('greeting_card')) {
    formBlock.appendChild(el('div', { className: 'field' }, [
      el('label', { for: 'card-note', text: 'Tabriknoma otkritkasi matni' }),
      el('textarea', {
        id: 'card-note', maxlength: '240', placeholder: 'Iliq tilaklaringizni yozing...',
        text: state.draft.cardNote,
        onInput: (e) => { state.draft = saveDraft({ ...state.draft, cardNote: e.target.value }, state.catalog); },
      }),
    ]));
  }

  formBlock.appendChild(el('fieldset', { className: 'field', style: { border: 'none', padding: '0', margin: '0 0 12px' } }, [
    el('legend', { style: { fontSize: '0.78rem', fontWeight: '600', color: 'var(--color-text-secondary)', marginBottom: '6px' }, text: 'Toʻlov turi' }),
    el('div', { className: 'segmented is-3', style: { marginBottom: '0' } }, [
      ['naqd', 'Naqd'],
      ['click', 'Click'],
      ['payme', 'Payme'],
    ].map(([id, label]) => el('button', {
      type: 'button',
      className: `seg-btn ${state.draft.paymentMethod === id ? 'is-active' : ''}`,
      'aria-pressed': state.draft.paymentMethod === id,
      text: label,
      onClick: () => persistDraft({ ...state.draft, paymentMethod: id }, false),
    }))),
  ]));

  container.appendChild(formBlock);
}

async function handleSubmitOrder() {
  if (state.isSubmitting) return;
  const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
  const errors = validateOrderForm(state.draft, totals);
  state.formErrors = errors;
  if (Object.keys(errors).length > 0) {
    render();
    const firstId = errors.name ? 'cust-name' : errors.phone ? 'cust-phone' : 'cust-addr';
    document.getElementById(firstId)?.focus();
    showToast(Object.values(errors)[0]);
    return;
  }

  state.isSubmitting = true;
  render();
  try {
    const orderId = generateOrderId();
    const svgMarkup = getMainBouquetSvg('rcpt', true);
    const summaryText = formatOrderMessage(state.draft, totals, orderId, state.settings);

    let pngBlob = null;
    try {
      pngBlob = await renderBouquetPngBlob(svgMarkup, totals, orderId, state.settings);
    } catch { /* fallback without image */ }

    const tgConfig = loadTelegramConfig();
    const tgResult = await submitOrderToBackend({
      orderId,
      summaryText,
      draft: state.draft,
      totals,
      pngBlob,
      tgConfig,
    });

    const { record, orders } = appendOrder(state.draft, summaryText, state.catalog, state.settings, tgResult.sent, orderId);
    state.orders = orders;
    haptic([14, 24, 30]);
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
    render();
  }
}

function renderBottomDock(totals) {
  const nextLabel = state.tab === 'flowers'
    ? (state.draft.presentationMode === 'vase' ? 'Guldon tanlash →' : 'Qogʻoz va lenta →')
    : state.tab === 'style'
      ? 'Buyurtmaga oʻtish →'
      : 'Buyurtma berish';

  const onPrimary = () => {
    if (totals.isEmpty) { showToast('Avval kamida 1 dona gul tanlang'); return; }
    if (state.tab === 'flowers') { state.tab = 'style'; render(); scrollTopSmooth(); }
    else if (state.tab === 'style') { state.tab = 'order'; render(); scrollTopSmooth(); }
    else handleSubmitOrder();
  };

  const tabItems = [
    ['flowers', 'Gullar', totals.totalStems > 0 ? String(totals.totalStems) : null],
    ['style', state.draft.presentationMode === 'vase' ? 'Guldon' : 'Qogʻoz', null],
    ['order', 'Buyurtma', null],
  ];

  return el('div', { className: 'bottom-dock' }, [
    el('nav', {
      className: 'step-tabs',
      role: 'tablist',
      'aria-label': 'Bosqichlar',
      onKeydown: (e) => {
        const idx = tabItems.findIndex(([id]) => id === state.tab);
        if (e.key === 'ArrowRight') { state.tab = tabItems[(idx + 1) % 3][0]; render(); document.getElementById(`tab-${state.tab}`)?.focus(); }
        else if (e.key === 'ArrowLeft') { state.tab = tabItems[(idx + 2) % 3][0]; render(); document.getElementById(`tab-${state.tab}`)?.focus(); }
      },
    }, tabItems.map(([id, label, count]) => el('button', {
      id: `tab-${id}`,
      className: `tab-btn ${state.tab === id ? 'is-active' : ''}`,
      role: 'tab',
      'aria-selected': state.tab === id,
      'aria-controls': `panel-${id}`,
      tabindex: state.tab === id ? '0' : '-1',
      onClick: () => { state.tab = id; render(); },
    }, [el('span', { text: label }), count ? el('span', { className: 'tab-count tabular', text: count }) : null]))),
    el('div', { className: 'checkout-bar' }, [
      el('div', { className: 'checkout-summary' }, [
        el('span', {
          className: 'checkout-stems tabular',
          text: totals.isEmpty ? 'Gullar tanlanmagan' : `${totals.totalStems} dona · ${totals.presentationMode === 'vase' ? totals.vase.name : totals.paper.name}`,
        }),
        el('span', { className: 'checkout-price tabular', text: totals.isEmpty ? formatUZS(0) : formatUZS(totals.total) }),
      ]),
      el('button', {
        className: 'btn-primary',
        disabled: totals.isEmpty || state.isSubmitting,
        onClick: onPrimary,
      }, state.isSubmitting ? [el('span', { className: 'spinner' }), el('span', { text: 'Yuborilmoqda...' })] : [el('span', { text: nextLabel })]),
    ]),
  ]);
}

function openModal(modalData) {
  lastFocusedBeforeModal = document.activeElement;
  state.modal = modalData;
  appRoot.inert = true;
  document.body.style.overflow = 'hidden';
  renderModal(true);
}

function closeModal() {
  state.modal = null;
  appRoot.inert = false;
  document.body.style.overflow = '';
  renderModal(false);
  lastFocusedBeforeModal?.focus?.();
}

function renderModal(focusFirst = false) {
  const existing = document.getElementById('modal-layer');
  if (existing) existing.remove();
  if (!state.modal) return;

  const layer = el('div', {
    id: 'modal-layer',
    className: 'modal-backdrop',
    onClick: (e) => { if (e.target === layer) closeModal(); },
  });

  if (state.modal.type === 'zoom') {
    const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
    const svg = getMainBouquetSvg('zoom');
    const zoomFrame = el('div', { className: 'zoom-frame', trustedSvg: svg });
    attach3DTilt(zoomFrame);
    const closeBtn = el('button', { className: 'icon-btn', 'aria-label': 'Yopish', trustedSvg: ICONS.close, onClick: closeModal });

    const sheet = el('div', {
      className: 'modal-sheet is-fullscreen',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'modal-title',
    }, [
      el('div', { className: 'modal-head' }, [
        el('h2', { id: 'modal-title', className: 'modal-title', text: `${totals.totalStems} dona · ${totals.presentationMode === 'vase' ? totals.vase.name : totals.paper.name}` }),
        closeBtn,
      ]),
      el('div', { className: 'zoom-stage' }, [zoomFrame]),
      el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' } }, [
        el('button', {
          className: 'btn-secondary',
          onClick: () => {
            state.draft = saveDraft({ ...state.draft, seed: (state.draft.seed + 79) % 99999 }, state.catalog);
            renderModal(false);
          },
        }, [el('span', { trustedSvg: ICONS.shuffle, style: { width: '16px', height: '16px', display: 'inline-flex' } }), el('span', { text: 'Aralashtirish' })]),
        el('button', {
          className: 'btn-primary',
          onClick: async () => {
            try {
              await downloadBouquetPng(svg, totals, null, state.settings);
              showToast('1080×1350 PNG rasm yuklandi!');
            } catch {
              showToast('Rasmni saqlashda xatolik');
            }
          },
        }, [el('span', { trustedSvg: ICONS.download, style: { width: '16px', height: '16px', display: 'inline-flex' } }), el('span', { text: 'PNG saqlash' })]),
      ]),
    ]);
    layer.appendChild(sheet);
    if (focusFirst) setTimeout(() => closeBtn.focus(), 30);
  } else if (state.modal.type === 'receipt') {
    const { order, totals, summary, tgSent, svg } = state.modal;
    const tgUser = (state.settings.telegramUsername || '').replace(/[^a-zA-Z0-9_]/g, '');
    const tgHref = tgUser ? `https://t.me/${tgUser}?text=${encodeURIComponent(summary)}` : `https://t.me/share/url?url=${encodeURIComponent(window.location.href)}&text=${encodeURIComponent(summary)}`;
    const closeBtn = el('button', { className: 'icon-btn', 'aria-label': 'Yopish', trustedSvg: ICONS.close, onClick: closeModal });

    const sheet = el('div', {
      className: 'modal-sheet',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'modal-title',
    }, [
      el('div', { className: 'modal-head', style: { justifyContent: 'flex-end', marginBottom: '0' } }, [closeBtn]),
      el('div', { style: { textAlign: 'center', marginBottom: '10px' } }, [
        el('div', {
          className: 'confirm-icon',
          trustedSvg: '<svg aria-hidden="true" focusable="false" viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg>',
        }),
        el('h2', { id: 'modal-title', className: 'modal-title', text: 'Buyurtmangiz tayyor!' }),
        el('div', { style: { fontSize: '0.82rem', color: 'var(--color-text-muted)' }, text: `Buyurtma raqami: #${order.id} · Admin panelga saqlandi` }),
      ]),
      el('div', { className: `smart-banner ${tgSent ? '' : 'is-gold'}`, style: { justifyContent: 'center', textAlign: 'center' } }, [
        el('span', {
          text: tgSent
            ? 'Guldasta rasmi va tarkibi Telegram botga avtomatik yuborildi!'
            : 'Bot serveri hali ulanmagan: quyidagi tugmalar orqali Telegramga yuborishingiz yoki PNG rasmni yuklab olishingiz mumkin.',
        }),
      ]),
      el('div', { style: { display: 'flex', justifyContent: 'center', margin: '10px 0' } }, [
        el('div', { style: { width: '140px', background: 'var(--color-canvas)', borderRadius: '12px', padding: '6px', border: '1px solid var(--color-border-subtle)' }, trustedSvg: svg }),
      ]),
      el('pre', { className: 'tg-preview', text: summary }),
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } }, [
        el('a', { className: 'btn-telegram', href: tgHref, target: '_blank', rel: 'noopener noreferrer' }, [
          el('span', { trustedSvg: ICONS.send, style: { width: '16px', height: '16px', display: 'inline-flex' } }),
          el('span', { text: 'Telegramga yuborish' }),
        ]),
        el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } }, [
          el('button', {
            className: 'btn-secondary',
            onClick: () => {
              navigator.clipboard?.writeText(summary).then(() => showToast('Buyurtma matni nusxalandi!')).catch(() => showToast('Matnni belgilab nusxalang'));
            },
          }, [el('span', { trustedSvg: ICONS.copy, style: { width: '15px', height: '15px', display: 'inline-flex' } }), el('span', { text: 'Nusxalash' })]),
          el('button', {
            className: 'btn-secondary',
            onClick: async () => {
              try {
                await downloadBouquetPng(svg, totals, order.id, state.settings);
                showToast('PNG rasm yuklandi!');
              } catch {
                showToast('Rasmni saqlashda xatolik');
              }
            },
          }, [el('span', { trustedSvg: ICONS.download, style: { width: '15px', height: '15px', display: 'inline-flex' } }), el('span', { text: 'PNG rasm' })]),
        ]),
        el('button', { className: 'btn-mini is-outline', style: { minHeight: '44px' }, text: 'Yopish va davom etish', onClick: closeModal }),
      ]),
    ]);
    layer.appendChild(sheet);
    if (focusFirst) setTimeout(() => closeBtn.focus(), 30);
  }

  document.body.appendChild(layer);
}

function render() {
  appRoot.innerHTML = '';
  appRoot.appendChild(renderTopbar());

  if (state.route === 'admin') {
    const adminShell = el('main', { className: 'admin-shell' });
    appRoot.appendChild(adminShell);
    adminCtrl.render(adminShell);
    renderModal(false);
    return;
  }

  appRoot.appendChild(el('h1', { className: 'sr-only', text: `${state.settings.shopName} — ${state.settings.city} guldasta konstruktori` }));

  const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
  const shell = el('main', { className: 'studio-shell' });
  shell.appendChild(renderPreviewStage(totals));

  const pane = el('div', {
    className: 'config-pane',
    role: 'tabpanel',
    id: `panel-${state.tab}`,
    'aria-labelledby': `tab-${state.tab}`,
  });
  if (state.tab === 'flowers') renderFlowersTab(pane, totals);
  else if (state.tab === 'style') renderStyleTab(pane, totals);
  else renderOrderTab(pane, totals);

  pane.appendChild(el('footer', { className: 'studio-footer' }, [
    el('span', { text: `© ${new Date().getFullYear()} ${state.settings.shopName} · ${state.settings.city}` }),
    el('button', {
      className: 'admin-link-btn',
      onClick: () => { window.location.hash = '#/admin'; state.route = 'admin'; render(); },
    }, [el('span', { trustedSvg: ICONS.lock, style: { width: '13px', height: '13px', display: 'inline-flex' } }), el('span', { text: 'Admin panel' })]),
  ]));

  shell.appendChild(pane);
  appRoot.appendChild(shell);
  appRoot.appendChild(renderBottomDock(totals));
  renderModal(false);
}

render();
