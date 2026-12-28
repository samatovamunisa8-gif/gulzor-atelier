/**
 * Gulzor Atelier — Full Admin Panel
 * Tabs:
 *   1. Boshqaruv (KPI Dashboard + Top Flowers Bar Chart + Recent Orders)
 *   2. Buyurtmalar (Search, status filter, full bouquet preview drawer, resend to Telegram, CSV export)
 *   3. Katalog (Edit flower/paper/vase prices & stock availability live)
 *   4. Telegram Bot (Chat ID, Bot Username, test-mode token in sessionStorage, live test send, setup guide)
 *   5. Sozlamalar & Zaxira (Shop info, Bukhara free-delivery threshold, JSON backup, demo orders, PIN reset)
 */

import { ORDER_STATUSES } from '../data/catalog.js';
import { calculateOrderTotals, formatUZS } from '../engine/calculator.js';
import { renderGulzorBouquet } from '../engine/bouquetSvg.js';
import {
  hasAdminPin,
  setAdminPin,
  verifyAdminPin,
  saveOrders,
  saveCatalog,
  resetCatalog,
  saveShopSettings,
  loadTelegramConfig,
  saveTelegramConfig,
  seedDemoOrders,
  exportBackupJson,
} from '../engine/storage.js';
import { formatOrderMessage, renderBouquetPngBlob, sendDirectTelegramTest } from '../engine/formatter.js';
import { el, ICONS, escapeCsvCell } from '../ui/icons.js';

const STATUS_MAP = new Map(ORDER_STATUSES.map((s) => [s.id, s]));

export function createAdminController({ getState, onStateChange, onToast, onExit }) {
  let isUnlocked = false;
  let activeTab = 'dashboard';
  let statusFilter = 'all';
  let searchQuery = '';
  let selectedOrderId = null;

  let failedAttempts = 0;
  let lockoutUntil = 0;

  function renderLogin(root) {
    const firstTime = !hasAdminPin();
    const card = el('div', { className: 'admin-login-card' });
    card.appendChild(el('div', { className: 'login-badge', trustedSvg: ICONS.lock }));
    card.appendChild(el('h1', { className: 'modal-title', text: firstTime ? 'Admin PIN kod oʻrnating' : 'Admin panelga kirish' }));
    card.appendChild(el('p', {
      style: { fontSize: '0.82rem', color: 'var(--color-text-muted)', margin: '6px 0 18px' },
      text: firstTime
        ? 'Bu qurilmada boshqaruv panelini himoyalash uchun 4–8 xonali PIN kod kiriting.'
        : 'Buyurtmalar, narxlar va Telegram bot sozlamalarini koʻrish uchun PIN kodni kiriting.',
    }));

    const pinInput = el('input', {
      id: 'admin-pin-input',
      type: 'password',
      inputmode: 'numeric',
      autocomplete: firstTime ? 'new-password' : 'current-password',
      placeholder: '••••',
      maxlength: '8',
      'aria-label': firstTime ? 'Yangi admin PIN kod' : 'Admin PIN kod',
      style: { textAlign: 'center', fontSize: '1.3rem', letterSpacing: '0.3em', padding: '12px', border: '1px solid #9e9180', borderRadius: '10px', width: '100%', background: 'var(--color-canvas)' },
    });
    const errEl = el('div', { className: 'field-error', role: 'alert', style: { marginTop: '8px', minHeight: '18px' } });

    const submit = async () => {
      const now = Date.now();
      if (now < lockoutUntil) {
        const secs = Math.ceil((lockoutUntil - now) / 1000);
        errEl.textContent = `Juda koʻp urinish. ${secs} soniya kuting.`;
        return;
      }
      const val = pinInput.value.replace(/\D/g, '');
      if (val.length < 4) {
        errEl.textContent = 'Kamida 4 ta raqam kiriting.';
        return;
      }
      try {
        if (firstTime) {
          await setAdminPin(val);
          isUnlocked = true;
          failedAttempts = 0;
          onToast('PIN kod saqlandi!');
          rerender(root);
        } else {
          const ok = await verifyAdminPin(val);
          if (ok) {
            isUnlocked = true;
            failedAttempts = 0;
            rerender(root);
          } else {
            failedAttempts++;
            if (failedAttempts >= 5) {
              lockoutUntil = Date.now() + 30_000;
              failedAttempts = 0;
              errEl.textContent = '5 marta notoʻgʻri kiritildi. 30 soniya kuting.';
            } else {
              errEl.textContent = `PIN kod notoʻgʻri (${5 - failedAttempts} ta urinish qoldi).`;
            }
            pinInput.value = '';
            pinInput.focus();
          }
        }
      } catch (err) {
        errEl.textContent = err?.message || 'Xavfsizlik tekshiruvida xatolik.';
      }
    };

    const form = el('form', { onSubmit: (e) => { e.preventDefault(); submit(); } }, [
      el('label', { for: 'admin-pin-input', className: 'sr-only', text: 'Admin PIN kod' }),
      pinInput,
      errEl,
      el('button', { type: 'submit', className: 'btn-primary', style: { width: '100%', marginTop: '10px' }, text: firstTime ? 'Saqlash va kirish' : 'Kirish' }),
      el('button', { type: 'button', className: 'btn-secondary', style: { width: '100%', marginTop: '8px' }, onClick: onExit, text: 'Saytga qaytish' }),
    ]);
    card.appendChild(form);
    if (firstTime) {
      card.appendChild(el('p', {
        style: { fontSize: '0.72rem', color: 'var(--color-text-muted)', marginTop: '14px' },
        text: 'Eslatma: Haqiqiy koʻp-foydalanuvchili himoya uchun Cloudflare Access yoqing.',
      }));
    }
    root.appendChild(card);
    setTimeout(() => pinInput.focus(), 40);
  }

  function renderDashboard(container, state) {
    const { orders, catalog } = state;
    const activeOrders = orders.filter((o) => o.status !== 'cancelled');
    const revenue = activeOrders.reduce((s, o) => s + (o.total || 0), 0);
    const avgCheck = activeOrders.length ? Math.round(revenue / activeOrders.length) : 0;
    const pendingCount = orders.filter((o) => o.status === 'new' || o.status === 'preparing').length;

    const kpis = el('div', { className: 'kpi-grid' }, [
      ['Jami buyurtmalar', String(orders.length)],
      ['Jami tushum', formatUZS(revenue)],
      ['Oʻrtacha chek', formatUZS(avgCheck)],
      ['Jarayonda', `${pendingCount} ta`],
    ].map(([lbl, val]) => el('div', { className: 'kpi-card' }, [
      el('div', { className: 'kpi-label', text: lbl }),
      el('div', { className: 'kpi-val tabular', text: val }),
    ])));
    container.appendChild(kpis);

    // Top-selling flowers SVG bar chart
    const counts = new Map();
    for (const o of activeOrders) {
      const items = o.draftSnapshot?.items || {};
      for (const [id, qty] of Object.entries(items)) {
        counts.set(id, (counts.get(id) || 0) + (Number(qty) || 0));
      }
    }
    const ranked = Array.from(counts.entries())
      .map(([id, qty]) => {
        const fl = catalog.flowers.find((f) => f.id === id);
        return { name: fl?.name || id, qty, color: fl?.color || '#2e473b' };
      })
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 6);

    const chartCard = el('div', { className: 'admin-panel-card' }, [
      el('div', { className: 'section-head' }, [
        el('h3', { className: 'section-title', text: 'Eng koʻp sotilgan gullar' }),
        orders.length === 0
          ? el('button', {
              className: 'btn-mini',
              text: 'Namuna buyurtmalar',
              onClick: () => {
                const seeded = seedDemoOrders(state.catalog);
                onStateChange({ orders: seeded });
                onToast('4 ta namuna buyurtma qoʻshildi');
              },
            })
          : el('span', { className: 'section-sub', text: `${activeOrders.length} buyurtma boʻyicha` }),
      ]),
    ]);

    if (!ranked.length) {
      chartCard.appendChild(el('p', {
        style: { fontSize: '0.84rem', color: 'var(--color-text-muted)', margin: '4px 0' },
        text: 'Hali buyurtmalar yoʻq. Yuqoridagi tugma bilan namuna maʼlumot qoʻshing yoki saytdan test buyurtma bering.',
      }));
    } else {
      const maxQty = ranked[0].qty || 1;
      for (const row of ranked) {
        chartCard.appendChild(el('div', { className: 'chart-bar-row' }, [
          el('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, text: row.name }),
          el('div', { className: 'chart-bar-track' }, [
            el('div', { className: 'chart-bar-fill', style: { width: `${Math.max(8, Math.round((row.qty / maxQty) * 100))}%` } }),
          ]),
          el('span', { className: 'tabular', style: { textAlign: 'right', fontWeight: '600' }, text: `${row.qty} dona` }),
        ]));
      }
    }
    container.appendChild(chartCard);

    // Recent orders snapshot
    const recentCard = el('div', { className: 'admin-panel-card' }, [
      el('div', { className: 'section-head' }, [
        el('h3', { className: 'section-title', text: 'Soʻnggi buyurtmalar' }),
        el('button', { className: 'btn-mini is-outline', text: 'Barchasi →', onClick: () => { activeTab = 'orders'; rerender(container.closest('.admin-shell')); } }),
      ]),
    ]);
    const recent = orders.slice(0, 4);
    if (!recent.length) {
      recentCard.appendChild(el('p', { style: { fontSize: '0.82rem', color: 'var(--color-text-muted)' }, text: 'Buyurtmalar bu yerda koʻrinadi.' }));
    } else {
      for (const o of recent) {
        const st = STATUS_MAP.get(o.status) || ORDER_STATUSES[0];
        recentCard.appendChild(el('div', { className: 'receipt-line', style: { alignItems: 'center', cursor: 'pointer' }, onClick: () => { activeTab = 'orders'; selectedOrderId = o.id; rerender(container.closest('.admin-shell')); } }, [
          el('div', {}, [
            el('strong', { text: `#${o.id} · ${o.draftSnapshot?.customer?.name || 'Mijoz'}` }),
            el('div', { style: { fontSize: '0.72rem', color: 'var(--color-text-muted)' }, text: `${o.totalStems} dona · ${o.draftSnapshot?.presentationMode === 'vase' ? '3D Guldon' : 'Qogʻoz oʻram'}` }),
          ]),
          el('div', { style: { textAlign: 'right' } }, [
            el('div', { className: 'tabular', style: { fontWeight: '600' }, text: formatUZS(o.total) }),
            el('span', { className: 'status-pill', style: { background: st.bg, color: st.color }, text: st.label }),
          ]),
        ]));
      }
    }
    container.appendChild(recentCard);
  }

  function exportOrdersCsv(orders) {
    const headers = ['ID', 'Sana', 'Holat', 'Mijoz', 'Telefon', 'Turi', 'Gullar soni', 'Jami (soʻm)', 'Manzil'];
    const rows = orders.map((o) => {
      const c = o.draftSnapshot?.customer || {};
      const st = STATUS_MAP.get(o.status)?.label || o.status;
      return [
        o.id,
        o.createdAt.slice(0, 16).replace('T', ' '),
        st,
        c.name || '',
        c.phone || '',
        o.draftSnapshot?.presentationMode === 'vase' ? 'Guldon' : 'Oʻram',
        o.totalStems,
        o.total,
        o.draftSnapshot?.deliveryMethod === 'pickup' ? 'Olib ketish' : (c.address || ''),
      ].map(escapeCsvCell).join(',');
    });
    const csv = '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gulzor-buyurtmalar-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast('CSV eksport qilindi');
  }

  function renderOrders(container, state) {
    const { orders, catalog, settings } = state;
    const controls = el('div', { className: 'admin-panel-card', style: { display: 'flex', flexDirection: 'column', gap: '10px' } });
    const topRow = el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } });

    const search = el('input', {
      type: 'search',
      placeholder: 'ID, ism yoki telefon boʻyicha qidirish...',
      'aria-label': 'Buyurtmalarni qidirish',
      value: searchQuery,
      style: { flex: '1', minWidth: '180px', padding: '9px 12px', border: '1px solid #9e9180', borderRadius: '8px', background: 'var(--color-canvas)' },
      onInput: (e) => { searchQuery = e.target.value; renderList(); },
    });
    topRow.appendChild(search);
    topRow.appendChild(el('button', { className: 'btn-secondary', style: { height: '40px' }, text: 'CSV yuklab olish', onClick: () => exportOrdersCsv(orders) }));
    controls.appendChild(topRow);

    const pills = el('div', { className: 'chip-strip' });
    const allFilters = [{ id: 'all', label: `Barchasi (${orders.length})` }, ...ORDER_STATUSES.map((s) => ({
      id: s.id,
      label: `${s.label} (${orders.filter((o) => o.status === s.id).length})`,
    }))];
    for (const fl of allFilters) {
      pills.appendChild(el('button', {
        className: `chip ${statusFilter === fl.id ? 'is-active' : ''}`,
        style: { height: '32px', fontSize: '0.75rem' },
        text: fl.label,
        onClick: () => { statusFilter = fl.id; rerender(container.closest('.admin-shell')); },
      }));
    }
    controls.appendChild(pills);
    container.appendChild(controls);

    const listWrap = el('div');
    container.appendChild(listWrap);

    function renderList() {
      listWrap.innerHTML = '';
      const q = searchQuery.trim().toLowerCase();
      const filtered = orders.filter((o) => {
        if (statusFilter !== 'all' && o.status !== statusFilter) return false;
        if (!q) return true;
        const c = o.draftSnapshot?.customer || {};
        return `${o.id} ${c.name || ''} ${c.phone || ''} ${c.address || ''}`.toLowerCase().includes(q);
      });

      if (!filtered.length) {
        listWrap.appendChild(el('div', { className: 'admin-panel-card', style: { textAlign: 'center', color: 'var(--color-text-muted)' }, text: 'Mos buyurtmalar topilmadi.' }));
        return;
      }

      for (const order of filtered) {
        const st = STATUS_MAP.get(order.status) || ORDER_STATUSES[0];
        const totals = calculateOrderTotals(order.draftSnapshot, catalog, settings);
        const c = order.draftSnapshot?.customer || {};
        const isExpanded = selectedOrderId === order.id;

        const card = el('div', { className: 'order-item' }, [
          el('div', { className: 'order-top' }, [
            el('div', {}, [
              el('strong', { text: `#${order.id}` }),
              ' · ',
              el('span', { text: c.name || 'Mijoz' }),
              el('div', { style: { fontSize: '0.72rem', color: 'var(--color-text-muted)' }, text: `${c.phone || ''} · ${order.totalStems} dona · ${new Date(order.createdAt).toLocaleString('uz-UZ', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` }),
            ]),
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
              el('span', { className: 'tabular', style: { fontWeight: '700' }, text: formatUZS(order.total) }),
              el('span', { className: 'status-pill', style: { background: st.bg, color: st.color }, text: st.label }),
            ]),
          ]),
          el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } }, [
            (() => {
              const sel = el('select', {
                'aria-label': `Buyurtma #${order.id} holati`,
                style: { padding: '6px 8px', border: '1px solid var(--color-border)', borderRadius: '6px', fontSize: '0.78rem', background: 'var(--color-canvas)' },
                onChange: (e) => {
                  const nextOrders = orders.map((item) => item.id === order.id ? { ...item, status: e.target.value } : item);
                  saveOrders(nextOrders);
                  onStateChange({ orders: nextOrders });
                  onToast(`#${order.id} holati yangilandi`);
                },
              }, ORDER_STATUSES.map((s) => el('option', { value: s.id, selected: order.status === s.id, text: s.label })));
              return sel;
            })(),
            el('button', {
              className: 'btn-mini is-outline',
              text: isExpanded ? 'Yopish' : 'Tarkib va rasm',
              onClick: () => { selectedOrderId = isExpanded ? null : order.id; renderList(); },
            }),
            c.phone ? el('a', {
              className: 'btn-mini is-outline',
              href: `tel:${String(c.phone).replace(/[^\d+]/g, '')}`,
              style: { display: 'inline-flex', alignItems: 'center', textDecoration: 'none' },
              text: 'Qoʻngʻiroq',
            }) : null,
            el('button', {
              className: 'btn-danger',
              'aria-label': 'Oʻchirish',
              style: { marginLeft: 'auto', height: '30px' },
              text: 'Oʻchirish',
              onClick: () => {
                const nextOrders = orders.filter((item) => item.id !== order.id);
                saveOrders(nextOrders);
                onStateChange({ orders: nextOrders });
                onToast(`#${order.id} oʻchirildi`);
              },
            }),
          ]),
        ]);

        if (isExpanded) {
          const svg = renderGulzorBouquet({
            id: `adm-${order.id}`,
            items: order.draftSnapshot.items,
            presentationMode: order.draftSnapshot.presentationMode,
            paperId: order.draftSnapshot.paperId,
            vaseId: order.draftSnapshot.vaseId,
            ribbonColorId: order.draftSnapshot.ribbonColorId,
            ribbonStyleId: order.draftSnapshot.ribbonStyleId,
            seed: order.draftSnapshot.seed,
            papersCatalog: catalog.papers,
            vasesCatalog: catalog.vases,
          });
          const summary = formatOrderMessage(order.draftSnapshot, totals, order.id, settings);

          const detail = el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', paddingTop: '10px', borderTop: '1px dashed var(--color-border)' } }, [
            el('div', { style: { background: 'var(--color-canvas)', borderRadius: '10px', padding: '8px', maxWidth: '200px' }, trustedSvg: svg }),
            el('div', {}, [
              el('pre', { className: 'tg-preview', style: { margin: '0 0 8px' }, text: summary }),
              el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
                el('button', {
                  className: 'btn-mini',
                  text: 'Matnni nusxalash',
                  onClick: () => { navigator.clipboard?.writeText(summary).catch(() => {}); onToast('Buyurtma matni nusxalandi'); },
                }),
                el('button', {
                  className: 'btn-mini is-outline',
                  text: 'Telegramga yuborish',
                  onClick: async () => {
                    const tg = loadTelegramConfig();
                    if (!tg.sessionToken || !tg.adminChatId) {
                      onToast('Avval Telegram tabida token va Chat ID kiriting');
                      return;
                    }
                    try {
                      const png = await renderBouquetPngBlob(svg, totals, order.id, settings);
                      await sendDirectTelegramTest({ token: tg.sessionToken, chatId: tg.adminChatId, text: summary, pngBlob: png });
                      onToast(`#${order.id} rasmi bilan Telegramga yuborildi!`);
                    } catch (err) {
                      onToast(`Xato: ${err.message}`);
                    }
                  },
                }),
              ]),
            ]),
          ]);
          card.appendChild(detail);
        }

        listWrap.appendChild(card);
      }
    }

    renderList();
  }

  function renderCatalog(container, state) {
    const { catalog } = state;

    const flowersCard = el('div', { className: 'admin-panel-card' }, [
      el('div', { className: 'section-head' }, [
        el('h3', { className: 'section-title', text: 'Gullar narxlari va zaxira' }),
        el('button', {
          className: 'btn-mini is-outline',
          text: 'Standartga qaytarish',
          onClick: () => {
            const fresh = resetCatalog();
            onStateChange({ catalog: fresh });
            onToast('Katalog standart narxlarga qaytdi');
          },
        }),
      ]),
    ]);

    for (const fl of catalog.flowers) {
      const priceInput = el('input', {
        type: 'number',
        min: '0',
        step: '1000',
        value: String(fl.price),
        className: 'price-edit-input',
        'aria-label': `${fl.name} narxi`,
      });
      const stockBtn = el('button', {
        className: `status-pill`,
        style: { background: fl.inStock ? 'var(--color-success-bg)' : 'var(--color-error-bg)', color: fl.inStock ? 'var(--color-success)' : 'var(--color-error)', cursor: 'pointer', border: 'none' },
        text: fl.inStock ? 'Mavjud' : 'Tugagan',
        onClick: () => {
          const next = {
            ...catalog,
            flowers: catalog.flowers.map((item) => item.id === fl.id ? { ...item, inStock: !item.inStock } : item),
          };
          saveCatalog(next);
          onStateChange({ catalog: next });
        },
      });
      priceInput.addEventListener('change', () => {
        const val = Math.max(0, Math.round(Number(priceInput.value) || 0));
        const next = {
          ...catalog,
          flowers: catalog.flowers.map((item) => item.id === fl.id ? { ...item, price: val } : item),
        };
        saveCatalog(next);
        onStateChange({ catalog: next });
        onToast(`${fl.name}: ${formatUZS(val)}`);
      });

      flowersCard.appendChild(el('div', { className: 'catalog-edit-row' }, [
        el('div', {}, [
          el('div', { style: { fontWeight: '600', fontSize: '0.88rem' }, text: fl.name }),
          el('div', { style: { fontSize: '0.72rem', color: 'var(--color-text-muted)' }, text: fl.latin }),
        ]),
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [stockBtn, priceInput]),
      ]));
    }
    container.appendChild(flowersCard);

    // Vases & Papers price management
    const makeSimplePriceCard = (title, key, list) => {
      const card = el('div', { className: 'admin-panel-card' }, [
        el('h3', { className: 'section-title', style: { marginBottom: '10px' }, text: title }),
      ]);
      for (const item of list) {
        const inp = el('input', {
          type: 'number', min: '0', step: '5000', value: String(item.price), className: 'price-edit-input',
          onChange: () => {
            const val = Math.max(0, Math.round(Number(inp.value) || 0));
            const next = {
              ...catalog,
              [key]: catalog[key].map((x) => x.id === item.id ? { ...x, price: val } : x),
            };
            saveCatalog(next);
            onStateChange({ catalog: next });
            onToast(`${item.name}: ${formatUZS(val)}`);
          },
        });
        card.appendChild(el('div', { className: 'catalog-edit-row' }, [
          el('div', {}, [
            el('div', { style: { fontWeight: '600', fontSize: '0.88rem' }, text: item.name }),
            el('div', { style: { fontSize: '0.72rem', color: 'var(--color-text-muted)' }, text: item.subtitle }),
          ]),
          inp,
        ]));
      }
      return card;
    };

    container.appendChild(makeSimplePriceCard('3D Guldonlar (vazalar) narxlari', 'vases', catalog.vases));
    container.appendChild(makeSimplePriceCard('Gul qogʻozlari narxlari', 'papers', catalog.papers));
  }

  function renderTelegram(container, state) {
    const cfg = loadTelegramConfig();
    const card = el('div', { className: 'admin-panel-card' }, [
      el('h3', { className: 'section-title', style: { marginBottom: '6px' }, text: 'Telegram Bot integratsiyasi' }),
      el('p', {
        style: { fontSize: '0.8rem', color: 'var(--color-text-secondary)', marginTop: '0' },
        text: 'Mijoz buyurtma berganda botga guldastaning 1080×1350 rasmi, tarkibi, narxi va tasdiqlash tugmalari avtomatik keladi. Xavfsizlik uchun produksiya tokeni Cloudflare Environment Variables da saqlanadi (`functions/api/order.js`).',
      }),
    ]);

    const botUserInp = el('input', { type: 'text', value: cfg.botUsername, placeholder: 'gulzor_buxoro_bot' });
    const chatIdInp = el('input', { type: 'text', value: cfg.adminChatId, placeholder: 'Masalan: 123456789 yoki -100...' });
    const endpointInp = el('input', { type: 'text', value: cfg.apiEndpoint, placeholder: '/api/order' });
    const tokenInp = el('input', { type: 'password', value: cfg.sessionToken, placeholder: 'Faqat test uchun (sessionStorage)' });

    card.appendChild(el('div', { className: 'field' }, [el('label', { text: 'Bot Username (@ siz)' }), botUserInp]));
    card.appendChild(el('div', { className: 'field' }, [el('label', { text: 'Admin Chat ID (buyurtma boradigan guruh/chat)' }), chatIdInp]));
    card.appendChild(el('div', { className: 'field' }, [el('label', { text: 'Cloudflare API manzili' }), endpointInp]));
    card.appendChild(el('div', { className: 'field' }, [
      el('label', { text: 'Test Bot Token (ixtiyoriy, faqat joriy sessiya uchun)' }),
      tokenInp,
      el('span', { style: { fontSize: '0.7rem', color: 'var(--color-text-muted)' }, text: 'Brauzer yopilganda oʻchiriladi. Tokenni hech qachon GitHub ga yozmang!' }),
    ]));

    const statusLine = el('div', { style: { fontSize: '0.8rem', marginTop: '8px', color: 'var(--color-text-secondary)' } });

    card.appendChild(el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, [
      el('button', {
        className: 'btn-primary',
        text: 'Sozlamalarni saqlash',
        onClick: () => {
          saveTelegramConfig({
            botUsername: botUserInp.value,
            adminChatId: chatIdInp.value,
            apiEndpoint: endpointInp.value,
            autoSendPhoto: true,
            sessionToken: tokenInp.value,
            clearToken: !tokenInp.value.trim(),
          });
          onToast('Telegram sozlamalari saqlandi');
        },
      }),
      el('button', {
        className: 'btn-telegram',
        text: 'Test rasm va xabar yuborish',
        onClick: async () => {
          statusLine.textContent = 'Yuborilmoqda...';
          try {
            const totals = calculateOrderTotals(state.draft, state.catalog, state.settings);
            const svg = renderGulzorBouquet({
              id: 'tg-test',
              items: state.draft.items,
              presentationMode: state.draft.presentationMode,
              paperId: state.draft.paperId,
              vaseId: state.draft.vaseId,
              ribbonColorId: state.draft.ribbonColorId,
              ribbonStyleId: state.draft.ribbonStyleId,
              seed: state.draft.seed,
              papersCatalog: state.catalog.papers,
              vasesCatalog: state.catalog.vases,
            });
            const png = await renderBouquetPngBlob(svg, totals, 'TEST', state.settings);
            const text = formatOrderMessage(state.draft, totals, 'TEST', state.settings);
            await sendDirectTelegramTest({ token: tokenInp.value, chatId: chatIdInp.value, text, pngBlob: png });
            statusLine.textContent = 'Muvaffaqiyatli! Telegram botingizni tekshiring.';
            onToast('Test rasm yuborildi!');
          } catch (err) {
            statusLine.textContent = `Xato: ${err.message}`;
          }
        },
      }),
    ]));
    card.appendChild(statusLine);
    container.appendChild(card);

    // Quick Cloudflare Setup Checklist Card
    container.appendChild(el('div', { className: 'admin-panel-card' }, [
      el('h3', { className: 'section-title', style: { marginBottom: '8px' }, text: 'Cloudflare + Bot ulash qoʻllanmasi' }),
      el('ol', { style: { fontSize: '0.82rem', color: 'var(--color-text-secondary)', paddingLeft: '18px', margin: '0', display: 'flex', flexDirection: 'column', gap: '6px' } }, [
        el('li', { text: 'Telegramda @BotFather ga kirib /newbot yozing va Bot Token oling.' }),
        el('li', { text: 'Cloudflare Pages loyihangiz → Settings → Environment variables ga 3 ta oʻzgaruvchi qoʻshing: TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID, TELEGRAM_WEBHOOK_SECRET.' }),
        el('li', { text: 'GitHub repozitoriyini Cloudflare Pages ga ulang — sayt ham, /api/order ham avtomatik ishlaydi.' }),
      ]),
    ]));
  }

  function renderSettings(container, state) {
    const s = state.settings;
    const card = el('div', { className: 'admin-panel-card' }, [
      el('h3', { className: 'section-title', style: { marginBottom: '10px' }, text: 'Doʻkon sozlamalari' }),
    ]);

    const nameInp = el('input', { type: 'text', value: s.shopName });
    const cityInp = el('input', { type: 'text', value: s.city });
    const addrInp = el('input', { type: 'text', value: s.address });
    const phoneInp = el('input', { type: 'text', value: s.phone });
    const tgInp = el('input', { type: 'text', value: s.telegramUsername });
    const threshInp = el('input', { type: 'number', step: '50000', value: String(s.freeDeliveryThreshold) });

    card.appendChild(el('div', { className: 'field-grid-2' }, [
      el('div', { className: 'field' }, [el('label', { text: 'Doʻkon nomi' }), nameInp]),
      el('div', { className: 'field' }, [el('label', { text: 'Shahar' }), cityInp]),
    ]));
    card.appendChild(el('div', { className: 'field' }, [el('label', { text: 'Manzil (olib ketish uchun)' }), addrInp]));
    card.appendChild(el('div', { className: 'field-grid-2' }, [
      el('div', { className: 'field' }, [el('label', { text: 'Telefon' }), phoneInp]),
      el('div', { className: 'field' }, [el('label', { text: 'Telegram username' }), tgInp]),
    ]));
    card.appendChild(el('div', { className: 'field' }, [el('label', { text: 'Bepul yetkazish chegarasi (Buxoro sh., soʻm)' }), threshInp]));

    card.appendChild(el('button', {
      className: 'btn-primary',
      text: 'Saqlash',
      onClick: () => {
        const saved = saveShopSettings({
          shopName: nameInp.value,
          city: cityInp.value,
          address: addrInp.value,
          phone: phoneInp.value,
          telegramUsername: tgInp.value,
          freeDeliveryThreshold: Number(threshInp.value),
        });
        onStateChange({ settings: saved });
        onToast('Doʻkon sozlamalari yangilandi');
      },
    }));
    container.appendChild(card);

    // Backup & Demo Data Card
    container.appendChild(el('div', { className: 'admin-panel-card' }, [
      el('h3', { className: 'section-title', style: { marginBottom: '10px' }, text: 'Zaxira va boshqaruv' }),
      el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, [
        el('button', {
          className: 'btn-secondary',
          text: 'JSON zaxira yuklab olish',
          onClick: () => {
            const json = exportBackupJson(state.catalog, state.orders, state.settings);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `gulzor-backup-${new Date().toISOString().slice(0, 10)}.json`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            onToast('Zaxira nusxa yuklandi');
          },
        }),
        el('button', {
          className: 'btn-secondary',
          text: 'Namuna buyurtmalar qoʻshish',
          onClick: () => {
            const seeded = seedDemoOrders(state.catalog);
            onStateChange({ orders: seeded });
            onToast('Namuna buyurtmalar qoʻshildi');
          },
        }),
        el('button', {
          className: 'btn-danger',
          style: { height: '44px' },
          text: 'Chiqish (qulflash)',
          onClick: () => { isUnlocked = false; onExit(); },
        }),
      ]),
    ]));
  }

  function rerender(root) {
    if (!root) return;
    root.innerHTML = '';
    if (!isUnlocked) {
      renderLogin(root);
      return;
    }
    const state = getState();
    root.appendChild(el('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginBottom: '14px', flexWrap: 'wrap' } }, [
      el('div', {}, [
        el('h1', { className: 'modal-title', style: { fontSize: '1.7rem' }, text: `${state.settings.shopName} — Admin` }),
        el('div', { style: { fontSize: '0.76rem', color: 'var(--color-text-muted)' }, text: `${state.settings.city} · Buyurtmalar, katalog va Telegram bot boshqaruvi` }),
      ]),
      el('button', { className: 'btn-secondary', onClick: onExit, text: '← Doʻkonga qaytish' }),
    ]));

    const tabs = [
      ['dashboard', 'Boshqaruv'],
      ['orders', `Buyurtmalar (${state.orders.length})`],
      ['catalog', 'Katalog va narxlar'],
      ['telegram', 'Telegram bot'],
      ['settings', 'Sozlamalar'],
    ];
    root.appendChild(el('div', { className: 'admin-tabs', role: 'tablist', 'aria-label': 'Admin boʻlimlari' }, tabs.map(([id, label]) => el('button', {
      className: `chip ${activeTab === id ? 'is-active' : ''}`,
      role: 'tab',
      'aria-selected': activeTab === id,
      text: label,
      onClick: () => { activeTab = id; rerender(root); },
    }))));

    const body = el('div');
    root.appendChild(body);
    if (activeTab === 'dashboard') renderDashboard(body, state);
    else if (activeTab === 'orders') renderOrders(body, state);
    else if (activeTab === 'catalog') renderCatalog(body, state);
    else if (activeTab === 'telegram') renderTelegram(body, state);
    else if (activeTab === 'settings') renderSettings(body, state);
  }

  return { render: rerender };
}
