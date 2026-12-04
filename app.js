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
  calendar: ['M3 6h18v15H3z', 'M3 10h18', 'M8 3v4', 'M16 3v4'],
};

function icon(name, size = 18) {
  const paths = ICON_PATHS[name] || ICON_PATHS.bolt;
  return svgEl(
    'svg',
    { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    paths.map((d) => svgEl('path', { d }))
  );
}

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

/* ---------- App & PWA State (Token strictly in JS memory + HttpOnly cookie on server) ---------- */
let authToken = null;
let deferredInstallPrompt = null;

const S = {
  screen: 'app',
  tab: 'home',
  authMode: 'login',
  user: null,
  meters: [],
  tariffs: { electricity: [], water: [], is_custom: false, note: '' },
  alerts: { low_days: 3, due_days: 4, channel: 'app', enabled: 1 },
  alertFeed: [],
  alertHistory: [],
  usageSummary: null,
  purchases: [],
  buyUtility: 'electricity',
  buyMode: 'c',
  buyMeterId: null,
  buyValue: '',
  forecastUtility: 'electricity',
  forecastMeterId: null,
  forecastMode: 'c',
  forecastValue: '50',
  forecastDailyRate: '',
  forecastStartDate: new Date().toISOString().slice(0, 10),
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

/* ---------- Formatting & Tariff Calculation ---------- */
const DN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fdt = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : `${DN[d.getDay()]} ${d.getDate()} ${MN[d.getMonth()]}`;
};
const fdtFull = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : `${DN[d.getDay()]} ${d.getDate()} ${MN[d.getMonth()]} ${d.getFullYear()}`;
};
const gh = (n) => 'GH₵ ' + Number(n || 0).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function calcUnitsFromAmount(amountGhs, list) {
  if (!list || !list.length) return 0;
  let remainingCost = Number(amountGhs) || 0;
  let totalUnits = 0;
  for (const b of list) {
    if (remainingCost <= 0) break;
    const width = b.band_to == null ? Infinity : Math.max(0, b.band_to - b.band_from);
    const maxBandCost = width === Infinity ? Infinity : width * b.rate_ghs;
    if (remainingCost <= maxBandCost) {
      totalUnits += remainingCost / b.rate_ghs;
      remainingCost = 0;
    } else {
      totalUnits += width;
      remainingCost -= maxBandCost;
    }
  }
  return totalUnits;
}

function calcCostFromUnits(units, list) {
  const u = Number(units) || 0;
  let total = 0;
  for (const b of list || []) {
    const hi = b.band_to == null ? Infinity : b.band_to;
    if (u > b.band_from) {
      total += (Math.min(u, hi) - b.band_from) * b.rate_ghs;
    }
  }
  return total;
}

const calcElecUnitsFromAmount = (amountGhs) => calcUnitsFromAmount(amountGhs, S.tariffs.electricity || []);
const calcElecCostFromUnits = (units) => calcCostFromUnits(units, S.tariffs.electricity || []);
const calcWaterUnitsFromAmount = (amountGhs) => calcUnitsFromAmount(amountGhs, S.tariffs.water || []);
const calcWaterCostFromUnits = (m3) => calcCostFromUnits(m3, S.tariffs.water || []);

function getMeterDailyRate(m) {
  if (!m) return 0;
  if (m.type === 'electricity') return Math.max(0.05, Number(m.daily_use) || 1);
  if (Number(m.water_daily_m3) > 0) return Number(m.water_daily_m3);
  return Math.max(0.02, (Number(m.monthly_use) || 1) / 30);
}

function calcPurchaseFinishDates({ currentBalance = 0, addedUnits = 0, dailyRate = 1, purchasedAt }) {
  const safeDaily = Math.max(0.02, Number(dailyRate) || 0.02);
  const safeBal = Math.max(0, Number(currentBalance) || 0);
  const safeAdded = Math.max(0, Number(addedUnits) || 0);
  const startMs = purchasedAt ? Date.parse(`${purchasedAt}T12:00:00`) : Date.now();
  const baseMs = Number.isNaN(startMs) ? Date.now() : startMs;
  const nowMs = Date.now();

  const addedDays = r1(safeAdded / safeDaily);
  const existingDays = r1(safeBal / safeDaily);
  const newBalance = r2(safeBal + safeAdded);
  const totalDays = r1(newBalance / safeDaily);

  return {
    addedDays,
    existingDays,
    newBalance,
    totalDays,
    purchaseFinishOn: new Date(baseMs + (safeAdded / safeDaily) * 864e5).toISOString(),
    meterFinishOn: new Date(Math.max(nowMs, baseMs) + (newBalance / safeDaily) * 864e5).toISOString(),
  };
}

const STATUS_LABELS = {
  electricity: { green: 'Good', amber: 'Getting low', red: 'Buy now' },
  water: { green: 'On track', amber: 'Due soon', red: 'Pay now' },
};
const STATUS_CLS = { green: 'g', amber: 'a', red: 'r' };

const TAB_TITLES = {
  home: 'Overview',
  buy: 'Buy Credit',
  forecast: 'Finish Dates',
  water: 'Water & Tariffs',
  usage: 'Usage & Ledger',
  settings: 'Settings',
};

/* ---------- API & Auth Layer ---------- */
async function ensureFreshToken() {
  const fb = window.KaneaFirebase;
  if (fb && fb.auth && fb.auth.currentUser && (!S.user || !S.user.has_password)) {
    authToken = await fb.getCurrentIdToken(false);
  }
  return authToken;
}

let pendingSessionRefresh = null;

async function refreshSessionTokenSilently() {
  if (!pendingSessionRefresh) {
    pendingSessionRefresh = fetch('/api/auth/session', {
      method: 'GET',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'Kanea',
      },
    })
      .then(async (r) => {
        if (!r.ok) return null;
        const payload = await r.json().catch(() => null);
        if (!payload || !payload.token) return null;
        authToken = payload.token;
        if (payload.user) S.user = payload.user;
        return payload.token;
      })
      .catch(() => null)
      .finally(() => {
        pendingSessionRefresh = null;
      });
  }
  return pendingSessionRefresh;
}

async function api(path, opt = {}) {
  const token = opt.tokenOverride !== undefined ? opt.tokenOverride : await ensureFreshToken();
  const doFetch = (tok) =>
    fetch('/api' + path, {
      method: opt.method || 'GET',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'Kanea',
        ...(tok ? { Authorization: 'Bearer ' + tok } : {}),
      },
      body: opt.body ? JSON.stringify(opt.body) : undefined,
    });

  let res = await doFetch(token);
  if (
    res.status === 401 &&
    !opt.skipAuthReset &&
    (!S.user || !S.user.has_password) &&
    window.KaneaFirebase &&
    window.KaneaFirebase.auth &&
    window.KaneaFirebase.auth.currentUser
  ) {
    authToken = await window.KaneaFirebase.getCurrentIdToken(true);
    if (authToken) res = await doFetch(authToken);
  } else if (res.status === 401 && !opt.skipAuthReset && !path.startsWith('/auth/')) {
    const refreshedToken = await refreshSessionTokenSilently();
    if (refreshedToken) {
      res = await doFetch(refreshedToken);
    }
  }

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
  const [meters, tariffs, alerts, alertFeed, alertHistory, usageSummary, purchases] = await Promise.all([
    api('/meters'),
    api('/tariffs'),
    api('/alerts'),
    api('/alerts/feed'),
    api('/alerts/history'),
    api('/usage/summary'),
    api('/purchases'),
  ]);
  S.meters = meters;
  S.tariffs = tariffs;
  S.alerts = alerts;
  S.alertFeed = alertFeed;
  S.alertHistory = alertHistory;
  S.usageSummary = usageSummary;
  S.purchases = purchases;

  const elecMeters = meters.filter((m) => m.type === 'electricity');
  if (elecMeters.length && !elecMeters.some((m) => String(m.id) === String(S.buyMeterId))) {
    S.buyMeterId = elecMeters[0].id;
  } else if (!elecMeters.length) {
    S.buyMeterId = null;
  }
}

async function startGuestSession() {
  const res = await api('/auth/guest', { method: 'POST', skipAuthReset: true, tokenOverride: null });
  authToken = res.token;
  S.user = res.user;
  S.screen = 'app';
  S.tab = 'home';
  await refreshWorkspace();
  render();
}

async function signInWithEmailFlow(mode, payload, keepGuestData = true) {
  const priorGuestToken = S.user && S.user.is_guest ? authToken : null;
  if (window.KaneaFirebase) {
    await window.KaneaFirebase.signOutFirebase().catch(() => {});
  }
  const endpoint = mode === 'register' ? '/auth/register' : '/auth/login';
  const res = await api(endpoint, {
    method: 'POST',
    skipAuthReset: true,
    tokenOverride: null,
    body: {
      ...payload,
      keep_guest_data: Boolean(keepGuestData),
      ...(keepGuestData && priorGuestToken ? { guest_token: priorGuestToken } : {}),
    },
  });
  authToken = res.token;
  S.user = res.user;
  S.screen = 'app';
  S.tab = 'home';
  await refreshWorkspace();
  toast(mode === 'register' ? 'Account created and saved' : 'Signed in to Kanea');
  render();
}

async function signInWithGoogleFlow(keepGuestData = true) {
  const fb = window.KaneaFirebase;
  if (!fb) throw new Error('Authentication client is still loading. Please try again.');
  const priorGuestToken = S.user && S.user.is_guest ? authToken : null;
  const { token } = await fb.signInWithGoogle();
  authToken = token;
  if (keepGuestData && priorGuestToken) {
    await api('/auth/claim-guest', {
      method: 'POST',
      body: { guest_token: priorGuestToken },
      tokenOverride: token,
    }).catch(() => {});
  }
  S.user = await api('/me', { tokenOverride: token });
  S.screen = 'app';
  S.tab = 'home';
  await refreshWorkspace();
  toast('Signed in with Google');
  render();
}

async function restoreOrStartGuestSession() {
  const fb = window.KaneaFirebase;
  if (fb) {
    const fbUser = await new Promise((resolve) => {
      const unsub = fb.subscribeAuthState((u) => {
        unsub();
        resolve(u);
      });
    });
    if (fbUser) {
      authToken = await fbUser.getIdToken();
      S.user = await api('/me', { tokenOverride: authToken, skipAuthReset: true });
      S.screen = 'app';
      await refreshWorkspace();
      render();
      return;
    }
  }

  try {
    const restored = await api('/auth/session?optional=1', { skipAuthReset: true, tokenOverride: null });
    if (restored && restored.user) {
      authToken = restored.token || null;
      S.user = restored.user;
      S.screen = 'app';
      await refreshWorkspace();
      render();
      return;
    }
  } catch {
    // Fall through to guest session
  }
  await startGuestSession();
}

/* ---------- Theme ---------- */
function toggleTheme() {
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const currentIsDark = S.theme ? S.theme === 'dark' : prefersDark;
  S.theme = currentIsDark ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', S.theme);
  render();
}

/* ---------- Modal System ---------- */
function closeModal() {
  const root = document.getElementById('modal-root');
  root.classList.add('hide');
  root.setAttribute('aria-hidden', 'true');
  root.replaceChildren();
}

function showModal(label, children) {
  const root = document.getElementById('modal-root');
  const card = el(
    'div',
    { className: 'modal-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': label },
    children
  );
  root.replaceChildren(card);
  root.classList.remove('hide');
  root.setAttribute('aria-hidden', 'false');
}

function openInstallGuideModal() {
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

  showModal('Add Kanea to Home Screen', [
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
    el('button', { type: 'button', className: 'btn btn-full', onclick: closeModal }, 'Got it'),
  ]);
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

function openMeterModal(existing = null, defaultType = 'electricity') {
  const isEdit = Boolean(existing);
  let activeType = existing ? existing.type : defaultType;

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
                      balance: fd.balance,
                      daily_use: fd.daily_use,
                    }
                  : {
                      name: fd.name,
                      meter_no: fd.meter_no,
                      used_this_month: fd.used_this_month,
                      monthly_use: fd.monthly_use,
                      due_day: fd.due_day,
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
                      balance: fd.balance,
                      daily_use: fd.daily_use,
                    }
                  : {
                      type: 'water',
                      name: fd.name,
                      meter_no: fd.meter_no,
                      used_this_month: fd.used_this_month,
                      monthly_use: fd.monthly_use,
                      due_day: fd.due_day,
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
            placeholder: isElec ? 'e.g. Main House ECG' : 'e.g. House Water',
            value: existing ? existing.name : '',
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
            placeholder: isElec ? 'Printed on meter card' : 'GWCL account number',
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
                required: true,
                placeholder: 'e.g. 32.5',
                className: 'input mono',
                value: existing ? existing.balance_kwh : '',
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
                required: true,
                placeholder: 'e.g. 5.5',
                className: 'input mono',
                value: existing ? existing.daily_use : '',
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
                  required: true,
                  placeholder: 'e.g. 0',
                  className: 'input mono',
                  value: existing ? existing.used_m3 : '',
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
                  required: true,
                  placeholder: 'e.g. 8',
                  className: 'input mono',
                  value: existing ? existing.monthly_use : '',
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
                required: true,
                placeholder: 'Day of month (1–28)',
                className: 'input mono',
                value: existing ? existing.due_day : '',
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

    showModal(isEdit ? 'Edit meter' : 'Add meter', [
      el(
        'div',
        { className: 'modal-head' },
        el('h2', { style: 'font-size:19px;' }, isEdit ? 'Edit meter' : 'Add a utility meter'),
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'aria-label': 'Close', onclick: closeModal }, icon('close', 18))
      ),
      form,
    ]);
  };

  renderModal();
}

async function openMeterDetailModal(m) {
  const isElec = m.type === 'electricity';
  const readingsBox = el('div', { className: 'alert-list' }, el('p', { className: 'mut' }, 'Loading readings...'));
  const errEl = el('p', { className: 'err-text', role: 'alert' });
  const submitBtn = el('button', { type: 'submit', className: 'btn' }, 'Log reading');

  const form = el(
    'form',
    {
      style: 'margin-bottom:18px;padding-bottom:18px;border-bottom:1px solid var(--line);',
      onsubmit: async (e) => {
        e.preventDefault();
        errEl.textContent = '';
        submitBtn.disabled = true;
        const fd = Object.fromEntries(new FormData(form));
        try {
          const res = await api(`/meters/${m.id}/readings`, {
            method: 'POST',
            body: {
              value: Number(fd.value),
              note: fd.note,
              update_daily_use: Boolean(form.querySelector('[name="update_daily_use"]') && form.querySelector('[name="update_daily_use"]').checked),
            },
          });
          await refreshWorkspace();
          const obs = res.observed_daily_use ? ` (observed ${res.observed_daily_use} kWh/day)` : '';
          toast(`Reading saved${obs}`);
          closeModal();
          render();
        } catch (err) {
          errEl.textContent = err.message;
          submitBtn.disabled = false;
        }
      },
    },
    el('div', { className: 'field-row' },
      el('div', { className: 'field' },
        el('label', { for: 'r-val' }, isElec ? 'Meter balance reading (kWh)' : 'Water used this month (m³)'),
        el('input', {
          id: 'r-val',
          name: 'value',
          type: 'number',
          step: '0.1',
          min: '0',
          className: 'input mono',
          required: true,
          value: isElec ? m.balance_kwh : m.used_m3,
        })
      ),
      el('div', { className: 'field' },
        el('label', { for: 'r-note' }, 'Note (optional)'),
        el('input', {
          id: 'r-note',
          name: 'note',
          className: 'input',
          maxlength: 100,
          placeholder: 'Optional check note',
        })
      )
    ),
    isElec
      ? el('label', { className: 'check-row', style: 'margin-bottom:8px;' },
          el('input', { type: 'checkbox', name: 'update_daily_use', checked: true }),
          'Auto-update daily kWh average from previous reading'
        )
      : null,
    errEl,
    submitBtn
  );

  showModal(m.name, [
    el(
      'div',
      { className: 'modal-head' },
      el('div', {},
        el('h2', { style: 'font-size:19px;' }, m.name),
        el('div', { className: 'mut' }, `${isElec ? 'Electricity' : 'Water'}${m.meter_no ? ' · ' + m.meter_no : ''}`)
      ),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'aria-label': 'Close', onclick: closeModal }, icon('close', 18))
    ),
    form,
    el('div', { style: 'font-weight:600;font-size:14px;margin-bottom:10px;' }, 'Recent meter readings'),
    readingsBox,
  ]);

  try {
    const list = await api(`/meters/${m.id}/readings`);
    if (!list.length) {
      readingsBox.replaceChildren(el('p', { className: 'mut', style: 'margin:0;' }, 'No logged readings yet.'));
    } else {
      readingsBox.replaceChildren(
        ...list.slice(0, 8).map((r) =>
          el('div', { className: 'alert-row' },
            el('div', {},
              el('div', { className: 'alert-title' }, fdt(r.created_at)),
              r.note ? el('div', { className: 'alert-msg' }, r.note) : null
            ),
            el('span', { className: 'mono', style: 'font-weight:600;' }, `${r.value} ${isElec ? 'kWh' : 'm³'}`)
          )
        )
      );
    }
  } catch (err) {
    readingsBox.replaceChildren(el('p', { className: 'err-text', style: 'margin:0;' }, err.message));
  }
}

function openTariffModal() {
  const elecBands = (S.tariffs.electricity || []).map((b) => ({
    band_from: b.band_from,
    band_to: b.band_to,
    rate_ghs: b.rate_ghs,
    note: b.note || '',
  }));
  const waterBands = (S.tariffs.water || []).map((b) => ({
    band_from: b.band_from,
    band_to: b.band_to,
    rate_ghs: b.rate_ghs,
    note: b.note || '',
  }));

  if (!elecBands.length) elecBands.push({ band_from: 0, band_to: null, rate_ghs: '', note: '' });
  if (!waterBands.length) waterBands.push({ band_from: 0, band_to: null, rate_ghs: '', note: '' });

  const renderModal = () => {
    const errEl = el('p', { className: 'err-text', role: 'alert' });
    const saveBtn = el('button', { type: 'submit', className: 'btn' }, 'Save tariff rates');

    function bandSection(title, list, unit) {
      return el(
        'div',
        { style: 'margin-bottom:18px;padding-bottom:14px;border-bottom:1px solid var(--line);' },
        el(
          'div',
          { style: 'display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;' },
          el('div', { style: 'font-weight:600;font-size:14px;' }, title),
          list.length < 6
            ? el('button', {
                type: 'button',
                className: 'btn btn-secondary btn-sm',
                onclick: () => {
                  const last = list[list.length - 1];
                  const nextFrom = last && last.band_to != null && last.band_to !== '' ? Number(last.band_to) : (last ? Number(last.band_from) + 5 : 0);
                  if (last && (last.band_to == null || last.band_to === '')) {
                    last.band_to = nextFrom;
                  }
                  list.push({ band_from: nextFrom, band_to: null, rate_ghs: '', note: '' });
                  renderModal();
                },
              }, '+ Add band')
            : null
        ),
        list.map((b, idx) =>
          el(
            'div',
            { style: 'display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:8px;align-items:end;margin-bottom:8px;' },
            el('div', {},
              idx === 0 ? el('label', { style: 'display:block;font-size:11px;color:var(--mut);margin-bottom:4px;' }, `From (${unit})`) : null,
              el('input', {
                type: 'number',
                step: '0.1',
                min: '0',
                required: true,
                className: 'input mono',
                value: b.band_from,
                oninput: (e) => { b.band_from = e.target.value; },
              })
            ),
            el('div', {},
              idx === 0 ? el('label', { style: 'display:block;font-size:11px;color:var(--mut);margin-bottom:4px;' }, `To (blank = ∞)`) : null,
              el('input', {
                type: 'number',
                step: '0.1',
                min: '0.1',
                placeholder: '∞',
                className: 'input mono',
                value: b.band_to == null ? '' : b.band_to,
                oninput: (e) => { b.band_to = e.target.value === '' ? null : e.target.value; },
              })
            ),
            el('div', {},
              idx === 0 ? el('label', { style: 'display:block;font-size:11px;color:var(--mut);margin-bottom:4px;' }, `GH₵ / ${unit}`) : null,
              el('input', {
                type: 'number',
                step: '0.01',
                min: '0.01',
                required: true,
                className: 'input mono',
                value: b.rate_ghs,
                oninput: (e) => { b.rate_ghs = e.target.value; },
              })
            ),
            list.length > 1
              ? el('button', {
                  type: 'button',
                  className: 'btn btn-ghost btn-sm',
                  'aria-label': 'Remove band',
                  onclick: () => {
                    list.splice(idx, 1);
                    renderModal();
                  },
                }, icon('close', 16))
              : el('span', {})
          )
        )
      );
    }

    const form = el(
      'form',
      {
        onsubmit: async (e) => {
          e.preventDefault();
          errEl.textContent = '';
          saveBtn.disabled = true;
          try {
            await api('/my-tariffs', {
              method: 'PUT',
              body: {
                electricity_bands: elecBands.map((b) => ({
                  band_from: Number(b.band_from),
                  band_to: b.band_to == null || b.band_to === '' ? null : Number(b.band_to),
                  rate_ghs: Number(b.rate_ghs),
                  note: b.band_to == null || b.band_to === '' ? `Above ${b.band_from} kWh` : `${b.band_from}–${b.band_to} kWh`,
                })),
                water_bands: waterBands.map((b) => ({
                  band_from: Number(b.band_from),
                  band_to: b.band_to == null || b.band_to === '' ? null : Number(b.band_to),
                  rate_ghs: Number(b.rate_ghs),
                  note: b.band_to == null || b.band_to === '' ? `Above ${b.band_from} m³` : `${b.band_from}–${b.band_to} m³`,
                })),
              },
            });
            await refreshWorkspace();
            toast('Custom tariff rates saved');
            closeModal();
            render();
          } catch (err) {
            errEl.textContent = err.message;
            saveBtn.disabled = false;
          }
        },
      },
      bandSection('Electricity tariff bands (ECG)', elecBands, 'kWh'),
      bandSection('Water tariff bands (GWCL)', waterBands, 'm³'),
      errEl,
      el('div', { style: 'display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:8px;' },
        el('button', {
          type: 'button',
          className: 'btn btn-ghost btn-sm',
          onclick: async () => {
            await api('/my-tariffs', { method: 'DELETE' });
            await refreshWorkspace();
            toast('Reset to PURC benchmark defaults');
            closeModal();
            render();
          },
        }, 'Reset to defaults'),
        el('div', { style: 'display:flex;gap:10px;' },
          el('button', { type: 'button', className: 'btn btn-secondary', onclick: closeModal }, 'Cancel'),
          saveBtn
        )
      )
    );

    showModal('Customize Utility Tariffs', [
      el(
        'div',
        { className: 'modal-head' },
        el('h2', { style: 'font-size:19px;' }, 'Customize Utility Tariffs'),
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'aria-label': 'Close', onclick: closeModal }, icon('close', 18))
      ),
      form,
    ]);
  };

  renderModal();
}

function openPayWaterModal(m) {
  const errEl = el('p', { className: 'err-text', role: 'alert' });
  const submitBtn = el('button', { type: 'submit', className: 'btn' }, 'Confirm payment');

  const form = el(
    'form',
    {
      onsubmit: async (e) => {
        e.preventDefault();
        errEl.textContent = '';
        submitBtn.disabled = true;
        const fd = Object.fromEntries(new FormData(form));
        try {
          await api(`/meters/${m.id}/pay-bill`, {
            method: 'POST',
            body: { amount_ghs: Number(fd.amount_ghs), note: fd.note },
          });
          await refreshWorkspace();
          toast(`Bill marked paid for ${m.name}`);
          closeModal();
          render();
        } catch (err) {
          errEl.textContent = err.message;
          submitBtn.disabled = false;
        }
      },
    },
    el('div', { className: 'field' },
      el('label', { for: 'pw-amt' }, 'Amount paid (GH₵)'),
      el('input', { id: 'pw-amt', name: 'amount_ghs', type: 'number', step: '0.01', min: '0.5', className: 'input mono', required: true, value: m.estimated_bill })
    ),
    el('div', { className: 'field' },
      el('label', { for: 'pw-note' }, 'Receipt note (optional)'),
      el('input', { id: 'pw-note', name: 'note', className: 'input', maxlength: 100, placeholder: 'Payment channel or reference' })
    ),
    errEl,
    el('div', { style: 'display:flex;justify-content:flex-end;gap:10px;' },
      el('button', { type: 'button', className: 'btn btn-secondary', onclick: closeModal }, 'Cancel'),
      submitBtn
    )
  );

  showModal(`Pay ${m.name}`, [
    el('div', { className: 'modal-head' },
      el('div', {},
        el('h2', { style: 'font-size:19px;' }, `Pay ${m.name}`),
        el('div', { className: 'mut' }, 'Resets current month usage to 0 m³ and logs payment')
      ),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'aria-label': 'Close', onclick: closeModal }, icon('close', 18))
    ),
    form,
  ]);
}

function openEditPurchaseModal(p) {
  const errEl = el('p', { className: 'err-text', role: 'alert' });
  const submitBtn = el('button', { type: 'submit', className: 'btn' }, 'Save transaction');
  const unitLabel = p.meter_type === 'electricity' ? 'kWh' : 'm³';

  const form = el(
    'form',
    {
      onsubmit: async (e) => {
        e.preventDefault();
        errEl.textContent = '';
        submitBtn.disabled = true;
        const fd = Object.fromEntries(new FormData(form));
        try {
          await api(`/purchases/${p.id}`, {
            method: 'PATCH',
            body: {
              amount_ghs: Number(fd.amount_ghs),
              units: Number(fd.units),
              note: fd.note,
              created_at: fd.date ? `${fd.date}T12:00:00.000Z` : undefined,
            },
          });
          await refreshWorkspace();
          toast('Transaction updated');
          closeModal();
          render();
        } catch (err) {
          errEl.textContent = err.message;
          submitBtn.disabled = false;
        }
      },
    },
    el('div', { className: 'field-row' },
      el('div', { className: 'field' },
        el('label', { for: 'ep-amt' }, 'Amount (GH₵)'),
        el('input', { id: 'ep-amt', name: 'amount_ghs', type: 'number', step: '0.01', min: '0.01', className: 'input mono', required: true, value: p.amount_ghs })
      ),
      el('div', { className: 'field' },
        el('label', { for: 'ep-units' }, `Units (${unitLabel})`),
        el('input', { id: 'ep-units', name: 'units', type: 'number', step: '0.01', min: '0', className: 'input mono', required: true, value: p.units })
      )
    ),
    el('div', { className: 'field-row' },
      el('div', { className: 'field' },
        el('label', { for: 'ep-date' }, 'Date'),
        el('input', { id: 'ep-date', name: 'date', type: 'date', className: 'input mono', required: true, value: p.created_at.slice(0, 10) })
      ),
      el('div', { className: 'field' },
        el('label', { for: 'ep-note' }, 'Receipt note'),
        el('input', { id: 'ep-note', name: 'note', className: 'input', maxlength: 100, value: p.note || '' })
      )
    ),
    errEl,
    el('div', { style: 'display:flex;justify-content:flex-end;gap:10px;' },
      el('button', { type: 'button', className: 'btn btn-secondary', onclick: closeModal }, 'Cancel'),
      submitBtn
    )
  );

  showModal('Edit transaction', [
    el('div', { className: 'modal-head' },
      el('div', {},
        el('h2', { style: 'font-size:19px;' }, `Edit ${p.meter_name}`),
        el('div', { className: 'mut' }, p.meter_type === 'electricity' ? 'Updates purchase record and adjusts meter kWh balance' : 'Updates water bill payment record')
      ),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', 'aria-label': 'Close', onclick: closeModal }, icon('close', 18))
    ),
    form,
  ]);
}

/* ---------- Components ---------- */
function renderMeterCard(m, index = 0) {
  const isElec = m.type === 'electricity';
  const statusLabel = STATUS_LABELS[m.type][m.status] || 'Normal';
  const statusCls = STATUS_CLS[m.status] || 'g';

  const pct = isElec
    ? Math.min(100, Math.max(4, (m.days_left / 14) * 100))
    : Math.min(100, Math.max(4, (m.used_m3 / Math.max(m.monthly_use, 0.1)) * 100));

  const metaParts = [isElec ? 'Electricity' : 'Water'];
  if (m.meter_no) metaParts.push(m.meter_no);
  metaParts.push(isElec ? `${m.daily_use} kWh/day` : `${m.used_m3} / ${m.monthly_use} m³`);

  const detailText = isElec
    ? (m.days_left < 1
        ? `Under 1 day left · Finishes ${fdtFull(m.runs_out_on)}`
        : `About ${r1(m.days_left)} days left · Finishes ${fdtFull(m.runs_out_on)}`)
    : m.water_balance_m3 > 0
      ? `Water credit ${m.water_balance_m3} m³ (~${m.water_days_left}d) · Finishes ${fdtFull(m.water_runs_out_on)} · Bill due ${fdt(m.due_on)}`
      : `Projected bill ${gh(m.estimated_bill)} · Due ${fdt(m.due_on)} (${m.days_to_due} days)`;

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
      el('span', { className: 'meter-metric-val' }, isElec ? String(m.balance_kwh) : (m.water_balance_m3 > 0 ? `${m.water_balance_m3} m³` : gh(m.bill_so_far))),
      el('span', { className: 'meter-metric-unit' }, isElec ? 'kWh left' : (m.water_balance_m3 > 0 ? `credit left · Bill ${gh(m.bill_so_far)}` : 'billed so far'))
    ),
    el(
      'div',
      { className: 'track' },
      el('div', { className: `track-fill ${statusCls}`, style: `width:${pct}%` })
    ),
    el('div', { className: 'meter-detail' }, detailText),
    el(
      'div',
      { className: 'meter-foot' },
      el('div', { style: 'display:flex;gap:8px;' },
        el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onclick: () => openMeterDetailModal(m) }, 'Log reading'),
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onclick: () => openMeterModal(m) }, 'Edit')
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn-sm',
          onclick: () => {
            S.buyUtility = m.type;
            S.buyMeterId = m.id;
            S.tab = 'buy';
            render();
          },
        },
        isElec ? 'Top up credit' : 'Buy water'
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
        el('h3', {}, 'Set up your household meters'),
        el('p', { className: 'mut', style: 'margin:0 auto 18px;max-width:44ch;' }, 'Add your ECG prepaid electricity meter or GWCL water meter with your actual current balance and daily usage to begin live tracking.'),
        el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:center;gap:10px;' },
          el('button', { type: 'button', className: 'btn', onclick: () => openMeterModal(null, 'electricity') }, 'Add Electricity Meter'),
          el('button', { type: 'button', className: 'btn btn-secondary', onclick: () => openMeterModal(null, 'water') }, 'Add Water Meter'),
          el('button', { type: 'button', className: 'btn btn-ghost', onclick: openTariffModal }, 'Review Tariff Rates')
        )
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

function renderFinishPreviewBox({ utility, meter, units, cost, purchasedAt, customDailyRate }) {
  const isElec = utility === 'electricity';
  const unitLabel = isElec ? 'kWh' : 'm³';
  const currentBal = meter ? (isElec ? meter.balance_kwh : (meter.water_balance_m3 || 0)) : 0;
  const dailyRate = customDailyRate > 0 ? customDailyRate : (meter ? getMeterDailyRate(meter) : (isElec ? 5 : 0.3));

  const fc = calcPurchaseFinishDates({
    currentBalance: currentBal,
    addedUnits: units,
    dailyRate,
    purchasedAt,
  });

  const totalSpan = Math.max(0.1, fc.existingDays + fc.addedDays);
  const existingPct = Math.round((fc.existingDays / totalSpan) * 100);
  const addedPct = 100 - existingPct;

  return [
    el('div', { className: 'mut' }, 'Purchase & Finish Date Forecast'),
    el('div', { className: 'meter-metric', style: 'margin:6px 0 8px;' },
      el('span', { className: 'meter-metric-val' }, `${isElec ? r1(units) : r2(units)} ${unitLabel}`),
      el('span', { className: 'meter-metric-unit' }, `for ${gh(cost)} · ${r2(dailyRate)} ${unitLabel}/day`)
    ),
    el('div', { className: 'finish-date-grid' },
      el('div', {},
        el('div', { className: 'finish-date-label' }, 'This purchase finishes on'),
        el('div', { className: 'finish-date-value' }, fdtFull(fc.purchaseFinishOn)),
        el('div', { className: 'finish-date-sub' }, `Lasts ~${fc.addedDays} day(s) from purchase date`)
      ),
      el('div', {},
        el('div', { className: 'finish-date-label' }, meter ? 'Combined meter finish date' : 'Estimated finish date'),
        el('div', { className: 'finish-date-value' }, fdtFull(fc.meterFinishOn)),
        el('div', { className: 'finish-date-sub' }, meter
          ? `New balance ${isElec ? r1(fc.newBalance) : r2(fc.newBalance)} ${unitLabel} (~${fc.totalDays} days)`
          : `At ${r2(dailyRate)} ${unitLabel}/day`)
      )
    ),
    el('div', { className: 'finish-timeline' },
      el('div', { className: 'finish-timeline-track' },
        existingPct > 0 ? el('div', { className: 'finish-timeline-existing', style: `width:${existingPct}%` }) : null,
        el('div', { className: `finish-timeline-added ${isElec ? '' : 'water'}`, style: `width:${addedPct}%` })
      ),
      el('div', { className: 'finish-timeline-labels' },
        el('span', {}, `Start: ${fdt(purchasedAt ? `${purchasedAt}T12:00:00` : Date.now())}`),
        meter && currentBal > 0 ? el('span', {}, `Existing: +${fc.existingDays}d`) : null,
        el('span', {}, `Finish: ${fdtFull(fc.meterFinishOn)}`)
      )
    ),
  ];
}

function viewBuy() {
  const isElec = S.buyUtility === 'electricity';
  const unitLabel = isElec ? 'kWh' : 'm³';
  const metersForUtility = S.meters.filter((m) => m.type === S.buyUtility);
  const activeBands = isElec ? (S.tariffs.electricity || []) : (S.tariffs.water || []);
  const primaryRate = activeBands[0] ? activeBands[0].rate_ghs : 0;
  const isUnitsMode = S.buyMode === 'k';

  const selectedMeter = metersForUtility.find((m) => String(m.id) === String(S.buyMeterId)) || metersForUtility[0] || null;
  if (selectedMeter) S.buyMeterId = selectedMeter.id;

  const previewEl = el('div', { className: 'calc-summary' });
  const errEl = el('p', { className: 'err-text', role: 'alert' });
  const amtInput = el('input', {
    id: 'buy-amt',
    type: 'number',
    step: isElec ? '0.1' : '0.01',
    min: '0.1',
    className: 'input input-lg',
    placeholder: isUnitsMode ? `0.0 ${unitLabel}` : '0.00 GH₵',
    value: S.buyValue,
    required: true,
  });
  const dateInput = el('input', {
    id: 'buy-date',
    name: 'purchased_at',
    type: 'date',
    className: 'input mono',
    value: new Date().toISOString().slice(0, 10),
  });
  const noteInput = el('input', {
    id: 'buy-note',
    name: 'note',
    className: 'input',
    maxlength: 100,
    placeholder: isElec ? 'Optional vendor or STS token reference' : 'Optional water vendor, tanker, or receipt note',
  });

  function updateCalc() {
    const val = parseFloat(amtInput.value) || 0;
    S.buyValue = amtInput.value;
    if (val <= 0 || !activeBands.length) {
      previewEl.replaceChildren(
        el('div', { className: 'mut' }, `Enter an amount or tap a quick value above to calculate ${unitLabel} units and see the exact date your ${isElec ? 'electricity' : 'water'} will finish.`)
      );
      return;
    }

    const m = metersForUtility.find((x) => String(x.id) === String(S.buyMeterId)) || null;
    const units = isUnitsMode
      ? val
      : (isElec ? calcElecUnitsFromAmount(val) : calcWaterUnitsFromAmount(val));
    const cost = isUnitsMode
      ? (isElec ? calcElecCostFromUnits(val) : calcWaterCostFromUnits(val))
      : val;

    previewEl.replaceChildren(
      ...renderFinishPreviewBox({
        utility: S.buyUtility,
        meter: m,
        units,
        cost,
        purchasedAt: dateInput.value,
      })
    );
  }

  amtInput.addEventListener('input', updateCalc);
  dateInput.addEventListener('input', updateCalc);
  updateCalc();

  const submitBtn = el('button', { type: 'submit', className: 'btn btn-full' }, isElec ? 'Record electricity purchase' : 'Record water purchase');

  const utilityTabs = el('div', { className: 'seg', style: 'margin-bottom:16px;' },
    el('button', {
      type: 'button',
      className: isElec ? 'on' : '',
      onclick: () => { S.buyUtility = 'electricity'; S.buyMeterId = null; S.buyValue = ''; render(); },
    }, 'Electricity (ECG)'),
    el('button', {
      type: 'button',
      className: !isElec ? 'on' : '',
      onclick: () => { S.buyUtility = 'water'; S.buyMeterId = null; S.buyValue = ''; render(); },
    }, 'Water (GWCL / Prepaid)')
  );

  const buyForm = metersForUtility.length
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
              const body = {
                ...(isUnitsMode ? { units: val } : { amount_ghs: val }),
                note: noteInput.value.trim() || undefined,
                purchased_at: dateInput.value ? `${dateInput.value}T12:00:00.000Z` : undefined,
              };
              const r = await api(`/meters/${S.buyMeterId}/purchases`, { method: 'POST', body });
              S.buyValue = '';
              await refreshWorkspace();
              const finishTxt = r.forecast && r.forecast.meter_finish_on ? ` · Finishes ${fdtFull(r.forecast.meter_finish_on)}` : '';
              toast(`Added ${r.units} ${unitLabel} (${gh(r.amount_ghs)})${finishTxt}`);
              S.tab = 'forecast';
              render();
            } catch (err) {
              errEl.textContent = err.message;
              submitBtn.disabled = false;
            }
          },
        },
        utilityTabs,
        el('div', { className: 'panel-head' },
          el('div', {},
            el('h2', { className: 'panel-title' }, isElec ? 'Electricity credit top-up' : 'Water credit top-up'),
            el('div', { className: 'meta-line' }, `Calculate ${unitLabel}, update meter balance, and preview the exact finish date`)
          ),
          el('div', { className: 'seg' },
            el('button', {
              type: 'button',
              className: !isUnitsMode ? 'on' : '',
              onclick: () => { S.buyMode = 'c'; S.buyValue = ''; render(); },
            }, 'Pay GH₵'),
            el('button', {
              type: 'button',
              className: isUnitsMode ? 'on' : '',
              onclick: () => { S.buyMode = 'k'; S.buyValue = ''; render(); },
            }, `Buy ${unitLabel}`)
          )
        ),
        el('div', { className: 'field' },
          el('label', { for: 'buy-meter' }, isElec ? 'Electricity meter' : 'Water meter'),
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
            metersForUtility.map((m) =>
              el(
                'option',
                { value: m.id, selected: String(m.id) === String(S.buyMeterId) },
                isElec
                  ? `${m.name} (${m.balance_kwh} kWh left)`
                  : `${m.name} (${m.water_balance_m3 > 0 ? `${m.water_balance_m3} m³ left` : `${m.monthly_use} m³/mo`})`
              )
            )
          )
        ),
        el('div', { className: 'field' },
          el('label', { for: 'buy-amt' }, isUnitsMode ? `Units to buy (${unitLabel})` : 'Amount paid (GH₵)'),
          amtInput,
          el(
            'div',
            { className: 'preset-row' },
            (isUnitsMode
              ? (isElec ? [15, 30, 50, 100] : [2, 5, 10, 15])
              : [20, 50, 100, 200]
            ).map((v) =>
              el('button', {
                type: 'button',
                className: 'preset-btn',
                onclick: () => {
                  amtInput.value = v;
                  updateCalc();
                },
              }, isUnitsMode ? `${v} ${unitLabel}` : `GH₵ ${v}`)
            )
          )
        ),
        el('div', { className: 'field-row' },
          el('div', { className: 'field' }, el('label', { for: 'buy-date' }, 'Purchase date'), dateInput),
          el('div', { className: 'field' }, el('label', { for: 'buy-note' }, 'Receipt / reference note'), noteInput)
        ),
        el('div', { style: 'margin:12px 0 16px;' }, previewEl),
        errEl,
        submitBtn
      )
    : el(
        'div',
        { className: 'panel' },
        utilityTabs,
        el('div', { className: 'empty-box', style: 'padding:20px 10px;' },
          el('h3', {}, isElec ? 'No electricity meters yet' : 'No water meters yet'),
          el('p', { className: 'mut', style: 'margin:0 0 16px;' }, isElec
            ? 'Add a prepaid electricity meter to record purchases and see the exact date credit finishes.'
            : 'Add a water meter to buy water credit, track monthly m³ usage, and see the finish date.'),
          el('button', { type: 'button', className: 'btn', onclick: () => openMeterModal(null, S.buyUtility) }, isElec ? 'Add electricity meter' : 'Add water meter')
        )
      );

  const waterMeters = S.meters.filter((m) => m.type === 'water');
  const buySide = el(
    'div',
    { className: 'stack' },
    el(
      'div',
      { className: 'panel' },
      el('div', { className: 'panel-head', style: 'margin-bottom:8px;' },
        el('h3', { className: 'panel-title' }, isElec ? 'Electricity Tariff' : 'Water Tariff'),
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onclick: openTariffModal }, 'Customize')
      ),
      activeBands.length === 1
        ? el('div', { className: 'meter-metric', style: 'margin:4px 0 8px;' },
            el('span', { className: 'meter-metric-val' }, gh(primaryRate)),
            el('span', { className: 'meter-metric-unit' }, `per ${unitLabel}`)
          )
        : el('div', { style: 'margin-bottom:10px;' },
            activeBands.map((b) =>
              el('div', { className: 'band-row' },
                el('span', {}, `${b.band_from}–${b.band_to == null ? '∞' : b.band_to} ${unitLabel}`),
                el('span', { className: 'mono', style: 'font-weight:600;' }, `${gh(b.rate_ghs)}/${unitLabel}`)
              )
            )
          ),
      S.tariffs.note ? el('p', { className: 'mut', style: 'margin:0;' }, S.tariffs.note) : null
    ),
    el(
      'div',
      { className: 'panel' },
      el('div', { className: 'panel-head', style: 'margin-bottom:8px;' },
        el('h3', { className: 'panel-title' }, 'Finish Date Planner'),
        el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onclick: () => { S.tab = 'forecast'; render(); } }, 'Open tab')
      ),
      el('p', { className: 'mut', style: 'margin:0;' }, 'View when every electricity and water top-up finishes across all household meters.')
    ),
    el(
      'div',
      { className: 'panel' },
      el('h3', { className: 'panel-title', style: 'margin-bottom:12px;' }, 'Settle monthly GWCL bills'),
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
                    onclick: () => openPayWaterModal(m),
                  },
                  'Mark paid'
                )
              )
            )
          )
        : el('p', { className: 'mut', style: 'margin:0;' }, 'No water meters configured.')
    )
  );

  return el('div', { className: 'grid-main-side anim-enter' }, buyForm, buySide);
}

function viewForecast() {
  const elecMeters = S.meters.filter((m) => m.type === 'electricity');
  const waterMeters = S.meters.filter((m) => m.type === 'water');

  const soonestElec = elecMeters.slice().sort((a, b) => a.days_left - b.days_left)[0] || null;
  const waterWithCredit = waterMeters.filter((m) => m.water_balance_m3 > 0).sort((a, b) => a.water_days_left - b.water_days_left);
  const soonestWaterCredit = waterWithCredit[0] || null;
  const soonestWaterDue = waterMeters.slice().sort((a, b) => a.days_to_due - b.days_to_due)[0] || null;

  const isElec = S.forecastUtility === 'electricity';
  const unitLabel = isElec ? 'kWh' : 'm³';
  const metersForUtility = isElec ? elecMeters : waterMeters;
  const selectedMeter = S.forecastMeterId === 'custom'
    ? null
    : (metersForUtility.find((m) => String(m.id) === String(S.forecastMeterId)) || metersForUtility[0] || null);
  if (S.forecastMeterId !== 'custom' && selectedMeter) {
    S.forecastMeterId = selectedMeter.id;
  }

  const defaultDailyRate = selectedMeter
    ? getMeterDailyRate(selectedMeter)
    : (isElec ? 5.0 : 0.3);
  const activeRateVal = S.forecastDailyRate ? parseFloat(S.forecastDailyRate) : defaultDailyRate;

  const isUnitsMode = S.forecastMode === 'u';
  const amtInput = el('input', {
    id: 'fc-amt',
    type: 'number',
    step: isElec ? '0.1' : '0.01',
    min: '0.1',
    className: 'input input-lg',
    placeholder: isUnitsMode ? `0.0 ${unitLabel}` : '0.00 GH₵',
    value: S.forecastValue,
  });
  const rateInput = el('input', {
    id: 'fc-rate',
    type: 'number',
    step: '0.05',
    min: '0.05',
    className: 'input mono',
    value: S.forecastDailyRate || String(r2(defaultDailyRate)),
  });
  const startInput = el('input', {
    id: 'fc-date',
    type: 'date',
    className: 'input mono',
    value: S.forecastStartDate || new Date().toISOString().slice(0, 10),
  });
  const previewBox = el('div', { className: 'calc-summary', style: 'margin-top:14px;' });
  const errEl = el('p', { className: 'err-text', role: 'alert' });
  const recordBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-full',
      style: 'margin-top:12px;',
      onclick: async () => {
        if (!selectedMeter) {
          openMeterModal(null, S.forecastUtility);
          return;
        }
        errEl.textContent = '';
        recordBtn.disabled = true;
        try {
          const val = parseFloat(amtInput.value) || 0;
          if (val <= 0) throw new Error('Enter an amount above 0 to record');
          const r = await api(`/meters/${selectedMeter.id}/purchases`, {
            method: 'POST',
            body: {
              ...(isUnitsMode ? { units: val } : { amount_ghs: val }),
              purchased_at: startInput.value ? `${startInput.value}T12:00:00.000Z` : undefined,
            },
          });
          await refreshWorkspace();
          const finishTxt = r.forecast && r.forecast.meter_finish_on ? ` · Finishes ${fdtFull(r.forecast.meter_finish_on)}` : '';
          toast(`Recorded ${r.units} ${unitLabel}${finishTxt}`);
          render();
        } catch (err) {
          errEl.textContent = err.message;
          recordBtn.disabled = false;
        }
      },
    },
    selectedMeter ? `Record this ${isElec ? 'electricity' : 'water'} purchase` : `Add ${isElec ? 'electricity' : 'water'} meter to save`
  );

  function updateForecastCalc() {
    const val = parseFloat(amtInput.value) || 0;
    const rate = parseFloat(rateInput.value) || defaultDailyRate;
    S.forecastValue = amtInput.value;
    S.forecastDailyRate = rateInput.value;
    S.forecastStartDate = startInput.value;

    if (val <= 0) {
      previewBox.replaceChildren(
        el('div', { className: 'mut' }, `Enter an amount in GH₵ or ${unitLabel} to calculate the exact date your credit will finish.`)
      );
      return;
    }

    const units = isUnitsMode
      ? val
      : (isElec ? calcElecUnitsFromAmount(val) : calcWaterUnitsFromAmount(val));
    const cost = isUnitsMode
      ? (isElec ? calcElecCostFromUnits(val) : calcWaterCostFromUnits(val))
      : val;

    previewBox.replaceChildren(
      ...renderFinishPreviewBox({
        utility: S.forecastUtility,
        meter: selectedMeter,
        units,
        cost,
        purchasedAt: startInput.value,
        customDailyRate: rate,
      })
    );
  }

  amtInput.addEventListener('input', updateForecastCalc);
  rateInput.addEventListener('input', updateForecastCalc);
  startInput.addEventListener('input', updateForecastCalc);
  updateForecastCalc();

  const banner = el(
    'section',
    { className: 'finish-banner' },
    el('div', { className: 'panel-head', style: 'margin-bottom:14px;' },
      el('div', {},
        el('h2', { className: 'panel-title', style: 'font-size:20px;' }, 'Electricity & Water Finish Dates'),
        el('div', { className: 'meta-line' }, 'Know the exact date each top-up finishes based on your household burn rate')
      ),
      el('button', { type: 'button', className: 'btn btn-sm', onclick: () => { S.tab = 'buy'; render(); } }, 'Buy credit')
    ),
    el('div', { className: 'kpi-grid', style: 'margin-bottom:0;' },
      el('div', { className: 'kpi-cell' },
        el('div', { className: 'kpi-label' }, 'Next electricity finish'),
        el('div', { className: 'kpi-value', style: 'font-size:20px;' }, soonestElec ? fdtFull(soonestElec.runs_out_on) : 'No ECG meter'),
        el('div', { className: 'kpi-sub' }, soonestElec ? `${soonestElec.name} · ~${r1(soonestElec.days_left)} days left` : 'Add an electricity meter')
      ),
      el('div', { className: 'kpi-cell' },
        el('div', { className: 'kpi-label' }, 'Next water credit finish'),
        el('div', { className: 'kpi-value', style: 'font-size:20px;' }, soonestWaterCredit ? fdtFull(soonestWaterCredit.water_runs_out_on) : (soonestWaterDue ? fdtFull(soonestWaterDue.due_on) : 'No water meter')),
        el('div', { className: 'kpi-sub' }, soonestWaterCredit
          ? `${soonestWaterCredit.name} · ~${soonestWaterCredit.water_days_left} days left`
          : (soonestWaterDue ? `Next GWCL due date · ${soonestWaterDue.days_to_due}d` : 'Add a water meter'))
      ),
      el('div', { className: 'kpi-cell' },
        el('div', { className: 'kpi-label' }, 'Daily electricity burn'),
        el('div', { className: 'kpi-value', style: 'font-size:20px;' }, `${r1(elecMeters.reduce((s, m) => s + Number(m.daily_use || 0), 0))} kWh/d`),
        el('div', { className: 'kpi-sub' }, `${elecMeters.length} electricity meter(s)`)
      ),
      el('div', { className: 'kpi-cell' },
        el('div', { className: 'kpi-label' }, 'Daily water burn'),
        el('div', { className: 'kpi-value', style: 'font-size:20px;' }, `${r2(waterMeters.reduce((s, m) => s + getMeterDailyRate(m), 0))} m³/d`),
        el('div', { className: 'kpi-sub' }, `${waterMeters.length} water meter(s)`)
      )
    )
  );

  const calculatorPanel = el(
    'div',
    { className: 'panel' },
    el('div', { className: 'panel-head' },
      el('div', {},
        el('h2', { className: 'panel-title' }, 'Finish Date Calculator'),
        el('div', { className: 'meta-line' }, 'Test any top-up amount to see the exact date it runs out')
      ),
      el('div', { className: 'seg' },
        el('button', {
          type: 'button',
          className: isElec ? 'on' : '',
          onclick: () => {
            S.forecastUtility = 'electricity';
            S.forecastMeterId = null;
            S.forecastDailyRate = '';
            render();
          },
        }, 'Electricity'),
        el('button', {
          type: 'button',
          className: !isElec ? 'on' : '',
          onclick: () => {
            S.forecastUtility = 'water';
            S.forecastMeterId = null;
            S.forecastDailyRate = '';
            render();
          },
        }, 'Water')
      )
    ),
    el('div', { className: 'field-row' },
      el('div', { className: 'field' },
        el('label', { for: 'fc-meter' }, 'Meter'),
        el('select', {
          id: 'fc-meter',
          className: 'select',
          onchange: (e) => {
            S.forecastMeterId = e.target.value;
            S.forecastDailyRate = '';
            render();
          },
        },
          metersForUtility.map((m) =>
            el('option', { value: m.id, selected: selectedMeter && String(m.id) === String(selectedMeter.id) },
              isElec ? `${m.name} (${m.balance_kwh} kWh)` : `${m.name} (${m.water_balance_m3 || 0} m³)`)
          ),
          el('option', { value: 'custom', selected: !selectedMeter }, 'Custom estimate (no meter balance)')
        )
      ),
      el('div', { className: 'field' },
        el('label', { for: 'fc-rate' }, `Daily usage (${unitLabel}/day)`),
        rateInput
      )
    ),
    el('div', { className: 'field' },
      el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;' },
        el('label', { for: 'fc-amt', style: 'margin:0;' }, isUnitsMode ? `Units (${unitLabel})` : 'Purchase amount (GH₵)'),
        el('div', { className: 'seg' },
          el('button', { type: 'button', className: !isUnitsMode ? 'on' : '', onclick: () => { S.forecastMode = 'c'; render(); } }, 'GH₵'),
          el('button', { type: 'button', className: isUnitsMode ? 'on' : '', onclick: () => { S.forecastMode = 'u'; render(); } }, unitLabel)
        )
      ),
      amtInput,
      el('div', { className: 'preset-row' },
        (isUnitsMode
          ? (isElec ? [20, 40, 60, 100] : [2, 5, 8, 12])
          : [20, 50, 100, 200]
        ).map((v) =>
          el('button', {
            type: 'button',
            className: 'preset-btn',
            onclick: () => { amtInput.value = v; updateForecastCalc(); },
          }, isUnitsMode ? `${v} ${unitLabel}` : `GH₵ ${v}`)
        )
      )
    ),
    el('div', { className: 'field' },
      el('label', { for: 'fc-date' }, 'Purchase start date'),
      startInput
    ),
    previewBox,
    errEl,
    recordBtn
  );

  const schedulePanel = el(
    'div',
    { className: 'panel' },
    el('div', { className: 'panel-head' },
      el('div', {},
        el('h2', { className: 'panel-title' }, 'Active Meter Finish Schedule'),
        el('div', { className: 'meta-line' }, `${S.meters.length} household meter(s) tracked`)
      ),
      el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onclick: () => openMeterModal(null) }, 'Add meter')
    ),
    S.meters.length
      ? el('div', { className: 'alert-list' },
          S.meters.map((m) => {
            const mElec = m.type === 'electricity';
            const finishDateStr = mElec
              ? fdtFull(m.runs_out_on)
              : (m.water_balance_m3 > 0 ? fdtFull(m.water_runs_out_on) : `Cycle due ${fdtFull(m.due_on)}`);
            const detailStr = mElec
              ? `${m.balance_kwh} kWh left · ${m.daily_use} kWh/day · ~${r1(m.days_left)} days`
              : (m.water_balance_m3 > 0
                  ? `${m.water_balance_m3} m³ credit · ${m.water_daily_m3} m³/day · ~${m.water_days_left} days`
                  : `Used ${m.used_m3} / ${m.monthly_use} m³ · Est. ${gh(m.estimated_bill)}`);
            return el('div', { className: 'alert-row' },
              el('div', {},
                el('div', { className: 'alert-title' }, `${m.name} · ${mElec ? 'Electricity' : 'Water'}`),
                el('div', { className: 'alert-msg' }, detailStr),
                el('div', { className: 'finish-date-sub', style: 'color:var(--accent-text);margin-top:4px;font-weight:600;' }, `Finishes: ${finishDateStr}`)
              ),
              el('button', {
                type: 'button',
                className: 'btn btn-secondary btn-sm',
                onclick: () => { S.buyUtility = m.type; S.buyMeterId = m.id; S.tab = 'buy'; render(); },
              }, 'Top up')
            );
          })
        )
      : el('p', { className: 'mut', style: 'margin:0;' }, 'Add an electricity or water meter to see live finish dates here.')
  );

  const historyPanel = el(
    'div',
    { className: 'panel', style: 'margin-top:20px;' },
    el('div', { className: 'panel-head' },
      el('div', {},
        el('h2', { className: 'panel-title' }, 'Purchase Finish Date Log'),
        el('div', { className: 'meta-line' }, 'Finish dates computed for every electricity & water purchase')
      ),
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onclick: () => { S.tab = 'usage'; render(); } }, 'Open full ledger')
    ),
    S.purchases.length
      ? el('div', { className: 'table-wrap' },
          el('table', { className: 'ledger-table' },
            el('thead', {},
              el('tr', {},
                el('th', {}, 'Bought On'),
                el('th', {}, 'Meter'),
                el('th', {}, 'Utility'),
                el('th', { className: 'num' }, 'Units'),
                el('th', { className: 'num' }, 'Amount'),
                el('th', { className: 'num' }, 'Duration'),
                el('th', {}, 'Finish Date'),
                el('th', {}, 'Status')
              )
            ),
            el('tbody', {},
              S.purchases.slice(0, 20).map((p) => {
                const u = p.meter_type === 'electricity' ? 'kWh' : 'm³';
                return el('tr', {},
                  el('td', { className: 'mono' }, fdt(p.created_at)),
                  el('td', { style: 'font-weight:500;color:var(--ink);' }, p.meter_name),
                  el('td', {}, p.meter_type === 'electricity' ? 'Electricity' : 'Water'),
                  el('td', { className: 'num mono' }, `${p.meter_type === 'electricity' ? r1(p.units) : r2(p.units)} ${u}`),
                  el('td', { className: 'num mono' }, gh(p.amount_ghs)),
                  el('td', { className: 'num mono' }, p.days_lasted != null ? `${p.days_lasted} d` : '—'),
                  el('td', { className: 'mono', style: 'font-weight:600;color:var(--ink);' }, p.estimated_finish_on ? fdtFull(p.estimated_finish_on) : '—'),
                  el('td', {}, el('span', { className: `status-label ${p.is_finished ? 'status-a' : 'status-g'}` }, p.is_finished ? 'Finished' : 'Active'))
                );
              })
            )
          )
        )
      : el('p', { className: 'mut', style: 'margin:0;' }, 'No purchases recorded yet. Record an electricity or water purchase above to see its finish date here.')
  );

  return el('div', { className: 'anim-enter' },
    banner,
    el('div', { className: 'grid-2' }, calculatorPanel, schedulePanel),
    historyPanel
  );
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
                  await api(`/meters/${m.id}/readings`, {
                    method: 'POST',
                    body: { value: parseFloat(usedInput.value) || 0, note: 'Water reading update' },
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
                  el('div', { className: 'meta-line' }, `${m.meter_no ? m.meter_no + ' · ' : ''}Usual ${m.monthly_use} m³/month · Pace ${m.pace_m3 ?? m.monthly_use} m³ · Due ${fdt(m.due_on)}`)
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
                  onclick: () => openPayWaterModal(m),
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
        el('button', { type: 'button', className: 'btn', onclick: () => openMeterModal(null, 'water') }, 'Add water meter')
      );

  const tariffPanel = el(
    'aside',
    { className: 'panel anim-stagger', style: '--i:1' },
    el('div', { className: 'panel-head', style: 'margin-bottom:8px;' },
      el('h3', { className: 'panel-title' }, 'GWCL Tiered Tariffs'),
      el('button', { type: 'button', className: 'btn btn-secondary btn-sm', onclick: openTariffModal }, 'Customize')
    ),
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
  const header = ['Date', 'Meter', 'Type', 'Units', 'Amount_GHS', 'Days_Lasted', 'Estimated_Finish_Date', 'Note'];
  const lines = [header.join(',')];
  for (const r of rows) {
    const safeName = `"${String(r.meter_name).replace(/"/g, '""')}"`;
    const safeNote = `"${String(r.note || '').replace(/"/g, '""')}"`;
    const finishDate = r.estimated_finish_on ? r.estimated_finish_on.slice(0, 10) : '';
    lines.push([r.created_at.slice(0, 10), safeName, r.meter_type, r.units, r.amount_ghs, r.days_lasted ?? '', finishDate, safeNote].join(','));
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

  const filterRows = () => S.purchases.filter((p) => {
    if (S.ledgerType !== 'all' && p.meter_type !== S.ledgerType) return false;
    if (S.ledgerSearch.trim()) {
      const q = S.ledgerSearch.trim().toLowerCase();
      const match = p.meter_name.toLowerCase().includes(q)
        || (p.meter_no || '').toLowerCase().includes(q)
        || (p.note || '').toLowerCase().includes(q);
      if (!match) return false;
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
    placeholder: 'Search meter or receipt note...',
    value: S.ledgerSearch,
    oninput: (e) => {
      S.ledgerSearch = e.target.value;
      renderLedgerBody();
    },
  });

  const tbody = el('tbody');
  const countLabel = el('div', { className: 'mut' });

  function renderLedgerBody() {
    const rows = filterRows();
    countLabel.textContent = `${rows.length} transaction(s)`;
    if (!rows.length) {
      tbody.replaceChildren(
        el('tr', {}, el('td', { colspan: 7, className: 'mut', style: 'text-align:center;padding:24px;' }, 'No matching transactions found.'))
      );
      return;
    }

    tbody.replaceChildren(
      ...rows.map((p) => {
        const isConfirming = S.confirmDeletePurchaseId === p.id;
        return el(
          'tr',
          {},
          el('td', { className: 'mono' }, fdt(p.created_at)),
          el('td', {},
            el('div', { style: 'font-weight:500;color:var(--ink);' }, p.meter_name),
            p.note ? el('div', { className: 'mut' }, p.note) : null
          ),
          el('td', {}, p.meter_type === 'electricity' ? 'Electricity' : 'Water'),
          el('td', { className: 'num mono' }, p.meter_type === 'electricity' ? `${r1(p.units)} kWh` : `${p.units} m³`),
          el('td', { className: 'num mono', style: 'font-weight:600;color:var(--ink);' }, gh(p.amount_ghs)),
          el('td', { className: 'mono' },
            p.estimated_finish_on
              ? el('div', {},
                  el('div', { style: 'font-weight:600;color:var(--accent-text);' }, fdtFull(p.estimated_finish_on)),
                  el('div', { className: 'mut' }, `${p.days_lasted}d`)
                )
              : '—'
          ),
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
              : el('span', { style: 'display:inline-flex;gap:6px;' },
                  el('button', {
                    type: 'button',
                    className: 'btn btn-secondary btn-sm',
                    onclick: () => openEditPurchaseModal(p),
                  }, 'Edit'),
                  el('button', {
                    type: 'button',
                    className: 'btn btn-ghost btn-sm',
                    onclick: () => { S.confirmDeletePurchaseId = p.id; renderLedgerBody(); },
                  }, 'Remove')
                )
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
          onclick: () => downloadLedgerCsv(filterRows()),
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
            el('th', {}, 'Finish Date'),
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
  const isGuest = !S.user || S.user.is_guest;
  const alertErr = el('p', { className: 'err-text', role: 'alert' });
  const alertSubmit = el('button', { type: 'submit', className: 'btn' }, 'Save alert preferences');
  const testFeedback = el('div', { className: 'mut', style: 'margin-top:10px;' });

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
          { v: 'app', l: 'In-app dashboard reminders' },
          { v: 'sms', l: isGuest ? 'SMS (create an account with phone number)' : 'SMS (Ghana networks)' },
        ].map((o) => el('option', { value: o.v, selected: a.channel === o.v }, o.l))
      )
    ),
    el('label', { className: 'check-row', style: 'margin-bottom:12px;' },
      el('input', { type: 'checkbox', name: 'enabled', checked: Boolean(a.enabled) }),
      'Enable automatic meter alerts'
    ),
    alertErr,
    el('div', { style: 'display:flex;flex-wrap:wrap;gap:10px;align-items:center;' },
      alertSubmit,
      el('button', {
        type: 'button',
        className: 'btn btn-secondary',
        onclick: async () => {
          alertErr.textContent = '';
          testFeedback.textContent = '';
          try {
            const res = await api('/alerts/check', { method: 'POST' });
            await refreshWorkspace();
            testFeedback.textContent = res.message;
            toast(res.dispatched > 0 ? 'Alerts dispatched' : 'Alerts checked');
          } catch (err) {
            alertErr.textContent = err.message;
          }
        },
      }, 'Check alerts now'),
      el('button', {
        type: 'button',
        className: 'btn btn-ghost btn-sm',
        onclick: async () => {
          alertErr.textContent = '';
          testFeedback.textContent = '';
          try {
            const res = await api('/alerts/test', { method: 'POST' });
            await refreshWorkspace();
            testFeedback.textContent = `Delivered to ${res.recipient}: ${res.message}`;
            toast('Test alert dispatched');
          } catch (err) {
            alertErr.textContent = err.message;
          }
        },
      }, 'Send test alert')
    ),
    testFeedback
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
          const body = { name: fd.name };
          if (!isGuest) body.phone = fd.phone;
          S.user = await api('/me', { method: 'PATCH', body });
          toast('Profile updated');
          render();
        } catch (err) {
          profileErr.textContent = err.message;
        }
      },
    },
    el('h2', { className: 'panel-title', style: 'margin-bottom:14px;' }, 'Account & appearance'),
    !isGuest && S.user && S.user.email
      ? el('div', { className: 'field' },
          el('label', {}, 'Account email'),
          el('div', { className: 'mut mono', style: 'padding:8px 0;' }, S.user.email)
        )
      : null,
    el('div', { className: 'field' },
      el('label', { for: 'p-name' }, 'Household / account name'),
      el('input', { id: 'p-name', name: 'name', className: 'input', maxlength: 80, value: S.user ? S.user.name : '' })
    ),
    !isGuest
      ? el('div', { className: 'field' },
          el('label', { for: 'p-phone' }, 'Ghana phone number for SMS alerts (optional)'),
          el('input', { id: 'p-phone', name: 'phone', type: 'tel', className: 'input mono', placeholder: '+233 XX XXX XXXX', value: S.user && S.user.phone ? S.user.phone : '' })
        )
      : null,
    el('div', { style: 'display:flex;flex-wrap:wrap;gap:10px;align-items:center;' },
      el('button', { type: 'submit', className: 'btn btn-secondary' }, 'Save profile'),
      el('button', { type: 'button', className: 'btn btn-secondary', onclick: toggleTheme }, 'Switch Light / Dark theme'),
      isGuest
        ? el('button', {
            type: 'button',
            className: 'btn',
            onclick: () => { S.authMode = 'register'; S.screen = 'auth'; render(); },
          }, 'Create account / Sign in')
        : null
    ),
    profileErr
  );

  const pwErr = el('p', { className: 'err-text', role: 'alert' });
  const pwSubmit = el('button', { type: 'submit', className: 'btn btn-secondary' }, 'Update password');
  const passwordForm = !isGuest && S.user && S.user.has_password
    ? el(
        'form',
        {
          className: 'panel',
          onsubmit: async (e) => {
            e.preventDefault();
            pwErr.textContent = '';
            pwSubmit.disabled = true;
            try {
              const fd = Object.fromEntries(new FormData(passwordForm));
              await api('/me/password', {
                method: 'PATCH',
                body: { current_password: fd.current_password, new_password: fd.new_password },
              });
              passwordForm.reset();
              toast('Password updated');
              pwSubmit.disabled = false;
            } catch (err) {
              pwErr.textContent = err.message;
              pwSubmit.disabled = false;
            }
          },
        },
        el('h2', { className: 'panel-title', style: 'margin-bottom:14px;' }, 'Change password'),
        el('div', { className: 'field-row' },
          el('div', { className: 'field' },
            el('label', { for: 'pw-cur' }, 'Current password'),
            el('input', { id: 'pw-cur', name: 'current_password', type: 'password', required: true, autocomplete: 'current-password', className: 'input' })
          ),
          el('div', { className: 'field' },
            el('label', { for: 'pw-new' }, 'New password (8+ characters)'),
            el('input', { id: 'pw-new', name: 'new_password', type: 'password', minlength: 8, required: true, autocomplete: 'new-password', className: 'input' })
          )
        ),
        pwErr,
        pwSubmit
      )
    : null;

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

  const alertLogCard = el(
    'div',
    { className: 'panel' },
    el('div', { className: 'panel-head' },
      el('h2', { className: 'panel-title' }, 'Alert log'),
      el('div', { style: 'display:flex;gap:8px;' },
        S.alertHistory.length
          ? el('button', {
              type: 'button',
              className: 'btn btn-ghost btn-sm',
              onclick: async () => {
                await api('/alerts/history/read', { method: 'POST' });
                await refreshWorkspace();
                toast('Marked alerts read');
                render();
              },
            }, 'Mark read')
          : null,
        el('button', { type: 'button', className: 'btn btn-ghost btn-sm', onclick: openTariffModal }, 'Customize tariffs')
      )
    ),
    S.alertHistory.length
      ? el('div', { className: 'alert-list' },
          S.alertHistory.slice(0, 6).map((n) =>
            el('div', { className: 'alert-row' },
              el('div', {},
                el('div', { className: 'alert-title' }, `${n.channel.toUpperCase()} · ${fdt(n.created_at)}`),
                el('div', { className: 'alert-msg' }, n.message)
              )
            )
          )
        )
      : el('p', { className: 'mut', style: 'margin:0;' }, 'No alerts dispatched yet.')
  );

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
    el('div', { className: 'stack' }, alertForm, profileForm, passwordForm),
    el('div', { className: 'stack' }, installCard, metersList, alertLogCard)
  );
}

/* ---------- Auth Screen (Email Sign-Up/Login + Google Sign-In + Skip Sign Up) ---------- */
function renderAuthScreen() {
  const isRegister = S.authMode === 'register';
  const errEl = el('p', { className: 'err-text', role: 'alert' });
  let keepGuestData = true;

  const submitBtn = el(
    'button',
    { type: 'submit', className: 'btn btn-full' },
    isRegister ? 'Create account' : 'Sign in'
  );

  const authForm = el(
    'form',
    {
      onsubmit: async (e) => {
        e.preventDefault();
        errEl.textContent = '';
        submitBtn.disabled = true;
        const fd = Object.fromEntries(new FormData(authForm));
        try {
          if (isRegister) {
            await signInWithEmailFlow(
              'register',
              {
                name: fd.name,
                email: fd.email,
                phone: fd.phone || '',
                password: fd.password,
              },
              keepGuestData
            );
          } else {
            await signInWithEmailFlow(
              'login',
              {
                email: fd.email,
                password: fd.password,
              },
              keepGuestData
            );
          }
        } catch (err) {
          errEl.textContent = err.message || 'Authentication failed';
          submitBtn.disabled = false;
        }
      },
    },
    isRegister
      ? el('div', { className: 'field' },
          el('label', { for: 'a-name' }, 'Household / full name'),
          el('input', {
            id: 'a-name',
            name: 'name',
            className: 'input',
            maxlength: 80,
            required: true,
            autocomplete: 'name',
            placeholder: 'e.g. Mensah Household',
          })
        )
      : null,
    el('div', { className: 'field' },
      el('label', { for: 'a-email' }, 'Email address'),
      el('input', {
        id: 'a-email',
        name: 'email',
        type: 'email',
        className: 'input',
        required: true,
        autocomplete: 'email',
        placeholder: 'you@example.com',
      })
    ),
    isRegister
      ? el('div', { className: 'field' },
          el('label', { for: 'a-phone' }, 'Ghana phone number (optional, for SMS alerts)'),
          el('input', {
            id: 'a-phone',
            name: 'phone',
            type: 'tel',
            className: 'input mono',
            autocomplete: 'tel',
            placeholder: '+233 XX XXX XXXX',
          })
        )
      : null,
    el('div', { className: 'field' },
      el('label', { for: 'a-pass' }, isRegister ? 'Password (8+ characters)' : 'Password'),
      el('input', {
        id: 'a-pass',
        name: 'password',
        type: 'password',
        className: 'input',
        minlength: isRegister ? 8 : 1,
        required: true,
        autocomplete: isRegister ? 'new-password' : 'current-password',
        placeholder: isRegister ? 'At least 8 characters' : 'Enter your password',
      })
    ),
    S.user && S.user.is_guest
      ? el('label', { className: 'check-row', style: 'margin-bottom:12px;' },
          el('input', {
            type: 'checkbox',
            checked: true,
            onchange: (e) => { keepGuestData = e.target.checked; },
          }),
          'Keep my current guest meters and history'
        )
      : null,
    errEl,
    submitBtn
  );

  const googleIcon = svgEl('svg', { width: 18, height: 18, viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
    svgEl('path', { fill: '#4285F4', d: 'M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5c-.3 1.5-1.1 2.8-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7z' }),
    svgEl('path', { fill: '#34A853', d: 'M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1C3.3 21.3 7.3 24 12 24z' }),
    svgEl('path', { fill: '#FBBC05', d: 'M5.3 14.3c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3V6.6H1.3C.5 8.2 0 10.1 0 12s.5 3.8 1.3 5.4l4-3.1z' }),
    svgEl('path', { fill: '#EA4335', d: 'M12 4.8c1.8 0 3.4.6 4.6 1.8l3.5-3.5C18 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9z' }),
  ]);

  const googleBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-secondary btn-full',
      style: 'margin-bottom:10px;',
      onclick: async () => {
        errEl.textContent = '';
        googleBtn.disabled = true;
        try {
          await signInWithGoogleFlow(keepGuestData);
        } catch (err) {
          const code = err && err.code ? String(err.code) : '';
          if (code === 'auth/popup-blocked') {
            errEl.textContent = 'Sign-in popup was blocked. Allow popups for this site or sign in with email.';
          } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
            errEl.textContent = 'Google Sign-In was cancelled.';
          } else if (code === 'auth/unauthorized-domain') {
            errEl.textContent = 'This domain is not yet authorized in Firebase Authentication settings.';
          } else if (code === 'auth/operation-not-allowed') {
            errEl.textContent = 'Google Sign-In is not enabled for this project.';
          } else if (code === 'auth/internal-error') {
            errEl.textContent = 'Google Sign-In was interrupted in this window. Open in a full browser tab or sign in with email.';
          } else {
            errEl.textContent = (err && err.message) || 'Google Sign-In failed. Please try again.';
          }
          googleBtn.disabled = false;
        }
      },
    },
    googleIcon,
    el('span', {}, 'Continue with Google')
  );

  const skipBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn-ghost btn-full',
      onclick: async () => {
        if (authToken && S.user) {
          S.screen = 'app';
          render();
        } else {
          await startGuestSession();
        }
      },
    },
    'Skip sign up — continue as guest'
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
          el('div', { className: 'auth-point' }, el('strong', {}, 'Persistent household accounts'), ' — create an account with email or Google to save your meters and history permanently, or skip and track as a guest.')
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
        el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;' },
          el('div', { style: 'display:flex;align-items:center;gap:12px;' },
            brandLogo('logo-md'),
            el('h2', { style: 'margin:0;' }, isRegister ? 'Create your account' : 'Sign in to Kanea')
          )
        ),
        el(
          'div',
          { className: 'seg', style: 'width:100%;margin-bottom:18px;display:grid;grid-template-columns:1fr 1fr;' },
          el('button', {
            type: 'button',
            className: isRegister ? 'on' : '',
            onclick: () => { S.authMode = 'register'; render(); },
          }, 'Create account'),
          el('button', {
            type: 'button',
            className: !isRegister ? 'on' : '',
            onclick: () => { S.authMode = 'login'; render(); },
          }, 'Sign in')
        ),
        authForm,
        el('div', { className: 'auth-divider' }, 'or'),
        googleBtn,
        skipBtn
      )
    )
  );
}

/* ---------- Main App Shell ---------- */
function renderShell() {
  const navItems = [
    { id: 'home', label: 'Overview', icon: 'home' },
    { id: 'buy', label: 'Buy Credit', icon: 'card' },
    { id: 'forecast', label: 'Finish Dates', icon: 'calendar' },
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
        el('div', { className: 'user-sub' }, isGuest ? 'Guest session' : (S.user.email || S.user.phone || 'Signed in'))
      ),
      el(
        'div',
        { className: 'sidebar-actions' },
        isGuest
          ? el('button', {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              style: 'flex:1;',
              onclick: () => { S.authMode = 'register'; S.screen = 'auth'; render(); },
            }, 'Sign in')
          : el('button', {
              type: 'button',
              className: 'btn btn-secondary btn-sm',
              style: 'flex:1;',
              onclick: async () => {
                if (window.KaneaFirebase) {
                  await window.KaneaFirebase.signOutFirebase().catch(() => {});
                }
                await api('/auth/logout', { method: 'POST', skipAuthReset: true }).catch(() => {});
                authToken = null;
                S.user = null;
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
          el('strong', {}, 'Guest session'),
          ' — add your meters and track top-ups right away, or create a free account to save across devices and enable SMS alerts.'
        ),
        el(
          'div',
          { style: 'display:flex;gap:8px;flex-shrink:0;' },
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            onclick: () => { S.authMode = 'register'; S.screen = 'auth'; render(); },
          }, 'Create account / Sign in')
        )
      )
    : null;

  const views = {
    home: viewOverview,
    buy: viewBuy,
    forecast: viewForecast,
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
        item.id === 'home' ? 'Overview' : item.id === 'buy' ? 'Buy' : item.id === 'forecast' ? 'Finish' : item.id === 'water' ? 'Water' : item.id === 'usage' ? 'Usage' : 'Settings'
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
    await restoreOrStartGuestSession();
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
