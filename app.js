'use strict';
const $ = (s) => document.querySelector(s);
const S = { user: null, meters: [], tariffs: null, alerts: null, tab: 'home', auth: 'login', addType: 'electricity', mode: 'c' };
let token = null;
try { token = localStorage.getItem('kanea_token'); } catch {}

const DN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fdt = (v) => { const d = new Date(v); return `${DN[d.getDay()]} ${d.getDate()} ${MN[d.getMonth()]}`; };
const gh = (n) => 'GH₵ ' + Number(n).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const r1 = (n) => Math.round(n * 10) / 10;
const LABELS = {
  electricity: { green: 'Good', amber: 'Getting low', red: 'Buy now' },
  water: { green: 'On track', amber: 'Due soon', red: 'Pay now' },
};
const cls = { green: 'g', amber: 'a', red: 'r' };

async function api(path, opt = {}) {
  const res = await fetch('/api' + path, {
    method: opt.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token) { signOut(); throw new Error(data.error || 'Please sign in again'); }
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data;
}

let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.remove('hide');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hide'), 2400);
}
function show(html, withNav) {
  $('#app').innerHTML = html;
  $('#nav').classList.toggle('hide', !withNav);
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.to === S.tab));
  window.scrollTo(0, 0);
}
async function load() {
  [S.meters, S.tariffs, S.alerts] = await Promise.all([api('/meters'), api('/tariffs'), api('/alerts')]);
}
function signOut() {
  token = null;
  try { localStorage.removeItem('kanea_token'); } catch {}
  S.meters = [];
  authScreen();
}

/* Screens */
function authScreen() {
  const reg = S.auth === 'register';
  show(`<div class="brand"><h1>Kanea</h1><p class="mut">Know when your power runs out, and what your water bill will be.</p></div>
  <form class="card" data-form="auth">
    ${reg ? '<label for="n" style="margin-top:0">Your name</label><input id="n" name="name" autocomplete="name" maxlength="80" required>' : ''}
    <label for="p" ${reg ? '' : 'style="margin-top:0"'}>Phone number</label>
    <input id="p" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+233 __ ___ ____" required>
    <label for="w">Password</label>
    <input id="w" name="password" type="password" minlength="8" autocomplete="${reg ? 'new-password' : 'current-password'}" required>
    <p class="err" role="alert"></p>
    <button class="btn" type="submit" style="margin-bottom:0">${reg ? 'Create account' : 'Sign in'}</button>
    <button class="chip wide" type="button" data-act="authmode">${reg ? 'I already have an account' : 'Create a new account'}</button>
  </form>`, false);
}

function meterForm() {
  const e = S.addType === 'electricity';
  return `<div class="seg"><button class="${e ? 'on' : ''}" data-act="addtype" data-t="electricity">Electricity</button><button class="${e ? '' : 'on'}" data-act="addtype" data-t="water">Water</button></div>
  <form class="card" data-form="meter"><input type="hidden" name="type" value="${S.addType}">
    <label for="mn" style="margin-top:0">Name</label><input id="mn" name="name" value="${e ? 'Home electricity' : 'Home water'}" maxlength="60" required>
    ${e
      ? `<label for="mb">Balance now (kWh)</label><input id="mb" name="balance" type="number" inputmode="decimal" step="0.1" min="0" value="0">
         <label for="md">Usual use per day (kWh)</label><input id="md" name="daily_use" type="number" inputmode="decimal" step="0.1" min="0.1" value="6">`
      : `<label for="mu">Usual use per month (m³)</label><input id="mu" name="monthly_use" type="number" inputmode="decimal" step="0.5" min="0.5" value="8">
         <label for="dd">Bill due day of the month</label><input id="dd" name="due_day" type="number" inputmode="numeric" min="1" max="28" value="11">`}
    <p class="err" role="alert"></p><button class="btn" type="submit" style="margin-bottom:0">Add meter</button></form>`;
}

function setup() {
  show(`<h1 style="padding-top:16px">Welcome, ${esc(S.user.name.split(' ')[0])}</h1><p class="mut">Add your first meter. You can add more later.</p>${meterForm()}
  <button class="chip wide" data-act="skip">Skip for now</button>`, false);
}

function meterCard(m) {
  const e = m.type === 'electricity';
  const lab = LABELS[m.type][m.status];
  const c = cls[m.status];
  if (e) {
    const n = Math.round(m.days_left);
    const pct = Math.min(100, Math.max(4, (m.days_left / 14) * 100));
    return `<div class="card"><div class="row"><b>${esc(m.name)}</b><span class="pill ${c}">${lab}</span></div>
      <div class="big">${m.balance_kwh} <span class="unit">kWh left</span></div><div class="bar"><i class="${c}" style="width:${pct}%"></i></div>
      <div>${m.days_left < 1 ? 'Under a day left.' : `About ${n} ${n === 1 ? 'day' : 'days'} left.`} Runs out <b>${fdt(m.runs_out_on)}</b>.</div></div>`;
  }
  const pct = Math.min(100, (m.used_m3 / Math.max(m.monthly_use, 0.1)) * 100);
  return `<div class="card"><div class="row"><b>${esc(m.name)}</b><span class="pill ${c}">${lab}</span></div>
    <div class="big" style="font-size:32px">${gh(m.bill_so_far)} <span class="unit">so far</span></div><div class="bar"><i class="${c}" style="width:${pct}%"></i></div>
    <div>Estimated bill <b>${gh(m.estimated_bill)}</b>, due <b>${fdt(m.due_on)}</b>.</div></div>`;
}

function home() {
  S.tab = 'home';
  show(`<div class="mut">${fdt(Date.now())}</div><h1 style="margin-top:2px">My meters</h1>
    ${S.meters.map(meterCard).join('') || '<div class="card">No meters yet. Add one in Settings.</div>'}
    <button class="btn" data-act="go" data-to="buy">I just bought credit</button>`, true);
}

function buy() {
  S.tab = 'buy';
  const em = S.meters.filter((m) => m.type === 'electricity');
  const wm = S.meters.filter((m) => m.type === 'water');
  const k = S.mode === 'k';
  let h = '<h1>Buy credit</h1>';
  if (em.length) {
    h += `<form class="card" data-form="buy">
      <label for="bm" style="margin-top:0">Meter</label><select id="bm" name="meter">${em.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>
      <label for="amt">${k ? 'I want (kWh)' : 'I’m paying (GH₵)'}</label>
      <input id="amt" name="amount" type="number" inputmode="decimal" step="0.01" min="1" value="${k ? 50 : 100}" required style="font-size:28px;font-weight:700;height:60px">
      <div class="row" style="margin-top:10px">${(k ? [10, 25, 50, 100] : [20, 50, 100, 200]).map((v) => `<button type="button" class="chip" data-act="chip" data-v="${v}">${v}</button>`).join('')}</div>
      <button type="button" class="chip wide" data-act="swapmode">${k ? 'Enter cedis instead' : 'Enter kWh instead'}</button>
      <div class="card soft" id="res" style="margin:14px 0"></div>
      <p class="err" role="alert"></p><button class="btn" type="submit" style="margin-bottom:0">Save this purchase</button></form>`;
  }
  h += wm.map((m) => `<div class="card"><b>${esc(m.name)}</b><div class="mut">Estimated bill ${gh(m.estimated_bill)}, due ${fdt(m.due_on)}</div>
    <button class="btn" data-act="pay" data-id="${m.id}" style="margin:12px 0 0">Mark bill as paid</button></div>`).join('');
  if (!em.length && !wm.length) h += '<div class="card">Add a meter in Settings first.</div>';
  show(h, true);
  calc();
}

function calc() {
  const el = $('#res');
  if (!el) return;
  const m = S.meters.find((x) => String(x.id) === $('#bm').value);
  const rate = S.tariffs.electricity[0].rate_ghs;
  const a = parseFloat($('#amt').value) || 0;
  const kwh = S.mode === 'k' ? a : a / rate;
  const cost = S.mode === 'k' ? a * rate : a;
  const nb = (m ? m.balance_kwh : 0) + kwh;
  el.innerHTML = `<div>You get about</div><div class="big" style="margin-top:0">${r1(kwh)} kWh</div>
    <p>That costs ${gh(cost)}. Adds about ${Math.round(kwh / (m ? m.daily_use : 6))} days.</p>
    <div>New balance <b>${r1(nb)} kWh</b>, runs out around <b>${fdt(Date.now() + (nb / (m ? m.daily_use : 6)) * 864e5)}</b>.</div>
    <div class="mut" style="font-size:12px;margin-top:8px">Rate ${gh(rate)} per kWh (example). Taxes and levies can change the exact units, so check your receipt.</div>`;
}

function water() {
  S.tab = 'water';
  const wm = S.meters.filter((m) => m.type === 'water');
  show('<h1>Water</h1>' + (wm.map((m) => `<form class="card" data-form="water" data-id="${m.id}">
    <div class="row"><b>${esc(m.name)}</b><span class="pill ${cls[m.status]}">${LABELS.water[m.status]}</span></div>
    <div class="big">${gh(m.bill_so_far)}</div>
    <div class="bar"><i class="${cls[m.status]}" style="width:${Math.min(100, (m.used_m3 / Math.max(m.monthly_use, 0.1)) * 100)}%"></i></div>
    <div>Estimated bill <b>${gh(m.estimated_bill)}</b>, due <b>${fdt(m.due_on)}</b> (${m.days_to_due} days).</div>
    <label for="u${m.id}">Used so far this month (m³)</label>
    <input id="u${m.id}" name="used_this_month" type="number" inputmode="decimal" step="0.1" min="0" value="${m.used_m3}">
    <p class="err" role="alert"></p><button class="btn" type="submit" style="margin:0">Update</button></form>`).join('')
    || '<div class="card">No water meter yet. Add one in Settings.</div>'), true);
}

async function usage() {
  S.tab = 'usage';
  show('<h1>Usage</h1><div class="card mut">Loading…</div>', true);
  const lists = await Promise.all(S.meters.map(async (m) => (await api(`/meters/${m.id}/purchases`)).map((p) => ({ ...p, m }))));
  const all = lists.flat().sort((a, b) => b.created_at.localeCompare(a.created_at));
  const month = new Date().toISOString().slice(0, 7);
  const spent = all.filter((p) => p.created_at.startsWith(month)).reduce((s, p) => s + p.amount_ghs, 0);
  show(`<h1>Usage</h1><div class="card"><div class="mut">Spent this month</div><div class="big">${gh(spent)}</div></div>
    <div class="card"><b>Recent purchases</b>${all.slice(0, 20).map((p) => `<div class="row" style="margin-top:12px"><span>${fdt(p.created_at)} · ${esc(p.m.name)}</span>
    <span>${gh(p.amount_ghs)}${p.m.type === 'electricity' ? ' · ' + r1(p.units) + ' kWh' : ''}</span></div>`).join('') || '<p class="mut">No purchases yet. They appear here when you save one.</p>'}</div>`, true);
}

function settings() {
  S.tab = 'settings';
  const a = S.alerts;
  const chans = { sms: 'SMS', whatsapp: 'WhatsApp (coming soon)', app: 'In app only' };
  show(`<h1>Settings</h1>
    <form class="card" data-form="alerts"><b>Alerts</b>
      <label for="ld">Warn me when this many days of electricity are left</label><input id="ld" name="low_days" type="number" inputmode="numeric" min="1" max="14" value="${a.low_days}">
      <label for="dd2">Warn me this many days before a water bill is due</label><input id="dd2" name="due_days" type="number" inputmode="numeric" min="1" max="14" value="${a.due_days}">
      <label for="ch">Send alerts by</label><select id="ch" name="channel">${Object.keys(chans).map((c) => `<option value="${c}" ${a.channel === c ? 'selected' : ''}>${chans[c]}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" name="enabled" ${a.enabled ? 'checked' : ''}> Alerts on</label>
      <p class="err" role="alert"></p><button class="btn" type="submit" style="margin-bottom:0">Save alert settings</button></form>
    <h2 style="font-size:18px;margin:20px 0 10px">Add a meter</h2>${meterForm()}
    <div class="card"><b>Your meters</b>${S.meters.map((m) => `<div class="row" style="margin-top:10px"><span>${esc(m.name)}</span>
      <button class="chip" style="flex:none;padding:0 14px" data-act="del" data-id="${m.id}">Remove</button></div>`).join('') || '<p class="mut">None yet.</p>'}</div>
    <button class="chip wide" data-act="logout">Sign out</button>`, true);
}

const screens = { home, buy, water, usage, settings };
const go = (t) => screens[t]();

/* Actions (click delegation, no inline handlers) */
const acts = {
  go: (d) => go(d.to),
  authmode: () => { S.auth = S.auth === 'login' ? 'register' : 'login'; authScreen(); },
  addtype: (d) => { S.addType = d.t; S.tab === 'settings' ? settings() : setup(); },
  skip: () => home(),
  chip: (d) => { $('#amt').value = d.v; calc(); },
  swapmode: () => { S.mode = S.mode === 'k' ? 'c' : 'k'; buy(); },
  pay: async (d) => { await api(`/meters/${d.id}/pay-bill`, { method: 'POST' }); await load(); toast('Water bill marked as paid'); home(); },
  del: async (d) => {
    if (!confirm('Remove this meter and its history?')) return;
    await api('/meters/' + d.id, { method: 'DELETE' }); await load(); toast('Meter removed'); settings();
  },
  logout: () => signOut(),
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || !acts[b.dataset.act]) return;
  Promise.resolve(acts[b.dataset.act](b.dataset)).catch((x) => toast(x.message));
});
document.addEventListener('input', (e) => { if (e.target.id === 'amt' || e.target.id === 'bm') calc(); });

/* Forms */
const forms = {
  auth: async (v) => {
    const r = await api('/auth/' + (S.auth === 'register' ? 'register' : 'login'), { method: 'POST', body: v });
    token = r.token;
    try { localStorage.setItem('kanea_token', token); } catch {}
    S.user = r.user;
    await load();
    S.meters.length ? home() : setup();
  },
  meter: async (v) => {
    await api('/meters', { method: 'POST', body: v });
    await load();
    toast('Meter added');
    home();
  },
  buy: async (v) => {
    const body = S.mode === 'k' ? { units: +v.amount } : { amount_ghs: +v.amount };
    const r = await api(`/meters/${v.meter}/purchases`, { method: 'POST', body });
    await load();
    toast(`Saved. Added ${r.units} kWh`);
    home();
  },
  water: async (v, f) => {
    await api('/meters/' + f.dataset.id, { method: 'PATCH', body: { used_this_month: +v.used_this_month } });
    await load();
    toast('Water use updated');
    water();
  },
  alerts: async (v) => {
    S.alerts = await api('/alerts', { method: 'PUT', body: { ...v, enabled: v.enabled === 'on' } });
    toast('Alert settings saved');
  },
};
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-form]');
  if (!f) return;
  e.preventDefault();
  const btn = f.querySelector('[type=submit]');
  if (btn) btn.disabled = true;
  try {
    await forms[f.dataset.form](Object.fromEntries(new FormData(f)), f);
  } catch (x) {
    const el = f.querySelector('.err');
    if (el) el.textContent = x.message; else toast(x.message);
    if (btn) btn.disabled = false;
  }
});

(async function boot() {
  if (!token) return authScreen();
  try {
    S.user = await api('/me');
    await load();
    S.meters.length ? home() : setup();
  } catch { authScreen(); }
})();
