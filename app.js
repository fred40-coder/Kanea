'use strict';

/* ---------- Safe DOM & SVG Helpers (No untrusted innerHTML) ---------- */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'className') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (k === 'dataset' && typeof v === 'object') {
        for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = String(dv);
      } else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'required') {
        node[k] = Boolean(v);
      } else if (k === 'value') {
        node.value = String(v);
      } else {
        node.setAttribute(k, v === true ? '' : String(v));
      }
    }
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c) node.appendChild(c);
  }
  return node;
}

const ICON_PATHS = {
  bolt: ['M13 2L4 14h7l-1 8 9-12h-7l1-8z'],
  home: ['M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5z'],
  card: ['M3 6h18v12H3z', 'M3 10h18'],
  drop: ['M12 2.5C12 2.5 5.5 10 5.5 14.5a6.5 6.5 0 0 0 13 0C18.5 10 12 2.5 12 2.5z'],
  chart: ['M4 19h16', 'M7 16v-5', 'M12 16V8', 'M17 16v-8'],
  sliders: ['M4 7h16', 'M4 17h16', 'M9 4v6', 'M15 14v6'],
  plus: ['M12 5v14', 'M5 12h14'],
  sun: ['M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', 'M12 2v2', 'M12 20v2', 'M4.9 4.9l1.4 1.4', 'M17.7 17.7l1.4 1.4', 'M2 12h2', 'M20 12h2', 'M4.9 19.1l1.4-1.4', 'M17.7 6.3l1.4-1.4'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  download: ['M12 3v12', 'M7 10l5 5 5-5', 'M4 19h16'],
};

function icon(name, size = 18) {
  const paths = ICON_PATHS[name] || ICON_PATHS.bolt;
  return svgEl(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    paths.map((d) => svgEl('path', { d }))
  );
}

/* Crisp Adinkrahene + Bolt inline SVG fallback if image fails */
function adinkraFallbackSvg(size = 32) {
  return svgEl('svg', { width: size, height: size, viewBox: '0 0 128 128', 'aria-hidden': 'true' }, [
    svgEl('rect', { width: 128, height: 128, rx: 24, fill: '#0B4F38' }),
    svgEl('circle', { cx: 64, cy: 64, r: 46, fill: 'none', stroke: '#EAB308', 'stroke-width': 6 }),
    svgEl('circle', { cx: 64, cy: 64, r: 35, fill: 'none', stroke: '#FAF8F0', 'stroke-width': 5.5 }),
    svgEl('circle', { cx: 64, cy: 64, r: 24, fill: 'none', stroke: '#EAB308', 'stroke-width': 5.5 }),
    svgEl('path', { d: 'M68 46L54 66h10l-4 16 14-20H64l4-16z', fill: '#FAF8F0' }),
  ]);
}

function brandLogo(sizeClass = 'logo-md') {
  const frame = el('span', { className: `logo-frame ${sizeClass}` });
  const img = el('img', {
    src: '/assets/kanea-logo.jpg',
    alt: 'Kanea Adinkrahene lightning emblem',
    referrerpolicy: 'no-referrer',
    onerror: () => {
      frame.replaceChildren(adinkraFallbackSvg(sizeClass === 'logo-xl' ? 64 : sizeClass === 'logo-lg' ? 52 : 32));
    },
  });
  frame.appendChild(img);
  return frame;
}

/* ---------- App & PWA State (Token strictly in JS memory) ---------- */
let authToken = null;
let deferredInstallPrompt = null;

const S = {
  screen: 'app',
  tab: 'home',
  authMode: 'login',
  user: null,
  meters: [],
  tariffs: { electricity: [], water: [], note: '' },
  alerts: { low_days: 3, due_days: 4, channel: 'sms', enabled: 1 },
  alertFeed: [],
  usageSummary: null,
  purchases: [],
  buyMode: 'c',
  buyMeterId: null,
  buyValue: 100,
  ledgerType: 'all',
  ledgerSearch: '',
  confirmDeleteMeterId: null,
  confirmDeletePurchaseId: null,
  theme: null,
  isStandalone: false,
  isIOS: false,
  canNativeInstall: false,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
};

/* ---------- Formatting ---------- */
const DN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fdt = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : `${DN[d.getDay()]} ${d.getDate()} ${MN[d.getMonth()]}`;
};
const gh = (n) => 'GH₵ ' + Number(n || 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

const STATUS_LABELS = {
  electricity: { green: 'Good', amber: 'Getting low', red: 'Buy now' },
  water: { green: 'On track', amber: 'Due soon', red: 'Pay now' },
};
const STATUS_CLS = { green: 'g', amber: 'a', red: 'r' };

const TAB_TITLES = {
  home: 'Overview',
  buy: 'Buy Credit',
  water: 'Water & Tariffs',
  usage: 'Usage & Ledger',
  settings: 'Settings',
};

/* ---------- API Layer ---------- */
async function api(path, opt = {}) {
  const res = await fetch('/api' + path, {
    method: opt.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: 'Bearer ' + authToken } : {}),
    },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !opt.skipAuthReset) {
    authToken = null;
    S.user = null;
    throw new Error(data.error || 'Please sign in again');
  }
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data;
}

let toastTimer = null;
function toast(message) {
  const box = document.getElementById('toast');
  box.textContent = message;
  box.classList.remove('hide');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.add('hide'), 2800);
}

async function refreshWorkspace() {
  const [meters, tariffs, alerts, alertFeed, usageSummary, purchases] = await Promise.all([
    api('/meters'),
    api('/tariffs'),
    api('/alerts'),
    api('/alerts/feed'),
    api('/usage/summary'),
    api('/purchases'),
  ]);
  S.meters = meters;
  S.tariffs = tariffs;
  S.alerts = alerts;
  S.alertFeed = alertFeed;
  S.usageSummary = usageSummary;
  S.purchases = purchases;

  const elecMeters = meters.filter((m) => m.type === 'electricity');
  if (elecMeters.length && !elecMeters.some((m) => String(m.id) === String(S.buyMeterId))) {
    S.buyMeterId = elecMeters[0].id;
  }
}

async function startGuestSession() {
  const res = await api('/auth/guest', { method: 'POST', skipAuthReset: true });
  authToken = res.token;
  S.user = res.user;
  S.screen = 'app';
  S.tab = 'home';
  await refreshWorkspace();
  render();
}

/* ---------- Theme ---------- */
function toggleTheme() {
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const currentIsDark = S.theme ? S.theme === 'dark' : prefersDark;
  S.theme = currentIsDark ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', S.theme);
  render();
}

/* ---------- PWA Install Flow ---------- */
function openInstallGuideModal() {
  const root = document.getElementById('modal-root');

  const steps = S.isIOS
    ? [
        'Tap the Share button at the bottom of Safari.',
        'Scroll down the menu and tap Add to Home Screen.',
        'Confirm "Kanea" to pin the Adinkrahene app icon to your home screen.',
      ]
    : [
        'Open this app in your browser tab (outside any preview frame if embedded).',
        'Tap the browser menu (three dots) or the address-bar Install icon.',
        'Choose Install app / Add to Home Screen to launch Kanea standalone.',
      ];

  const card = el(
    'div',
    { className: 'modal-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Add Kanea to Home Screen' },
    el(
      'div',
      { className: 'modal-head' },
      el('h2', { style: 'font-size:19px;' }, 'Add Kanea to Home Screen'),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'aria-label': 'Close', onclick: closeModal }, icon('close', 18))
    ),
    el(
      'div',
      { className: 'install-showcase' },
      brandLogo('logo-xl'),
      el('div', {},
        el('div', { style: 'font-weight:600;font-size:16px;' }, 'Kanea'),
        el('div', { className: 'mut' }, 'Standalone app · Offline shell ready')
      )
    ),
    el(
      'div',
      { className: 'install-steps' },
      steps.map((text, idx) =>
        el('div', { className: 'install-step' },
          el('span', { className: 'install-step-num' }, `0${idx + 1}.`),
          el('span', {}, text)
        )
      )
    ),
    el('button', { type: 'button', className: 'btn btn-full', onclick: closeModal }, 'Got it')
  );

  root.replaceChildren(card);
  root.classList.remove('hide');
  root.setAttribute('aria-hidden', 'false');
}

async function triggerInstall() {
  if (deferredInstallPrompt) {
    try {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        S.isStandalone = true;
        deferredInstallPrompt = null;
        S.canNativeInstall = false;
        toast('Kanea added to your home screen');
        render();
        return;
      }
    } catch {
      openInstallGuideModal();
      return;
    }
  }
  openInstallGuideModal();
}

/* ---------- Modal System ---------- */
function closeModal() {
  const root = document.getElementById('modal-root');
  root.classList.add('hide');
  root.setAttribute('aria-hidden', 'true');
  root.replaceChildren();
}

function openMeterModal(existing = null) {
  const root = document.getElementById('modal-root');
  const isEdit = Boolean(existing);
  let activeType = existing ? existing.type : 'electricity';

  const renderModal = () => {
    const isElec = activeType === 'electricity';
    const errEl = el('p', { className: 'err-text', role: 'alert' });
    const submitBtn = el('button', { type: 'submit', className: 'btn' }, isEdit ? 'Save changes' : 'Add meter');

    const form = el(
      'form',
      {
        onsubmit: async (e) => {
          e.preventDefault();
          errEl.textContent = '';
          submitBtn.disabled = true;
          const fd = Object.fromEntries(new FormData(form));
          try {
            if (isEdit) {
              await api(`/meters/${existing.id}`, {
                method: 'PATCH',
                body: isElec
                  ? {
                      name: fd.name,
                      meter_no: fd.meter_no,
                      balance: Number(fd.balance),
                      daily_use: Number(fd.daily_use),
                    }
                  : {
                      name: fd.name,
                      meter_no: fd.meter_no,
                      used_this_month: Number(fd.used_this_month),
                      monthly_use: Number(fd.monthly_use),
                      due_day: Number(fd.due_day),
                    },
              });
              toast('Meter updated');
            } else {
              await api('/meters', {
                method: 'POST',
                body: isElec
                  ? {
                      type: 'electricity',
                      name: fd.name,
                      meter_no: fd.meter_no,
                      balance: Number(fd.balance),
                      daily_use: Number(fd.daily_use),
                    }
                  : {
                      type: 'water',
                      name: fd.name,
                      meter_no: fd.meter_no,
                      used_this_month: Number(fd.used_this_month),
                      monthly_use: Number(fd.monthly_use),
                      due_day: Number(fd.due_day),
                    },
              });
              toast('Meter added');
            }
            await refreshWorkspace();
            closeModal();
            render();
          } catch (err) {
            errEl.textContent = err.message;
            submitBtn.disabled = false;
          }
        },
      },
      !isEdit
        ? el(
            'div',
            { className: 'field' },
            el('label', {}, 'Utility type'),
            el(
              'div',
              { className: 'seg' },
              el('button', {
                type: 'button',
                className: isElec ? 'on' : '',
                onclick: () => { activeType = 'electricity'; renderModal(); },
              }, 'Electricity (ECG)'),
              el('button', {
                type: 'button',
                className: !isElec ? 'on' : '',
                onclick: () => { activeType = 'water'; renderModal(); },
              }, 'Water (GWCL)')
            )
          )
        : null,
      el(
        'div',
        { className: 'field-row' },
        el(
          'div',
          { className: 'field' },
          el('label', { for: 'm-name' }, 'Meter name'),
          el('input', {
            id: 'm-name',
            name: 'name',
            className: 'input',
            maxlength: 60,
            required: true,
            value: existing ? existing.name : (isElec ? 'Home Prepaid' : 'Home Water'),
          })
        ),
        el(
          'div',
          { className: 'field' },
          el('label', { for: 'm-no' }, 'Meter number (optional)'),
          el('input', {
            id: 'm-no',
            name: 'meter_no',
            className: 'input mono',
            maxlength: 30,
            placeholder: isElec ? 'P192-4481-09' : 'W-0842-AC',
            value: existing && existing.meter_no ? existing.meter_no : '',
          })
        )
      ),
      isElec
        ? el(
            'div',
            { className: 'field-row' },
            el(
              'div',
              { className: 'field' },
              el('label', { for: 'm-bal' }, 'Current balance (kWh)'),
              el('input', {
                id: 'm-bal',
                name: 'balance',
                type: 'number',
                step: '0.1',
                min: '0',
                className: 'input mono',
                value: existing ? existing.balance_kwh : 40,
              })
            ),
            el(
              'div',
              { className: 'field' },
              el('label', { for: 'm-daily' }, 'Usual daily use (kWh)'),
              el('input', {
                id: 'm-daily',
                name: 'daily_use',
                type: 'number',
                step: '0.1',
                min: '0.1',
                className: 'input mono',
                value: existing ? existing.daily_use : 6,
              })
            )
          )
        : [
            el(
              'div',
              { className: 'field-row' },
              el(
                'div',
                { className: 'field' },
                el('label', { for: 'm-used' }, 'Used this month (m³)'),
                el('input', {
                  id: 'm-used',
                  name: 'used_this_month',
                  type: 'number',
                  step: '0.1',
                  min: '0',
                  className: 'input mono',
                  value: existing ? existing.used_m3 : 2,
                })
              ),
              el(
                'div',
                { className: 'field' },
                el('label', { for: 'm-mon' }, 'Usual monthly use (m³)'),
                el('input', {
                  id: 'm-mon',
                  name: 'monthly_use',
                  type: 'number',
                  step: '0.5',
                  min: '0.5',
                  className: 'input mono',
                  value: existing ? existing.monthly_use : 8,
                })
              )
            ),
            el(
              'div',
              { className: 'field' },
              el('label', { for: 'm-due' }, 'Monthly bill due day (1–28)'),
              el('input', {
                id: 'm-due',
                name: 'due_day',
                type: 'number',
                min: '1',
                max: '28',
                className: 'input mono',
                value: existing ? existing.due_day : 14,
              })
            ),
          ],
      errEl,
      el(
        'div',
        { style: 'display:flex;justify-content:flex-end;gap:10px;margin-top:8px;' },
        el('button', { type: 'button', className: 'btn btn-secondary', onclick: closeModal }, 'Cancel'),
        submitBtn
      )
    );

    const card = el(
      'div',
      { className: 'modal-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': isEdit ? 'Edit meter' : 'Add meter' },
      el(
        'div',
        { className: 'modal-head' },
        el('h2', { style: 'font-size:19px;' }, isEdit ? 'Edit meter' : 'Add a utility meter'),
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'aria-label': 'Close', onclick: closeModal }, icon('close', 18))
      ),
      form
    );

    root.replaceChildren(card);
    root.classList.remove('hide');
    root.setAttribute('aria-hidden', 'false');
  };

  renderModal();
}

/* ---------- Components ---------- */
function renderMeterCard(m, index = 0) {
  const isElec = m.type === 'electricity';
  const statusLabel = STATUS_LABELS[m.type][m.status] || 'Nominal';
  const statusCls = STATUS_CLS[m.status] || 'g';

  const pct = isElec
    ? Math.min(100, Math.max(4, (m.days_left / 14) * 100))
    : Math.min(100, Math.max(4, (m.used_m3 / Math.max(m.monthly_use, 0.1)) * 100));

  const metaParts = [isElec ? 'Electricity' : 'Water'];
  if (m.meter_no) metaParts.push(m.meter_no);
  metaParts.push(isElec ? `${m.daily_use} kWh/day` : `${m.used_m3} / ${m.monthly_use} m³`);

  return el(
    'article',
    { className: 'panel panel-interactive anim-stagger', style: `--i:${index}` },
    el(
      'div',
      { className: 'panel-head' },
      el(
        'div',
        { className: 'panel-title-wrap' },
        el('span', { className: `utility-mark ${isElec ? '' : 'water'}` }, icon(isElec ? 'bolt' : 'drop', 18)),
        el(
          'div',
          {},
          el('h3', { className: 'panel-title' }, m.name),
          el('div', { className: 'meta-line' }, metaParts.join(' · '))
        )
      ),
      el('span', { className: `status-label status-${statusCls}` }, statusLabel)
    ),
    el(
      'div',
      { className: 'meter-metric' },
      el('span', { className: 'meter-metric-val' }, isElec ? String(m.balance_kwh) : gh(m.bill_so_far)),
      el('span', { className: 'meter-metric-unit' }, isElec ? 'kWh left' : 'billed so far')
    ),
    el(
      'div',
      { className: 'track' },
      el('div', { className: `track-fill ${statusCls}`, style: `width:${pct}%` })
    ),
    el(
      'div',
      { className: 'meter-detail' },
      isElec
        ? (m.days_left < 1
            ? `Under 1 day left · Runs out ${fdt(m.runs_out_on)}`
            : `About ${r1(m.days_left)} days left · Runs out ${fdt(m.runs_out_on)}`)
        : `Projected bill ${gh(m.estimated_bill)} · Due ${fdt(m.due_on)} (${m.days_to_due} days)`
    ),
    el(
      'div',
      { className: 'meter-foot' },
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onclick: () => openMeterModal(m),
        },
        'Edit & calibrate'
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-sm',
          onclick: () => {
            if (isElec) {
              S.buyMeterId = m.id;
              S.tab = 'buy';
            } else {
              S.tab = 'water';
            }
            render();
          },
        },
        isElec ? 'Top up credit' : 'Update reading'
      )
    )
  );
}

function renderSpendChart(series) {
  if (!series || !series.length) {
    return el('p', { className: 'mut' }, 'Monthly spend history will appear once purchases are logged.');
  }

  const maxVal = Math.max(100, ...series.map((d) => d.total));
  const width = 560;
  const height = 190;
  const padL = 44;
  const padR = 12;
  const padT = 16;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const step = plotW / series.length;
  const barW = Math.min(34, step * 0.46);

  const svgChildren = [];

  for (let i = 0; i <= 3; i++) {
    const ratio = i / 3;
    const y = padT + plotH - ratio * plotH;
    const val = Math.round(maxVal * ratio);
    svgChildren.push(svgEl('line', { x1: padL, y1: y, x2: width - padR, y2: y, stroke: 'var(--line)', 'stroke-width': 1 }));
    const lbl = svgEl('text', {
      x: padL - 8,
      y: y + 4,
      'text-anchor': 'end',
      fill: 'var(--mut)',
      'font-size': 11,
      'font-family': 'var(--mono)',
    });
    lbl.textContent = String(val);
    svgChildren.push(lbl);
  }

  series.forEach((d, idx) => {
    const cx = padL + step * idx + step / 2;
    const x = cx - barW / 2;
    const elecH = (d.electricity / maxVal) * plotH;
    const waterH = (d.water / maxVal) * plotH;

    if (d.electricity > 0) {
      const rElec = svgEl('rect', {
        x,
        y: padT + plotH - elecH - waterH,
        width: barW,
        height: Math.max(2, elecH),
        rx: 3,
        fill: 'var(--elec)',
      });
      const t = svgEl('title');
      t.textContent = `${d.label} Electricity: ${gh(d.electricity)}`;
      rElec.appendChild(t);
      svgChildren.push(rElec);
    }

    if (d.water > 0) {
      const rWater = svgEl('rect', {
        x,
        y: padT + plotH - waterH,
        width: barW,
        height: Math.max(2, waterH),
        rx: 3,
        fill: 'var(--water)',
      });
      const t = svgEl('title');
      t.textContent = `${d.label} Water: ${gh(d.water)}`;
      rWater.appendChild(t);
      svgChildren.push(rWater);
    }

    const mLbl = svgEl('text', {
      x: cx,
      y: height - 8,
      'text-anchor': 'middle',
      fill: 'var(--mut)',
      'font-size': 12,
      'font-family': 'var(--body)',
    });
    mLbl.textContent = d.label;
    svgChildren.push(mLbl);
  });

  return el(
    'div',
    { className: 'chart-wrap' },
    el(
      'div',
      { className: 'chart-legend' },
      el('span', { className: 'legend-item' }, el('span', { className: 'legend-swatch', style: 'background:var(--elec)' }), 'Electricity (ECG)'),
      el('span', { className: 'legend-item' }, el('span', { className: 'legend-swatch', style: 'background:var(--water)' }), 'Water (GWCL)')
    ),
    svgEl('svg', { viewBox: `0 0 ${width} ${height}`, style: 'width:100%;height:auto;display:block;' }, svgChildren)
  );
}

/* ---------- Tab Views ---------- */
function viewOverview() {
  const sum = S.usageSummary || {
    this_month_ghs: 0,
    prev_month_ghs: 0,
    total_balance_kwh: 0,
    total_daily_kwh: 0,
    projected_water_bill_ghs: 0,
  };

  const elecCount = S.meters.filter((m) => m.type === 'electricity').length;
  const waterCount = S.meters.filter((m) => m.type === 'water').length;

  const kpis = el(
    'section',
    { className: 'kpi-grid' },
    [
      { label: 'Spent this month', value: gh(sum.this_month_ghs), sub: `Last month: ${gh(sum.prev_month_ghs)}` },
      { label: 'Prepaid power balance', value: `${r1(sum.total_balance_kwh)} kWh`, sub: `${elecCount} meter(s) · ${r1(sum.total_daily_kwh)} kWh/day` },
      { label: 'Projected water bill', value: gh(sum.projected_water_bill_ghs), sub: `${waterCount} water meter(s) tracked` },
      { label: 'Attention needed', value: String(S.alertFeed.length), sub: S.alertFeed.length ? 'Actionable meter warnings' : 'All meters healthy' },
    ].map((k, idx) =>
      el(
        'div',
        { className: 'kpi-cell anim-stagger', style: `--i:${idx}` },
        el('div', { className: 'kpi-label' }, k.label),
        el('div', { className: 'kpi-value' }, k.value),
        el('div', { className: 'kpi-sub' }, k.sub)
      )
    )
  );

  const metersSection = S.meters.length
    ? el('div', { className: 'meter-grid' }, S.meters.map((m, idx) => renderMeterCard(m, idx + 1)))
    : el(
        'div',
        { className: 'panel empty-box anim-enter' },
        el('h3', {}, 'No meters added yet'),
        el('p', { className: 'mut', style: 'margin:0 0 16px;' }, 'Add your ECG prepaid or GWCL water meter to start tracking balances and bills.'),
        el('button', { type: 'button', className: 'btn', onclick: () => openMeterModal(null) }, 'Add your first meter')
      );

  const alertsPanel = el(
    'div',
    { className: 'panel anim-stagger', style: '--i:2' },
    el(
      'div',
      { className: 'panel-head' },
      el('h3', { className: 'panel-title' }, 'Alerts & reminders'),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onclick: () => { S.tab = 'settings'; render(); } }, 'Thresholds')
    ),
    S.alertFeed.length
      ? el(
          'div',
          { className: 'alert-list' },
          S.alertFeed.map((a) =>
            el(
              'div',
              { className: 'alert-row' },
              el(
                'div',
                {},
                el('div', { className: 'alert-title' }, a.title),
                el('div', { className: 'alert-msg' }, a.message)
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn-secondary btn-sm',
                  onclick: () => {
                    if (a.type === 'electricity') {
                      S.buyMeterId = a.meter_id;
                      S.tab = 'buy';
                    } else {
                      S.tab = 'water';
                    }
                    render();
                  },
                },
                a.type === 'electricity' ? 'Buy' : 'View'
              )
            )
          )
        )
      : el('p', { className: 'mut', style: 'margin:0;' }, 'No low-credit or due-bill warnings right now.')
  );

  const recentPanel = el(
    'div',
    { className: 'panel anim-stagger', style: '--i:3' },
    el(
      'div',
      { className: 'panel-head' },
      el('h3', { className: 'panel-title' }, 'Recent purchases'),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onclick: () => { S.tab = 'usage'; render(); } }, 'View all')
    ),
    S.purchases.length
      ? el(
          'div',
          { className: 'alert-list' },
          S.purchases.slice(0, 5).map((p) =>
            el(
              'div',
              { className: 'alert-row' },
              el(
                'div',
                {},
                el('div', { className: 'alert-title' }, p.meter_name),
                el('div', { className: 'alert-msg' }, `${fdt(p.created_at)} · ${p.meter_type === 'electricity' ? `${r1(p.units)} kWh` : `${p.units} m³`}`)
              ),
              el('span', { className: 'mono', style: 'font-weight:600;' }, gh(p.amount_ghs))
            )
          )
        )
      : el('p', { className: 'mut', style: 'margin:0;' }, 'No purchases recorded yet.')
  );

  return el(
    'div',
    { className: 'anim-enter' },
    kpis,
    el(
      'div',
      { className: 'grid-main-side' },
      el(
        'section',
        {},
        el(
          'div',
          { className: 'section-head' },
          el('h2', { className: 'section-title' }, 'Your meters'),
          el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onclick: () => { S.tab = 'buy'; render(); } }, 'Quick top-up')
        ),
        metersSection
      ),
      el('aside', { className: 'stack' }, alertsPanel, recentPanel)
    )
  );
}

function viewBuy() {
  const elecMeters = S.meters.filter((m) => m.type === 'electricity');
  const waterMeters = S.meters.filter((m) => m.type === 'water');
  const rate = (S.tariffs.electricity[0] && S.tariffs.electricity[0].rate_ghs) || 2.04;
  const isKwh = S.buyMode === 'k';

  const selectedMeter = elecMeters.find((m) => String(m.id) === String(S.buyMeterId)) || elecMeters[0] || null;
  if (selectedMeter) S.buyMeterId = selectedMeter.id;

  const previewEl = el('div', { className: 'panel', style: 'background:var(--surface-alt);' });
  const errEl = el('p', { className: 'err-text', role: 'alert' });
  const amtInput = el('input', {
    id: 'buy-amt',
    type: 'number',
    step: '0.01',
    min: '1',
    className: 'input input-lg',
    value: S.buyValue,
    required: true,
  });

  function updateCalc() {
    const val = parseFloat(amtInput.value) || 0;
    S.buyValue = val;
    const m = elecMeters.find((x) => String(x.id) === String(S.buyMeterId));
    const kwh = isKwh ? val : val / rate;
    const cost = isKwh ? val * rate : val;
    const daily = m ? Math.max(0.1, m.daily_use) : 6;
    const newBal = (m ? m.balance_kwh : 0) + kwh;
    const extraDays = Math.round(kwh / daily);
    const runOut = new Date(Date.now() + (newBal / daily) * 864e5);

    previewEl.replaceChildren(
      el('div', { className: 'mut' }, 'Estimated purchase summary'),
      el('div', { className: 'meter-metric', style: 'margin:6px 0 8px;' },
        el('span', { className: 'meter-metric-val' }, `${r1(kwh)} kWh`),
        el('span', { className: 'meter-metric-unit' }, `for ${gh(cost)}`)
      ),
      el('div', { className: 'meter-detail' }, `Adds ~${extraDays} day(s) · New balance ${r1(newBal)} kWh · Runs out around ${fdt(runOut)}`),
      el('div', { className: 'mut', style: 'margin-top:10px;' }, `Calculated at ${gh(rate)} / kWh. Exact receipt units depend on levies and lifeline bands.`)
    );
  }

  amtInput.addEventListener('input', updateCalc);
  updateCalc();

  const submitBtn = el('button', { type: 'submit', className: 'btn btn-full' }, 'Record electricity purchase');

  const buyForm = elecMeters.length
    ? el(
        'form',
        {
          className: 'panel',
          onsubmit: async (e) => {
            e.preventDefault();
            errEl.textContent = '';
            submitBtn.disabled = true;
            try {
              const val = parseFloat(amtInput.value) || 0;
              const body = isKwh ? { units: val } : { amount_ghs: val };
              const r = await api(`/meters/${S.buyMeterId}/purchases`, { method: 'POST', body });
              await refreshWorkspace();
              toast(`Added ${r.units} kWh (${gh(r.amount_ghs)})`);
              S.tab = 'home';
              render();
            } catch (err) {
              errEl.textContent = err.message;
              submitBtn.disabled = false;
            }
          },
        },
        el('div', { className: 'panel-head' },
          el('div', {},
            el('h2', { className: 'panel-title' }, 'Electricity credit top-up'),
            el('div', { className: 'meta-line' }, 'Calculate units and update your live prepaid meter balance')
          ),
          el('div', { className: 'seg' },
            el('button', {
              type: 'button',
              className: !isKwh ? 'on' : '',
              onclick: () => { S.buyMode = 'c'; S.buyValue = 100; render(); },
            }, 'Pay GH₵'),
            el('button', {
              type: 'button',
              className: isKwh ? 'on' : '',
              onclick: () => { S.buyMode = 'k'; S.buyValue = 50; render(); },
            }, 'Buy kWh')
          )
        ),
        el('div', { className: 'field' },
          el('label', { for: 'buy-meter' }, 'Electricity meter'),
          el(
            'select',
            {
              id: 'buy-meter',
              className: 'select',
              onchange: (e) => {
                S.buyMeterId = e.target.value;
                updateCalc();
              },
            },
            elecMeters.map((m) =>
              el('option', { value: m.id, selected: String(m.id) === String(S.buyMeterId) }, `${m.name} (${m.balance_kwh} kWh left)`)
            )
          )
        ),
        el('div', { className: 'field' },
          el('label', { for: 'buy-amt' }, isKwh ? 'Units to buy (kWh)' : 'Amount paid (GH₵)'),
          amtInput,
          el(
            'div',
            { className: 'preset-row' },
            (isKwh ? [15, 30, 50, 100] : [20, 50, 100, 200]).map((v) =>
              el('button', {
                type: 'button',
                className: 'preset-btn',
                onclick: () => {
                  amtInput.value = v;
                  updateCalc();
                },
              }, isKwh ? `${v} kWh` : `GH₵ ${v}`)
            )
          )
        ),
        el('div', { style: 'margin:16px 0;' }, previewEl),
        errEl,
        submitBtn
      )
    : el(
        'div',
        { className: 'panel empty-box' },
        el('h3', {}, 'No electricity meters yet'),
        el('p', { className: 'mut', style: 'margin:0 0 16px;' }, 'Add a prepaid electricity meter to record purchases and estimate days remaining.'),
        el('button', { type: 'button', className: 'btn', onclick: () => openMeterModal(null) }, 'Add electricity meter')
      );

  const waterSide = el(
    'div',
    { className: 'stack' },
    el(
      'div',
      { className: 'panel' },
      el('h3', { className: 'panel-title', style: 'margin-bottom:6px;' }, 'PURC Electricity Rate'),
      el('div', { className: 'meter-metric', style: 'margin:4px 0 8px;' },
        el('span', { className: 'meter-metric-val' }, gh(rate)),
        el('span', { className: 'meter-metric-unit' }, 'per kWh')
      ),
      el('p', { className: 'mut', style: 'margin:0;' }, S.tariffs.note || 'Example PURC residential benchmark tariff.')
    ),
    el(
      'div',
      { className: 'panel' },
      el('h3', { className: 'panel-title', style: 'margin-bottom:12px;' }, 'Settle water bills'),
      waterMeters.length
        ? el(
            'div',
            { className: 'alert-list' },
            waterMeters.map((m) =>
              el(
                'div',
                { className: 'alert-row' },
                el(
                  'div',
                  {},
                  el('div', { className: 'alert-title' }, m.name),
                  el('div', { className: 'alert-msg' }, `Est. ${gh(m.estimated_bill)} · Due ${fdt(m.due_on)}`)
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn btn-secondary btn-sm',
                    onclick: async () => {
                      await api(`/meters/${m.id}/pay-bill`, { method: 'POST' });
                      await refreshWorkspace();
                      toast(`Water bill marked paid for ${m.name}`);
                      render();
                    },
                  },
                  'Mark paid'
                )
              )
            )
          )
        : el('p', { className: 'mut', style: 'margin:0;' }, 'No water meters configured.')
    )
  );

  return el('div', { className: 'grid-main-side anim-enter' }, buyForm, waterSide);
}

function viewWater() {
  const waterMeters = S.meters.filter((m) => m.type === 'water');
  const waterBands = S.tariffs.water || [];

  const cards = waterMeters.length
    ? el(
        'div',
        { className: 'stack' },
        waterMeters.map((m, idx) => {
          const pct = Math.min(100, Math.max(4, (m.used_m3 / Math.max(m.monthly_use, 0.1)) * 100));
          const statusCls = STATUS_CLS[m.status] || 'g';
          const statusLabel = STATUS_LABELS.water[m.status] || 'On track';
          const errEl = el('p', { className: 'err-text', role: 'alert' });
          const usedInput = el('input', {
            id: `w-used-${m.id}`,
            type: 'number',
            step: '0.1',
            min: '0',
            className: 'input mono',
            value: m.used_m3,
          });
          const saveBtn = el('button', { type: 'submit', className: 'btn' }, 'Save reading');

          return el(
            'form',
            {
              className: 'panel anim-stagger',
              style: `--i:${idx}`,
              onsubmit: async (e) => {
                e.preventDefault();
                errEl.textContent = '';
                saveBtn.disabled = true;
                try {
                  await api(`/meters/${m.id}`, {
                    method: 'PATCH',
                    body: { used_this_month: parseFloat(usedInput.value) || 0 },
                  });
                  await refreshWorkspace();
                  toast('Water reading updated');
                  render();
                } catch (err) {
                  errEl.textContent = err.message;
                  saveBtn.disabled = false;
                }
              },
            },
            el(
              'div',
              { className: 'panel-head' },
              el('div', { className: 'panel-title-wrap' },
                el('span', { className: 'utility-mark water' }, icon('drop', 18)),
                el('div', {},
                  el('h3', { className: 'panel-title' }, m.name),
                  el('div', { className: 'meta-line' }, `${m.meter_no ? m.meter_no + ' · ' : ''}Usual ${m.monthly_use} m³/month · Due ${fdt(m.due_on)}`)
                )
              ),
              el('span', { className: `status-label status-${statusCls}` }, statusLabel)
            ),
            el(
              'div',
              { className: 'meter-metric' },
              el('span', { className: 'meter-metric-val' }, gh(m.bill_so_far)),
              el('span', { className: 'meter-metric-unit' }, `accrued (${m.used_m3} m³) · Est. full month ${gh(m.estimated_bill)}`)
            ),
            el('div', { className: 'track' }, el('div', { className: `track-fill ${statusCls}`, style: `width:${pct}%` })),
            el(
              'div',
              { style: 'margin:18px 0;padding-top:14px;border-top:1px solid var(--line);' },
              el('div', { className: 'mut', style: 'margin-bottom:8px;font-weight:600;' }, 'Current month tiered band breakdown'),
              (m.breakdown || []).map((b) =>
                el(
                  'div',
                  { className: 'band-row' },
                  el('span', {}, `${b.band_from}–${b.band_to == null ? '∞' : b.band_to} m³ (${gh(b.rate_ghs)}/m³)`),
                  el('span', { className: 'mono' }, `${b.units_m3} m³ · ${gh(b.subtotal_ghs)}`)
                )
              )
            ),
            el(
              'div',
              { className: 'field-row', style: 'align-items:end;margin-top:14px;' },
              el('div', { className: 'field', style: 'margin-bottom:0;' },
                el('label', { for: `w-used-${m.id}` }, 'Update used this month (m³)'),
                usedInput
              ),
              el('div', { style: 'display:flex;gap:10px;' },
                saveBtn,
                el('button', {
                  type: 'button',
                  className: 'btn btn-secondary',
                  onclick: async () => {
                    await api(`/meters/${m.id}/pay-bill`, { method: 'POST' });
                    await refreshWorkspace();
                    toast('Bill marked as paid — new cycle started');
                    render();
                  },
                }, 'Mark paid')
              )
            ),
            errEl
          );
        })
      )
    : el(
        'div',
        { className: 'panel empty-box' },
        el('h3', {}, 'No water meters yet'),
        el('p', { className: 'mut', style: 'margin:0 0 16px;' }, 'Add a GWCL water meter to forecast tiered monthly bills.'),
        el('button', { type: 'button', className: 'btn', onclick: () => openMeterModal(null) }, 'Add water meter')
      );

  const tariffPanel = el(
    'aside',
    { className: 'panel anim-stagger', style: '--i:1' },
    el('h3', { className: 'panel-title', style: 'margin-bottom:6px;' }, 'GWCL Tiered Tariffs'),
    el('p', { className: 'mut', style: 'margin:0 0 14px;' }, 'Each band charges only the cubic metres used inside that tier.'),
    waterBands.map((b) =>
      el(
        'div',
        { className: 'band-row' },
        el('div', {},
          el('div', { style: 'font-weight:600;' }, `${b.band_from} to ${b.band_to == null ? 'above' : b.band_to + ' m³'}`),
          b.note ? el('div', { className: 'mut' }, b.note) : null
        ),
        el('span', { className: 'mono', style: 'font-weight:600;' }, `${gh(b.rate_ghs)}/m³`)
      )
    )
  );

  return el('div', { className: 'grid-main-side anim-enter' }, cards, tariffPanel);
}

function downloadLedgerCsv(rows) {
  const header = ['Date', 'Meter', 'Type', 'Units', 'Amount_GHS'];
  const lines = [header.join(',')];
  for (const r of rows) {
    const safeName = `"${String(r.meter_name).replace(/"/g, '""')}"`;
    lines.push([r.created_at.slice(0, 10), safeName, r.meter_type, r.units, r.amount_ghs].join(','));
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `kanea-usage-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function viewUsage() {
  const sum = S.usageSummary || { this_month_ghs: 0, this_month_electricity_ghs: 0, this_month_water_ghs: 0, series: [] };

  const filtered = S.purchases.filter((p) => {
    if (S.ledgerType !== 'all' && p.meter_type !== S.ledgerType) return false;
    if (S.ledgerSearch.trim()) {
      const q = S.ledgerSearch.trim().toLowerCase();
      if (!p.meter_name.toLowerCase().includes(q) && !(p.meter_no || '').toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const chartPanel = el(
    'div',
    { className: 'panel', style: 'margin-bottom:20px;' },
    el(
      'div',
      { className: 'panel-head' },
      el('div', {},
        el('h2', { className: 'panel-title' }, '6-Month Utility Spend'),
        el('div', { className: 'meta-line' }, `This month: ${gh(sum.this_month_ghs)} · Electricity ${gh(sum.this_month_electricity_ghs)} · Water ${gh(sum.this_month_water_ghs)}`)
      )
    ),
    renderSpendChart(sum.series)
  );

  const searchInput = el('input', {
    type: 'search',
    className: 'input',
    style: 'max-width:260px;',
    placeholder: 'Search meter name or ID...',
    value: S.ledgerSearch,
    oninput: (e) => {
      S.ledgerSearch = e.target.value;
      renderLedgerBody();
    },
  });

  const tbody = el('tbody');
  const countLabel = el('div', { className: 'mut' });

  function renderLedgerBody() {
    const rows = S.purchases.filter((p) => {
      if (S.ledgerType !== 'all' && p.meter_type !== S.ledgerType) return false;
      if (S.ledgerSearch.trim()) {
        const q = S.ledgerSearch.trim().toLowerCase();
        if (!p.meter_name.toLowerCase().includes(q) && !(p.meter_no || '').toLowerCase().includes(q)) return false;
      }
      return true;
    });
    countLabel.textContent = `${rows.length} transaction(s)`;
    if (!rows.length) {
      tbody.replaceChildren(
        el('tr', {}, el('td', { colspan: 6, className: 'mut', style: 'text-align:center;padding:24px;' }, 'No matching transactions found.'))
      );
      return;
    }

    tbody.replaceChildren(
      rows.map((p) => {
        const isConfirming = S.confirmDeletePurchaseId === p.id;
        return el(
          'tr',
          {},
          el('td', { className: 'mono' }, fdt(p.created_at)),
          el('td', { style: 'font-weight:500;color:var(--ink);' }, p.meter_name),
          el('td', {}, p.meter_type === 'electricity' ? 'Electricity' : 'Water'),
          el('td', { className: 'num mono' }, p.meter_type === 'electricity' ? `${r1(p.units)} kWh` : `${p.units} m³`),
          el('td', { className: 'num mono', style: 'font-weight:600;color:var(--ink);' }, gh(p.amount_ghs)),
          el(
            'td',
            { className: 'num' },
            isConfirming
              ? el('span', { style: 'display:inline-flex;gap:6px;' },
                  el('button', {
                    type: 'button',
                    className: 'btn btn-danger btn-sm',
                    onclick: async () => {
                      await api(`/purchases/${p.id}`, { method: 'DELETE' });
                      S.confirmDeletePurchaseId = null;
                      await refreshWorkspace();
                      toast('Entry removed');
                      render();
                    },
                  }, 'Confirm'),
                  el('button', {
                    type: 'button',
                    className: 'btn btn-secondary btn-sm',
                    onclick: () => { S.confirmDeletePurchaseId = null; renderLedgerBody(); },
                  }, 'Cancel')
                )
              : el('button', {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  onclick: () => { S.confirmDeletePurchaseId = p.id; renderLedgerBody(); },
                }, 'Remove')
          )
        );
      })
    );
  }

  renderLedgerBody();

  const ledgerPanel = el(
    'div',
    { className: 'panel' },
    el(
      'div',
      { className: 'panel-head', style: 'flex-wrap:wrap;' },
      el('div', {},
        el('h2', { className: 'panel-title' }, 'Purchase & Payment Ledger'),
        countLabel
      ),
      el(
        'div',
        { style: 'display:flex;flex-wrap:wrap;align-items:center;gap:10px;' },
        searchInput,
        el(
          'div',
          { className: 'seg' },
          ['all', 'electricity', 'water'].map((t) =>
            el('button', {
              type: 'button',
              className: S.ledgerType === t ? 'on' : '',
              onclick: () => { S.ledgerType = t; render(); },
            }, t === 'all' ? 'All' : t === 'electricity' ? 'Electricity' : 'Water')
          )
        ),
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          onclick: () => downloadLedgerCsv(filtered),
        }, 'Download CSV')
      )
    ),
    el(
      'div',
      { className: 'table-wrap' },
      el(
        'table',
        { className: 'ledger-table' },
        el(
          'thead',
          {},
          el('tr', {},
            el('th', {}, 'Date'),
            el('th', {}, 'Meter'),
            el('th', {}, 'Utility'),
            el('th', { className: 'num' }, 'Units'),
            el('th', { className: 'num' }, 'Amount'),
            el('th', { className: 'num' }, 'Action')
          )
        ),
        tbody
      )
    )
  );

  return el('div', { className: 'anim-enter' }, chartPanel, ledgerPanel);
}

function viewSettings() {
  const a = S.alerts;
  const alertErr = el('p', { className: 'err-text', role: 'alert' });
  const alertSubmit = el('button', { type: 'submit', className: 'btn' }, 'Save alert preferences');

  const alertForm = el(
    'form',
    {
      className: 'panel',
      onsubmit: async (e) => {
        e.preventDefault();
        alertErr.textContent = '';
        alertSubmit.disabled = true;
        try {
          const fd = Object.fromEntries(new FormData(alertForm));
          S.alerts = await api('/alerts', {
            method: 'PUT',
            body: {
              low_days: Number(fd.low_days),
              due_days: Number(fd.due_days),
              channel: fd.channel,
              enabled: alertForm.querySelector('[name="enabled"]').checked,
            },
          });
          S.alertFeed = await api('/alerts/feed');
          toast('Alert settings saved');
          render();
        } catch (err) {
          alertErr.textContent = err.message;
          alertSubmit.disabled = false;
        }
      },
    },
    el('h2', { className: 'panel-title', style: 'margin-bottom:14px;' }, 'Alert thresholds'),
    el(
      'div',
      { className: 'field-row' },
      el('div', { className: 'field' },
        el('label', { for: 's-ld' }, 'Electricity low warning (days left)'),
        el('input', { id: 's-ld', name: 'low_days', type: 'number', min: 1, max: 14, className: 'input mono', value: a.low_days })
      ),
      el('div', { className: 'field' },
        el('label', { for: 's-dd' }, 'Water bill reminder (days before due)'),
        el('input', { id: 's-dd', name: 'due_days', type: 'number', min: 1, max: 14, className: 'input mono', value: a.due_days })
      )
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { for: 's-ch' }, 'Notification channel'),
      el(
        'select',
        { id: 's-ch', name: 'channel', className: 'select' },
        [
          { v: 'sms', l: 'SMS (Ghana networks)' },
          { v: 'app', l: 'In-app dashboard reminders only' },
          { v: 'whatsapp', l: 'WhatsApp (coming soon)' },
        ].map((o) => el('option', { value: o.v, selected: a.channel === o.v }, o.l))
      )
    ),
    el('label', { className: 'check-row', style: 'margin-bottom:12px;' },
      el('input', { type: 'checkbox', name: 'enabled', checked: Boolean(a.enabled) }),
      'Enable automatic meter alerts'
    ),
    alertErr,
    alertSubmit
  );

  const profileErr = el('p', { className: 'err-text', role: 'alert' });
  const profileForm = el(
    'form',
    {
      className: 'panel',
      onsubmit: async (e) => {
        e.preventDefault();
        profileErr.textContent = '';
        try {
          const fd = Object.fromEntries(new FormData(profileForm));
          S.user = await api('/me', { method: 'PATCH', body: { name: fd.name } });
          toast('Household name updated');
          render();
        } catch (err) {
          profileErr.textContent = err.message;
        }
      },
    },
    el('h2', { className: 'panel-title', style: 'margin-bottom:14px;' }, 'Account & appearance'),
    el('div', { className: 'field' },
      el('label', { for: 'p-name' }, 'Household / account name'),
      el('input', { id: 'p-name', name: 'name', className: 'input', maxlength: 80, value: S.user ? S.user.name : '' })
    ),
    el('div', { style: 'display:flex;flex-wrap:wrap;gap:10px;align-items:center;' },
      el('button', { type: 'submit', className: 'btn btn-secondary' }, 'Update name'),
      el('button', { type: 'button', className: 'btn btn-secondary', onclick: toggleTheme }, 'Switch Light / Dark theme'),
      S.user && S.user.is_guest
        ? el('button', {
            type: 'button',
            className: 'btn',
            onclick: () => { S.authMode = 'register'; S.screen = 'auth'; render(); },
          }, 'Save with an account')
        : null
    ),
    profileErr
  );

  const installCard = !S.isStandalone
    ? el(
        'div',
        { className: 'panel' },
        el(
          'div',
          { className: 'install-showcase', style: 'margin-bottom:14px;' },
          brandLogo('logo-lg'),
          el('div', {},
            el('h2', { className: 'panel-title' }, 'Install Kanea on your phone'),
            el('div', { className: 'mut' }, 'Add the Adinkrahene app icon to your home screen for one-tap access.')
          )
        ),
        el('button', {
          type: 'button',
          className: 'btn btn-full',
          onclick: triggerInstall,
        }, icon('download', 16), el('span', {}, S.isIOS ? 'Add to Home Screen (iOS)' : 'Add to Home Screen'))
      )
    : null;

  const metersList = el(
    'div',
    { className: 'panel' },
    el(
      'div',
      { className: 'panel-head' },
      el('div', {},
        el('h2', { className: 'panel-title' }, 'Configured meters'),
        el('div', { className: 'meta-line' }, `${S.meters.length} of 10 maximum meters`)
      ),
      el('button', { type: 'button', className: 'btn btn-sm', onclick: () => openMeterModal(null) }, 'Add meter')
    ),
    S.meters.length
      ? el(
          'div',
          { className: 'alert-list' },
          S.meters.map((m) => {
            const isConfirming = S.confirmDeleteMeterId === m.id;
            return el(
              'div',
              { className: 'alert-row' },
              el('div', {},
                el('div', { className: 'alert-title' }, m.name),
                el('div', { className: 'alert-msg' }, `${m.type === 'electricity' ? 'Electricity' : 'Water'}${m.meter_no ? ' · ' + m.meter_no : ''}`)
              ),
              el(
                'div',
                { style: 'display:flex;gap:8px;' },
                el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onclick: () => openMeterModal(m) }, 'Edit'),
                isConfirming
                  ? [
                      el('button', {
                        type: 'button',
                        className: 'btn btn-danger btn-sm',
                        onclick: async () => {
                          await api(`/meters/${m.id}`, { method: 'DELETE' });
                          S.confirmDeleteMeterId = null;
                          await refreshWorkspace();
                          toast('Meter removed');
                          render();
                        },
                      }, 'Confirm delete'),
                      el('button', {
                        type: 'button',
                        className: 'btn btn-secondary btn-sm',
                        onclick: () => { S.confirmDeleteMeterId = null; render(); },
                      }, 'Cancel'),
                    ]
                  : el('button', {
                      type: 'button',
                      className: 'btn btn-ghost btn-sm',
                      onclick: () => { S.confirmDeleteMeterId = m.id; render(); },
                    }, 'Remove')
              )
            );
          })
        )
      : el('p', { className: 'mut', style: 'margin:0;' }, 'No meters yet.')
  );

  return el(
    'div',
    { className: 'grid-2 anim-enter' },
    el('div', { className: 'stack' }, alertForm, profileForm),
    el('div', { className: 'stack' }, installCard, metersList)
  );
}

/* ---------- Auth Screen (With Skip Sign Up) ---------- */
function renderAuthScreen() {
  const isReg = S.authMode === 'register';
  const errEl = el('p', { className: 'err-text', role: 'alert' });
  const submitBtn = el('button', { type: 'submit', className: 'btn btn-full' }, isReg ? 'Create account' : 'Sign in');

  const form = el(
    'form',
    {
      onsubmit: async (e) => {
        e.preventDefault();
        errEl.textContent = '';
        submitBtn.disabled = true;
        const fd = Object.fromEntries(new FormData(form));
        try {
          const payload = isReg
            ? {
                name: fd.name,
                phone: fd.phone,
                password: fd.password,
                keep_guest_data: Boolean(form.querySelector('[name="keep_guest_data"]') && form.querySelector('[name="keep_guest_data"]').checked),
              }
            : { phone: fd.phone, password: fd.password };

          const r = await api('/auth/' + (isReg ? 'register' : 'login'), { method: 'POST', body: payload });
          authToken = r.token;
          S.user = r.user;
          S.screen = 'app';
          S.tab = 'home';
          await refreshWorkspace();
          toast(isReg ? 'Account created' : 'Signed in');
          render();
        } catch (err) {
          errEl.textContent = err.message;
          submitBtn.disabled = false;
        }
      },
    },
    isReg
      ? el('div', { className: 'field' },
          el('label', { for: 'a-name' }, 'Your name'),
          el('input', { id: 'a-name', name: 'name', className: 'input', autocomplete: 'name', maxlength: 80, required: true, placeholder: 'Kwame Mensah' })
        )
      : null,
    el('div', { className: 'field' },
      el('label', { for: 'a-phone' }, 'Phone number'),
      el('input', { id: 'a-phone', name: 'phone', type: 'tel', inputmode: 'tel', autocomplete: 'tel', className: 'input', placeholder: '+233 24 000 0000', required: true })
    ),
    el('div', { className: 'field' },
      el('label', { for: 'a-pass' }, 'Password'),
      el('input', { id: 'a-pass', name: 'password', type: 'password', minlength: 8, autocomplete: isReg ? 'new-password' : 'current-password', className: 'input', required: true })
    ),
    isReg && S.user && S.user.is_guest
      ? el('label', { className: 'check-row', style: 'margin-bottom:8px;' },
          el('input', { type: 'checkbox', name: 'keep_guest_data', checked: true }),
          'Keep my current guest meters and history'
        )
      : null,
    errEl,
    submitBtn
  );

  const skipBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-secondary btn-full',
      onclick: async () => {
        if (authToken && S.user) {
          S.screen = 'app';
          render();
        } else {
          await startGuestSession();
        }
      },
    },
    'Skip sign up — view app as guest'
  );

  return el(
    'div',
    { className: 'auth-page' },
    el(
      'aside',
      { className: 'auth-aside' },
      el(
        'div',
        {},
        el('div', { className: 'brand-mark', style: 'padding:0;' }, brandLogo('logo-lg'), el('span', { style: 'font-size:24px;' }, 'Kanea')),
        el('h1', { className: 'auth-hero-title' }, 'Know when your prepaid credit runs out.'),
        el('p', { className: 'auth-hero-sub' }, 'Track multiple ECG prepaid electricity meters, forecast tiered GWCL water bills, and log every top-up in one place.'),
        el(
          'div',
          { className: 'auth-points' },
          el('div', { className: 'auth-point' }, el('strong', {}, 'Live kWh countdown'), ' — estimates days left based on your daily household usage.'),
          el('div', { className: 'auth-point' }, el('strong', {}, 'Tiered water calculator'), ' — breaks down GWCL charges band by band before the bill arrives.'),
          el('div', { className: 'auth-point' }, el('strong', {}, 'No sign-up required to explore'), ' — preview the full workspace immediately as a guest.')
        )
      ),
      el('div', { className: 'mut' }, 'Built for households in Ghana · Values in GH₵')
    ),
    el(
      'main',
      { className: 'auth-main' },
      el(
        'div',
        { className: 'auth-card' },
        el('div', { style: 'display:flex;align-items:center;gap:12px;margin-bottom:14px;' },
          brandLogo('logo-md'),
          el('h2', { style: 'margin:0;' }, isReg ? 'Create your account' : 'Sign in to Kanea')
        ),
        el('p', { className: 'mut', style: 'margin:0 0 20px;' }, isReg ? 'Save your meters and receive SMS low-credit alerts.' : 'Access your saved household meters and purchase history.'),
        form,
        el('div', { className: 'auth-divider' }, 'or'),
        skipBtn,
        el(
          'div',
          { style: 'margin-top:16px;text-align:center;' },
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            onclick: () => { S.authMode = isReg ? 'login' : 'register'; render(); },
          }, isReg ? 'Already have an account? Sign in' : 'New to Kanea? Create an account')
        )
      )
    )
  );
}

/* ---------- Main App Shell ---------- */
function renderShell() {
  const navItems = [
    { id: 'home', label: 'Overview', icon: 'home' },
    { id: 'buy', label: 'Buy Credit', icon: 'card' },
    { id: 'water', label: 'Water & Tariffs', icon: 'drop' },
    { id: 'usage', label: 'Usage & Ledger', icon: 'chart' },
    { id: 'settings', label: 'Settings', icon: 'sliders' },
  ];

  const isGuest = !S.user || S.user.is_guest;

  const sidebar = el(
    'aside',
    { className: 'sidebar' },
    el(
      'div',
      {},
      el('div', { className: 'brand-mark' }, brandLogo('logo-md'), el('span', {}, 'Kanea')),
      el(
        'nav',
        { className: 'nav-list', 'aria-label': 'Primary' },
        navItems.map((item) =>
          el(
            'button',
            {
              type: 'button',
              className: `nav-link ${S.tab === item.id ? 'on' : ''}`,
              onclick: () => { S.tab = item.id; render(); },
            },
            icon(item.icon, 17),
            el('span', {}, item.label)
          )
        )
      )
    ),
    el(
      'div',
      { className: 'sidebar-foot' },
      !S.isStandalone
        ? el(
            'button',
            {
              type: 'button',
              className: 'btn btn-secondary btn-sm btn-full',
              onclick: triggerInstall,
            },
            icon('download', 15),
            el('span', {}, 'Add to Home Screen')
          )
        : null,
      el(
        'div',
        { className: 'user-meta' },
        el('div', { className: 'user-name' }, S.user ? S.user.name : 'Guest Household'),
        el('div', { className: 'user-sub' }, isGuest ? 'Guest preview' : (S.user.phone || 'Signed in'))
      ),
      el(
        'div',
        { className: 'sidebar-actions' },
        isGuest
          ? el('button', {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              style: 'flex:1;',
              onclick: () => { S.authMode = 'login'; S.screen = 'auth'; render(); },
            }, 'Sign in')
          : el('button', {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              style: 'flex:1;',
              onclick: () => {
                authToken = null;
                S.user = null;
                S.authMode = 'login';
                S.screen = 'auth';
                render();
              },
            }, 'Sign out'),
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          'aria-label': 'Toggle theme',
          onclick: toggleTheme,
        }, icon('sun', 16))
      )
    )
  );

  const topbar = el(
    'header',
    { className: 'topbar' },
    el('div', { className: 'topbar-brand-mobile' }, brandLogo('logo-sm'), el('span', { className: 'topbar-title' }, 'Kanea')),
    el('div', { className: 'topbar-title desktop-only' }, TAB_TITLES[S.tab] || 'Kanea'),
    el('div', { className: 'topbar-mid' }, `${fdt(Date.now())} · ${S.meters.length} active meter(s)`),
    el(
      'div',
      { className: 'topbar-actions' },
      !S.isStandalone
        ? el(
            'button',
            {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              onclick: triggerInstall,
            },
            icon('download', 15),
            el('span', {}, 'Add App')
          )
        : null,
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-sm',
          onclick: () => openMeterModal(null),
        },
        icon('plus', 15),
        el('span', {}, 'Add meter')
      )
    )
  );

  const offlineBar = !S.isOnline
    ? el('div', { className: 'offline-bar' },
        el('span', {}, 'Offline mode — cached view active. Changes will resume when connected.'),
        el('span', { className: 'status-label status-a' }, 'Offline')
      )
    : null;

  const guestStrip = isGuest
    ? el(
        'div',
        { className: 'guest-strip' },
        el('div', { className: 'guest-strip-text' },
          el('strong', {}, 'Guest preview mode'),
          ' — explore sample meters, edit readings, and test credit top-ups without signing up.'
        ),
        el(
          'div',
          { style: 'display:flex;gap:8px;flex-shrink:0;' },
          el('button', {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
            onclick: () => { S.authMode = 'login'; S.screen = 'auth'; render(); },
          }, 'Sign in'),
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            onclick: () => { S.authMode = 'register'; S.screen = 'auth'; render(); },
          }, 'Create account')
        )
      )
    : null;

  const views = {
    home: viewOverview,
    buy: viewBuy,
    water: viewWater,
    usage: viewUsage,
    settings: viewSettings,
  };

  const mainViewport = el(
    'main',
    { className: 'viewport' },
    offlineBar,
    guestStrip,
    (views[S.tab] || viewOverview)()
  );

  const mobileNav = el(
    'nav',
    { className: 'mobile-nav', 'aria-label': 'Mobile navigation' },
    navItems.map((item) =>
      el(
        'button',
        {
          type: 'button',
          className: S.tab === item.id ? 'on' : '',
          onclick: () => { S.tab = item.id; render(); },
        },
        item.id === 'home' ? 'Overview' : item.id === 'buy' ? 'Buy' : item.id === 'water' ? 'Water' : item.id === 'usage' ? 'Usage' : 'Settings'
      )
    )
  );

  return el(
    'div',
    { className: 'shell' },
    sidebar,
    el('div', { className: 'main-col' }, topbar, mainViewport),
    mobileNav
  );
}

/* ---------- Root Render, PWA Events & Boot ---------- */
function render() {
  const root = document.getElementById('app');
  if (S.screen === 'auth') {
    root.replaceChildren(renderAuthScreen());
  } else {
    root.replaceChildren(renderShell());
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
});

document.getElementById('modal-root').addEventListener('click', (e) => {
  if (e.target.id === 'modal-root') closeModal();
});

function initPWA() {
  S.isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  S.isIOS = /iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase());

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    S.canNativeInstall = true;
    render();
  });

  window.addEventListener('appinstalled', () => {
    S.isStandalone = true;
    deferredInstallPrompt = null;
    S.canNativeInstall = false;
    toast('Kanea installed on your home screen');
    render();
  });

  window.addEventListener('online', () => { S.isOnline = true; render(); });
  window.addEventListener('offline', () => { S.isOnline = false; render(); });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

function dismissBootLoader() {
  const loader = document.getElementById('boot-loader');
  if (!loader) return;
  loader.classList.add('is-leaving');
  setTimeout(() => loader.remove(), 280);
}

(async function boot() {
  initPWA();
  const startedAt = Date.now();
  try {
    await startGuestSession();
  } catch (err) {
    toast(err.message || 'Could not load workspace');
    S.screen = 'auth';
    render();
  } finally {
    const elapsed = Date.now() - startedAt;
    const wait = Math.max(0, 480 - elapsed);
    setTimeout(dismissBootLoader, wait);
  }
})();
