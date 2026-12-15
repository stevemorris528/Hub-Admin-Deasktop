/* global hub */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const F = { PM: 2, LOGIN: 4, HELP: 8, DB: 16, VARS: 32, TOALL: 64 };
const WELCOME = '+welcomepm';
const CLASSES = [[-1, 'Pinger'], [0, 'Guest'], [1, 'Registered'], [2, 'VIP'], [3, 'Operator'], [4, 'Cheef'], [5, 'Admin'], [10, 'Master']];
const VARS = ['%[NICK]', '%[HUBNAME]', '%[HUBTOPIC]', '%[USERS]', '%[USERSPEAK]', '%[UPTIME]', '%[CLASSNAME]', '%[SHARE]', '%[IP]', '%[CC]', '%[CN]', '%[TOTAL_SHARE]', '%[VERSION]'];
const COMMON_CFG = ['hub_name', 'hub_topic', 'hub_desc', 'hub_host', 'hub_security', 'opchat_name', 'max_users_total', 'min_share', 'max_share', 'min_share_reg', 'hub_icon_url', 'hub_logo_url', 'msg_welcome_guest', 'msg_welcome_reg', 'msg_welcome_vip', 'msg_welcome_op', 'msg_welcome_cheef', 'msg_welcome_admin', 'msg_welcome_master'];

const state = { online: false, users: [], triggers: [], config: [], profiles: [], doc: null, me: '' };

// ---------- helpers ----------
function toast(text, kind = '') {
  const t = $('#toast');
  text = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 3).join('\n')
    .replace(/(successfully (added|modified)):.*/i, '$1');
  t.textContent = text; t.className = 'toast ' + kind;
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), kind === 'err' ? 12000 : 5000);
}
const fail = (e) => toast(e.message ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e), 'err');

function dialog({ title, text = '', fields = [], ok = 'OK', danger = false }) {
  return new Promise((resolve) => {
    $('#mTitle').textContent = title; $('#mText').textContent = text;
    $('#mFields').innerHTML = fields.map((f, i) => f.options
      ? `<label>${esc(f.label)}<select data-i="${i}">${f.options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></label>`
      : f.multiline
        ? `<label>${esc(f.label)}<textarea data-i="${i}" rows="5">${esc(f.value || '')}</textarea></label>`
        : `<label>${esc(f.label)}<input data-i="${i}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}"></label>`).join('');
    const okb = $('#mOk'); okb.textContent = ok; okb.className = danger ? 'danger' : '';
    $('#modal').classList.remove('hidden');
    const first = $('#mFields [data-i]'); if (first) first.focus(); else okb.focus();
    const done = (v) => { $('#modal').classList.add('hidden'); okb.onclick = $('#mCancel').onclick = null; resolve(v); };
    okb.onclick = () => done(fields.length ? $$('#mFields [data-i]').map((el) => el.value) : true);
    $('#mCancel').onclick = () => done(null);
    $('#mFields').onkeydown = (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') okb.click(); };
  });
}
const classOptions = (sel) => CLASSES.map(([v, l]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${l} (${v})</option>`).join('');
const className = (v) => (CLASSES.find((c) => c[0] === v) || [v, String(v)])[1];
const fmtSize = (b) => { const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']; let i = 0; while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; } return b.toFixed(i ? 1 : 0) + ' ' + u[i]; };
const docName = (cmd) => cmd.replace(/^[+!./#-]/, '');

async function run(cmdline, label) {
  try {
    const r = await hub.command(cmdline);
    $('#dashReply').textContent = r;
    toast((label ? label + '\n' : '') + r.slice(0, 300), 'ok');
    return r;
  } catch (e) { fail(e); return null; }
}

// ---------- navigation ----------
function go(page) {
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
  $$('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + page));
  if (!state.online && page !== 'connect' && page !== 'chat' && page !== 'dashboard') return;
  if (page === 'docs' || page === 'welcome') loadTriggers();
  if (page === 'settings' && !state.config.length) loadConfig();
  if (page === 'reg' && !state.reg) loadReg();
  if (page === 'hublists') loadHublists();
  if (page === 'bot') { loadBot(); quizTimer(); }
  if (page === 'uhreg' && !state.uhReg) uhLoadReg();
  if (page === 'uhconf') ucGo();
  if (state.ynhub) ynGo(page);
  if (state.ptokax) { pxGo(page); pmGo(page); }
  if (!state.uhub && !state.ynhub && !state.ptokax) { vxGo(page); vmGo(page); }
  if (page === 'dashboard') loadHubStats();
}
$$('#nav a').forEach((a) => (a.onclick = () => go(a.dataset.page)));

// ---------- hub tabs ----------
// Every tab is its own page with its own hub; each page draws the same row of tabs.
let hubTabs = [];
function renderTabs(list) {
  hubTabs = list;
  $('#hubTabs').innerHTML = list.map((t) => `<div class="hubtab ${t.on ? 'on' : ''}" data-tab-id="${t.id}" title="${esc(t.addr || 'Not connected')}"><span class="dot ${esc(t.state)}"></span><span class="name">${esc(t.name || t.addr || 'New hub')}</span><button data-close title="Close this hub">✕</button></div>`).join('') + '<button id="tabNew" title="Open another hub">+ Add hub</button>';
}
$('#hubTabs').onclick = async (e) => {
  if (e.target.id === 'tabNew') return hub.tabNew();
  const el = e.target.closest('[data-tab-id]'); if (!el) return undefined;
  const t = hubTabs.find((x) => x.id === Number(el.dataset.tabId));
  if (!('close' in e.target.dataset)) return hub.tabShow(t.id);
  if (t.state === 'online' && !(await dialog({ title: `Close ${t.name || t.addr}?`, text: 'This disconnects you from that hub. Your other hubs stay connected.', ok: 'Close' }))) return undefined;
  return hub.tabClose(t.id);
};
hub.onTabs(renderTabs);
hub.tabs().then(renderTabs);
if (location.search) setTimeout(() => go('connect'), 0);

// ---------- connection ----------
// The address may name the hub type (nmdc://, nmdcs://, adc://, adcs://) and hold the port. Without a type it is detected.
function readAddress() {
  const raw = $('#pHost').value.trim();
  const m = raw.match(/^(?:(dchub|nmdcs?|adcs?):\/\/)?(\[[^\]]+\]|[^:/?\s]+)(?::([0-9]+))?(?:[/?].*)?$/i);
  if (!m) return { host: raw, port: '', proto: '', secure: false };
  const scheme = (m[1] || '').toLowerCase();
  return { host: m[2].replace(/^\[|\]$/g, ''), port: m[3] || '', proto: !scheme ? '' : scheme.startsWith('adc') ? 'adc' : 'nmdc', secure: scheme.endsWith('s') };
}
const schemeOf = (p) => (p.proto ? p.proto + (p.tls ? 's' : '') + '://' : '');
function readProfileForm() {
  const a = readAddress();
  return {
    host: a.host, proto: a.proto, port: a.port || $('#pPort').value.trim() || '411', nick: $('#pNick').value.trim(),
    password: $('#pPass').value, encoding: $('#pEnc').value, cmdPrefix: $('#pPrefix').value || '!',
    hubSecurity: $('#pSec').value.trim(), tls: $('#pTls').checked || a.secure, savePassword: $('#pSavePass').checked,
  };
}
function fillProfileForm(p = {}) {
  $('#pHost').value = p.host ? schemeOf(p) + (p.host.includes(':') ? `[${p.host}]` : p.host) : ''; $('#pPort').value = p.port || '411'; $('#pNick').value = p.nick || '';
  $('#pPass').value = p.password || ''; $('#pEnc').value = p.encoding || 'utf8'; $('#pPrefix').value = p.cmdPrefix || '!';
  $('#pSec').value = p.hubSecurity || ''; $('#pTls').checked = !!p.tls; $('#pSavePass').checked = p.savePassword !== false;
}
function renderProfiles(selKey) {
  $('#profSelect').innerHTML = '<option value="">— new hub —</option>' +
    state.profiles.map((p, i) => `<option value="${i}">${esc(p.nick)} @ ${esc(p.host)}:${esc(p.port)}</option>`).join('');
  if (selKey !== undefined) $('#profSelect').value = selKey;
}
$('#profSelect').onchange = () => fillProfileForm(state.profiles[$('#profSelect').value]);

$('#btnConnect').onclick = async () => {
  const p = readProfileForm();
  if (!p.host || !p.nick) return toast('Enter the hub address and your nick.', 'err');
  if (/:\/\/|[\s/]/.test(p.host)) return toast('That hub address does not look right. Use a name, or nmdc://, nmdcs://, adc:// or adcs://', 'err');
  const key = `${p.nick}@${p.host}:${p.port}`;
  try { state.profiles = await hub.saveProfile(p); } catch (e) { fail(e); } // still connect if saving failed
  renderProfiles(String(state.profiles.findIndex((x) => `${x.nick}@${x.host}:${x.port}` === key)));
  state.me = p.nick;
  $('#connHub').textContent = `${p.host}:${p.port}`;
  $('#connHub').dataset.addr = `${p.host}:${p.port}`;
  hub.connect(p);
};
$('#btnDisconnect').onclick = () => hub.disconnect().then(() => setStatus({ state: 'disconnected', text: 'Not connected' }));
$('#btnDelProfile').onclick = async () => {
  const i = $('#profSelect').value; if (i === '') return;
  state.profiles = await hub.deleteProfile(state.profiles[Number(i)]); renderProfiles(''); fillProfileForm();
};

function setStatus(s) {
  $('#connDot').className = 'dot ' + s.state;
  $('#connText').textContent = s.text;
  const was = state.online;
  state.online = s.state === 'online';
  if (s.state === 'error') toast(s.text, 'err');
  if (state.online && !was) {
    toast(s.reconnected ? 'Reconnected to the hub' : 'Connected to the hub', 'ok');
    state.reg = null; state.config = []; state.noSysInfo = false;
    // After an automatic reconnect, stay on the page you're on and reload it.
    uhSet(!!s.uhub); ynSet(!!s.ynhub); pxSet(!!s.ptokax);
    const on = $('#nav a.active');
    go(s.reconnected && on && getComputedStyle(on).display !== 'none' ? on.dataset.page : 'dashboard');
    setTimeout(() => loadTriggers().catch(() => {}), 800);
    loadBotNick(); setTimeout(() => autoBotStatus(), 1500);
    setTimeout(() => loadHubStats(), 2500);
  }
  if (!state.online) renderHubStats(null);
  if (!state.online && s.state !== 'connecting') { state.users = []; renderUsers(); }
}
hub.onStatus(setStatus);
hub.onHubName((n) => { $('#dashHubName').textContent = n; $('#connHub').textContent = n; });
hub.onTopic((t) => { $('#dashTopic').textContent = t; });

// ---------- dashboard ----------
// Hub CPU, RAM and uptime tiles, read from the hub's !hubinfo and !sysinfo replies ("[*] Name: value" lines), like the
// Android app: Verlihub reports CPU and RAM in !sysinfo. Where both have a line, !hubinfo's is used.
// Refreshed on connect and every minute while the dashboard is open.
function parseSize(v) {
  const m = String(v).replace(',', '.').match(/([\d.]+)\s*([KMGT]?i?B|[KMGT])?/i);
  if (!m) return NaN;
  const u = (m[2] || 'B').toUpperCase()[0];
  return Number(m[1]) * (u === 'K' ? 1024 : u === 'M' ? 1024 ** 2 : u === 'G' ? 1024 ** 3 : u === 'T' ? 1024 ** 4 : 1);
}
const fmtRam = (b) => (b >= 1024 ** 3 ? (b / 1024 ** 3).toFixed(1) + ' GB' : (b / 1024 ** 2).toFixed(0) + ' MB');
function hubLines(text) {
  const kv = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*(?:\[\*\]\s*)?([^:]{2,40}?)\s*:\s*(.+?)\s*$/);
    if (m) kv[m[1].toLowerCase()] = m[2];
  }
  return kv;
}
function parseHubStats(text, sysText = '') {
  const kv = hubLines(text);
  for (const [name, val] of Object.entries(hubLines(sysText))) { const to = name === 'uptime' ? 'system uptime' : name; if (!(to in kv)) kv[to] = val; }
  const find = (...tests) => { for (const t of tests) { const k = Object.keys(kv).find(t); if (k) return [k, kv[k]]; } return [null, null]; };
  const out = { cpu: null, cpuNote: '', ram: null, ramNote: '', uptime: null, uptimeNote: '' };
  // CPU: a real CPU figure if the hub gives one, else the load average.
  let [k, v] = find((x) => x === 'cpu usage', (x) => /cpu/.test(x) && !/cores/.test(x));
  if (v) { const n = parseFloat(v.replace(',', '.')); out.cpu = Number.isFinite(n) && !v.includes(' ') ? pct(n) : v; out.cpuNote = 'hub'; }
  else {
    [k, v] = find((x) => /load average/.test(x), (x) => /hub load|^load$/.test(x));
    if (v) { const n = v.split(/[\s,]+/).filter(Boolean); out.cpu = n[0]; out.cpuNote = n.length >= 3 ? 'load average (1 / 5 / 15 min: ' + n.slice(0, 3).join(' / ') + ')' : k; }
  }
  // RAM: the hub's own use; else used of total, from "Total RAM" and "Free RAM", or a ready "memory usage" line.
  const [, total] = find((x) => /total (ram|memory)/.test(x), (x) => /^(ram|memory) total/.test(x));
  const [, free] = find((x) => /free (ram|memory)/.test(x), (x) => /available (ram|memory)/.test(x));
  const t = total ? parseSize(total) : 0; const used = free ? Math.max(0, t - parseSize(free)) : NaN; const server = t > 0 && used >= 0;
  const own = kv['resident ram usage'];
  if (own) { out.ram = own; out.ramNote = server ? `server: ${fmtRam(used)} of ${fmtRam(t)} used (${Math.round((used / t) * 100)}%)` : 'hub'; }
  else if (server) {
    out.ram = Math.round((used / t) * 100) + '%'; out.ramNote = fmtRam(used) + ' of ' + fmtRam(t) + ' used';
  } else {
    [k, v] = find((x) => /(memory|ram) (usage|used)/.test(x), (x) => /^(memory|ram)$/.test(x));
    if (v) { out.ram = v; out.ramNote = k; }
  }
  // Uptime: the hub's own, else the server's.
  [k, v] = find((x) => /hub uptime/.test(x), (x) => x === 'uptime', (x) => /uptime/.test(x) && !/system/.test(x));
  if (v) { out.uptime = v; out.uptimeNote = 'hub'; }
  const [, sys] = find((x) => /system uptime/.test(x));
  if (sys) { if (!out.uptime) { out.uptime = sys; out.uptimeNote = 'server'; } else out.uptimeNote = 'server up ' + sys; }
  return out;
}
function renderHubStats(s) {
  const set = (id, val, note, missing) => { $(id).textContent = val ?? '–'; $(id + 'Note').textContent = s ? (val ? note : missing) : ''; };
  const need = 'Not reported by the hub';
  set('#statCpu', s && s.cpu, s && s.cpuNote, need);
  set('#statRam', s && s.ram, s && s.ramNote, need);
  set('#statUptime', s && s.uptime, s && s.uptimeNote, 'Not reported by the hub');
}
// The bot runs on the hub server and can report CPU and RAM in "botctl status" (BOT-PROTOCOL.md):
// hub_cpu / sys_cpu in %, hub_ram / sys_ram_used / sys_ram_total in bytes. Only used for what the hub itself does not report.
const num = (v) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const pct = (v) => (v < 10 ? v.toFixed(1) : Math.round(v)) + '%';
function mergeBotStats(out, b) {
  if (!b) return out;
  const hc = num(b.hub_cpu); const sc = num(b.sys_cpu);
  if (out.cpu !== null) { /* the hub reported it */ } else if (hc !== null) { out.cpu = pct(hc); out.cpuNote = sc !== null ? 'server CPU ' + pct(sc) : 'Verlihub process'; }
  else if (sc !== null) { out.cpu = pct(sc); out.cpuNote = 'whole server'; }
  const hr = num(b.hub_ram); const su = num(b.sys_ram_used); const st = num(b.sys_ram_total);
  const server = su !== null && st ? `server: ${fmtRam(su)} of ${fmtRam(st)} used (${Math.round((su / st) * 100)}%)` : '';
  if (out.ram !== null) { /* the hub reported it */ } else if (hr !== null) { out.ram = fmtRam(hr); out.ramNote = server || 'Verlihub process'; }
  else if (server) { out.ram = Math.round((su / st) * 100) + '%'; out.ramNote = `${fmtRam(su)} of ${fmtRam(st)} used`; }
  return out;
}
let statsBusy = false;
async function loadHubStats() {
  if (state.uhub) return uhLoadStats();
  if (state.ynhub) return ynLoadStats();
  if (state.ptokax) return pxLoadStats();
  if (!state.online || statsBusy) return;
  statsBusy = true;
  try {
    const info = await hub.stats('hubinfo').catch(() => '');
    let sys = '';
    if (!state.noSysInfo) {
      try {
        sys = await hub.stats('sysinfo');
        const has = hubLines(sys); // a hub without this command is not asked again
        if (!('cpu usage' in has) && !('total ram' in has)) { sys = ''; state.noSysInfo = true; }
      } catch { /* no answer this time */ }
    }
    if (!info && !sys) throw new Error('no answer');
    const out = parseHubStats(info, sys);
    // Ask the bot too, but only if it answered the control commands before (it may be a plain chat bot).
    let b = null;
    if (botNick() && localStorage.getItem('botok:' + botStoreKey())) b = await loadBotStatus();
    renderHubStats(mergeBotStats(out, b || state.botStatus));
  } catch { /* keep the last values */ }
  statsBusy = false;
}
setInterval(() => { if (state.online && $('#page-dashboard').classList.contains('active')) loadHubStats(); }, 60000);

$$('[data-go]').forEach((b) => (b.onclick = async () => {
  go(b.dataset.go);
  if (b.dataset.doc) {
    await loadTriggers();
    const t = state.triggers.find((x) => docName(x.command).toLowerCase() === b.dataset.doc);
    if (t) openDoc(t);
    else toast(`No "${b.dataset.doc}" doc found on this hub — create one with "+ New doc".`);
  }
}));

const ACTIONS = {
  async broadcast() {
    const v = await dialog({ title: 'Broadcast', text: 'Send a message to every connected user.', fields: [{ label: 'Message', multiline: true }, { label: 'Send to', options: [['bc', 'Everyone'], ['guests', 'Guests (not registered)'], ['regs', 'Registered users'], ['vips', 'VIPs'], ['ops', 'Operators'], ['cheefs', 'Cheefs'], ['admins', 'Admins'], ['masters', 'Masters']] }], ok: 'Send' });
    if (v && v[0].trim()) run(`${v[1]} ${v[0]}`, 'Broadcast sent');
  },
  async topic() {
    const cur = (state.config.find((c) => c.name === 'hub_topic') || {}).value || $('#dashTopic').textContent;
    const v = await dialog({ title: 'Change topic', fields: [{ label: 'New topic', value: cur }], ok: 'Set topic' });
    if (v) run(`topic ${v[0]}`, 'Topic changed');
  },
  async unban() {
    const v = await dialog({ title: 'Unban', fields: [{ label: 'Nick or IP address' }], ok: 'Unban' });
    if (v && v[0].trim()) run(`unban ${v[0].trim()}`);
  },
  hublist: () => registerHublists(),
  reload: () => reloadHub(),
  hubinfo: () => run('hubinfo'),
  async restart() {
    if (await dialog({ title: 'Restart hub?', text: 'Everyone, including you, will be disconnected. Reconnect after the hub is back.', ok: 'Restart', danger: true })) run('restart');
  },
};
$$('[data-act]').forEach((b) => (b.onclick = () => (state.online ? ACTIONS[b.dataset.act]() : toast('Connect to the hub first.', 'err'))));

$('#dashWelcome').onchange = async (e) => {
  const on = e.target.checked;
  e.target.disabled = true;
  try { await setWelcome({ on }); } catch (err) { fail(err); e.target.checked = !on; }
  e.target.disabled = false;
  e.target.closest('.stat').classList.toggle('plain', !e.target.checked);
};

// ---------- triggers / docs ----------
async function loadTriggers() {
  if (!state.online || state.uhub || state.ynhub || state.ptokax) return;
  try {
    state.triggers = await hub.triggers();
    renderDocList(); renderWelcome(); renderLoginTable(); renderLoginNow();
  } catch (e) { fail(e); }
}

// Shows exactly which docs the hub sends to everyone who connects, straight from the hub's own list.
function renderLoginNow() {
  const on = state.triggers.filter((t) => t.flags & F.LOGIN);
  const html = on.length
    ? `<b>Sent to every user who connects right now:</b> ${on.map((t) => `${esc(t.command)} (${t.flags & F.PM ? 'PM' : 'main chat'}${t.sender ? ' from ' + esc(t.sender) : ''})`).join(', ')}`
    : '<b>No doc is sent when users connect.</b>';
  const tip = '<div class="muted">This list comes straight from the hub. If users still get a message that is not listed here, it is sent by a hub script (Lua/Python plugin), not by a doc.</div>';
  $('#dashLogin').innerHTML = html + tip;
  $('#welLogin').innerHTML = html + tip;
}
$('#docsRefresh').onclick = loadTriggers;

function renderDocList() {
  const docs = state.triggers.filter((t) => t.command !== WELCOME);
  $('#docList').innerHTML = docs.map((t) => `
    <li data-cmd="${esc(t.command)}" class="${state.doc && state.doc.command === t.command ? 'active' : ''}">
      <b>${esc(t.command)}</b>
      ${t.flags & F.LOGIN ? '<span class="badge on">on login</span>' : ''}${t.flags & F.PM ? '<span class="badge">PM</span>' : ''}${t.flags & F.DB ? '' : '<span class="badge">file</span>'}
      <small>${esc(t.preview || '')}</small>
    </li>`).join('') || '<li class="muted">No docs found.</li>';
  $$('#docList li[data-cmd]').forEach((li) => (li.onclick = () => openDoc(state.triggers.find((t) => t.command === li.dataset.cmd))));
}

async function openDoc(t, isNew = false) {
  state.doc = { ...t, isNew };
  renderDocList();
  const ed = $('#docEditor');
  ed.innerHTML = `
    <div class="row between"><h2 style="margin:0">${isNew ? 'New doc' : esc(t.command)}</h2>
      ${isNew ? '' : '<button class="ghost small danger-text" id="docDel">Delete</button>'}</div>
    ${isNew ? '<label>Command users type to see it (e.g. +faq)<input id="docCmd" value="+"></label>' : ''}
    <div id="docNotice"></div>
    <label>Text<textarea id="docText" rows="16" placeholder="${isNew ? 'Write the text here…' : 'Loading…'}"></textarea></label>
    <div class="vars" id="docVars"></div>
    <div class="opts">
      <label class="check"><input type="checkbox" id="oLogin"> Send automatically when a user connects</label>
      <label class="check"><input type="checkbox" id="oPm"> Send as private message</label>
      <label class="check"><input type="checkbox" id="oVars"> Replace variables like %[NICK]</label>
      <label class="check"><input type="checkbox" id="oHelp"> List in +help</label>
    </div>
    <div class="grid2">
      <label>Sent from (empty = hub bot)<input id="docSender" value="${esc(t.sender || '')}"></label>
      <div class="row" style="margin-top:28px">
        <label class="inline">Classes <select id="docMin">${classOptions(t.minClass ?? 0)}</select></label>
        <label class="inline">to <select id="docMax">${classOptions(t.maxClass ?? 10)}</select></label>
      </div>
    </div>
    <div class="row"><button id="docSave">Save</button><button class="ghost" id="docReload">Reload from hub</button><span class="muted" id="docMsg"></span></div>`;
  const flags = t.flags ?? (F.DB | F.VARS);
  $('#oLogin').checked = !!(flags & F.LOGIN); $('#oPm').checked = !!(flags & F.PM);
  $('#oVars').checked = !!(flags & F.VARS); $('#oHelp').checked = !!(flags & F.HELP);
  varButtons($('#docVars'), $('#docText'));
  $('#docSave').onclick = saveDoc;
  $('#docReload').onclick = () => loadDocText(t);
  if (!isNew) {
    $('#docDel').onclick = async () => {
      if (!(await dialog({ title: `Delete ${t.command}?`, text: 'Users will no longer be able to see this doc. This cannot be undone from the app.', ok: 'Delete', danger: true }))) return;
      const r = await hub.deleteTrigger(t.command).catch(fail);
      if (r) { toast(r, 'ok'); state.doc = null; $('#docEditor').innerHTML = '<div class="empty">Select a doc on the left.</div>'; loadTriggers(); }
    };
    loadDocText(t);
  }
}

async function loadDocText(t) {
  const area = $('#docText');
  area.value = ''; area.placeholder = 'Loading from the hub…';
  try {
    const r = await hub.getTriggerText(t);
    area.value = r.text;
    state.doc.source = r.source;
    $('#docNotice').innerHTML = r.source === 'file'
      ? `<div class="notice">This text lives in a file on the server. The app fetched what the hub currently sends.${t.flags & F.VARS ? ' Variables such as %[NICK] were already filled in — put them back before saving if you want them.' : ''} When you save, the text is moved into the hub database so it can be edited from here from now on.</div>`
      : '';
  } catch (e) { area.placeholder = 'Could not load: ' + e.message; fail(e); }
}

async function saveDoc() {
  const d = state.doc;
  const command = d.isNew ? $('#docCmd').value.trim() : d.command;
  if (!command || /\s/.test(command)) return toast('The command must be one word, e.g. +faq', 'err');
  const text = $('#docText').value;
  if (!text.trim()) return toast('The text is empty.', 'err');
  let flags = F.DB;
  if ($('#oLogin').checked) flags |= F.LOGIN;
  if ($('#oPm').checked) flags |= F.PM;
  if ($('#oVars').checked) flags |= F.VARS;
  if ($('#oHelp').checked) flags |= F.HELP;
  if (d.flags & F.TOALL) flags |= F.TOALL;
  const t = { command, text, flags, sender: $('#docSender').value.trim(), minClass: Number($('#docMin').value), maxClass: Number($('#docMax').value) };
  $('#docSave').disabled = true;
  try {
    const r = await hub.saveTrigger(t, d.isNew);
    $('#docMsg').textContent = r;
    toast(r, /error|not|unable|exists/i.test(r) ? 'err' : 'ok');
    await loadTriggers();
    const fresh = state.triggers.find((x) => x.command === command);
    if (fresh) { state.doc = { ...fresh, isNew: false }; renderDocList(); }
  } catch (e) { fail(e); }
  $('#docSave').disabled = false;
}

$('#docsNew').onclick = () => { if (state.online) openDoc({ command: '', flags: F.DB | F.VARS, minClass: 0, maxClass: 10 }, true); };

function varButtons(container, area) {
  container.innerHTML = VARS.map((v) => `<button type="button" title="Insert ${v}">${v}</button>`).join('');
  $$('button', container).forEach((b) => (b.onclick = () => {
    const s = area.selectionStart, e = area.selectionEnd;
    area.value = area.value.slice(0, s) + b.textContent + area.value.slice(e);
    area.focus(); area.selectionStart = area.selectionEnd = s + b.textContent.length;
  }));
}

// ---------- welcome PM ----------
const welcomeTrigger = () => state.triggers.find((t) => t.command === WELCOME);

async function renderWelcome() {
  const t = welcomeTrigger();
  const on = !!(t && t.flags & F.LOGIN);
  $('#welOn').checked = on; $('#dashWelcome').checked = on;
  $('#dashWelcome').closest('.stat').classList.toggle('plain', !on); // plain tile while the Welcome PM is off
  $('#dashWelcomeState').textContent = t ? (on ? 'On' : 'Off') : 'Not set up';
  $('#welState').textContent = t ? (on ? 'On — every new connection gets this PM' : 'Off — nothing is sent') : 'Not set up yet. Write a message and save it.';
  $('#welMin').innerHTML = classOptions(t ? t.minClass : 0);
  $('#welMax').innerHTML = classOptions(t ? t.maxClass : 10);
  $('#welSender').value = t ? t.sender : '';
  if (t && !$('#welText').dataset.loaded) {
    try { $('#welText').value = (await hub.getTriggerText(t)).text; $('#welText').dataset.loaded = '1'; } catch (e) { fail(e); }
  }
}
varButtons($('#welVars'), $('#welText'));

async function setWelcome({ on, text, sender, minClass, maxClass }) {
  const t = welcomeTrigger();
  if (!t && (text === undefined || !text.trim())) {
    go('welcome'); $('#dashWelcome').checked = false;
    throw new Error('Write the welcome message first, then save it.');
  }
  const flags = F.DB | F.PM | F.VARS | (on ? F.LOGIN : 0);
  const args = { command: WELCOME, flags };
  if (text !== undefined) args.text = text;
  if (sender !== undefined) args.sender = sender;
  if (minClass !== undefined) { args.minClass = minClass; args.maxClass = maxClass; }
  const r = await hub.saveTrigger(args, !t);
  toast(on ? 'Welcome PM is ON\n' + r : 'Welcome PM is OFF\n' + r, 'ok');
  await loadTriggers();
}

$('#welOn').onchange = async (e) => {
  const on = e.target.checked; e.target.disabled = true;
  const t = welcomeTrigger();
  try { await setWelcome(t ? { on } : { on, text: $('#welText').value, sender: $('#welSender').value.trim(), minClass: Number($('#welMin').value), maxClass: Number($('#welMax').value) }); }
  catch (err) { fail(err); e.target.checked = !on; }
  e.target.disabled = false;
};
$('#welSave').onclick = async () => {
  const text = $('#welText').value;
  if (!text.trim()) return toast('Write a message first.', 'err');
  try {
    await setWelcome({ on: $('#welOn').checked || !welcomeTrigger(), text, sender: $('#welSender').value.trim(), minClass: Number($('#welMin').value), maxClass: Number($('#welMax').value) });
    $('#welMsg').textContent = 'Saved.';
  } catch (e) { fail(e); }
};

function renderLoginTable() {
  const rows = state.triggers.filter((t) => t.command !== WELCOME);
  $('#loginTable tbody').innerHTML = rows.map((t) => `
    <tr data-cmd="${esc(t.command)}">
      <td class="name">${esc(t.command)}</td>
      <td><label class="switch"><input type="checkbox" data-f="${F.LOGIN}" ${t.flags & F.LOGIN ? 'checked' : ''}><span></span></label></td>
      <td><label class="switch"><input type="checkbox" data-f="${F.PM}" ${t.flags & F.PM ? 'checked' : ''}><span></span></label></td>
      <td class="muted">${esc(className(t.minClass))} – ${esc(className(t.maxClass))}</td>
      <td class="actions-cell"><button class="ghost small" data-edit>Edit text</button></td>
    </tr>`).join('');
  $$('#loginTable tr[data-cmd]').forEach((tr) => {
    const t = state.triggers.find((x) => x.command === tr.dataset.cmd);
    $$('input[data-f]', tr).forEach((cb) => (cb.onchange = async () => {
      const bit = Number(cb.dataset.f);
      const flags = cb.checked ? t.flags | bit : t.flags & ~bit;
      cb.disabled = true;
      try { toast(await hub.saveTrigger({ command: t.command, flags }, false), 'ok'); await loadTriggers(); } catch (e) { fail(e); cb.checked = !cb.checked; }
      cb.disabled = false;
    }));
    $('[data-edit]', tr).onclick = () => { go('docs'); openDoc(t); };
  });
}

// ---------- users ----------
hub.onUsers((list) => { state.users = list; renderUsers(); });
function renderUsers() {
  const list = state.users;
  $('#navUserCount').textContent = list.length || '';
  $('#statUsers').textContent = state.online ? list.length : '–';
  $('#statOps').textContent = state.online ? list.filter((u) => u.op).length : '–';
  $('#statShare').textContent = state.online ? fmtSize(list.reduce((a, u) => a + (u.share || 0), 0)) : '–';
  const f = $('#userFilter').value.toLowerCase();
  const rows = list.filter((u) => !f || [u.nick, u.desc, u.ip].join(' ').toLowerCase().includes(f))
    .sort((a, b) => (b.op - a.op) || a.nick.localeCompare(b.nick));
  $('#userTable tbody').innerHTML = rows.slice(0, 1000).map((u) => `
    <tr data-nick="${esc(u.nick)}"><td class="${u.op ? 'op' : ''}">${esc(u.nick)}${u.op ? ' ★' : ''}</td><td class="muted">${esc(u.desc)}</td>
    <td>${fmtSize(u.share || 0)}</td><td class="muted">${esc(u.ip || '')}</td>
    <td class="actions-cell">${state.ptokax ? pxUserButtons() : state.ynhub ? ynUserButtons() : state.uhub ? uhUserButtons() : `<button class="ghost small" data-u="pm">PM</button><button class="ghost small" data-u="info">Info</button><button class="ghost small" data-u="reg">Register</button><button class="ghost small" data-u="kick">Kick</button><button class="small danger" data-u="ban">Ban</button><button class="ghost small" data-u="vmmore">More…</button>`}</td></tr>`).join('');
}
$('#userFilter').oninput = renderUsers;
$('#userTable').onclick = async (e) => {
  const b = e.target.closest('[data-u]'); if (!b) return;
  const nick = b.closest('tr').dataset.nick;
  if (b.dataset.u === 'pm') {
    const v = await dialog({ title: `Private message to ${nick}`, fields: [{ label: 'Message', multiline: true }], ok: 'Send' });
    if (v && v[0].trim()) { hub.pm(nick, v[0]); addChat({ from: state.me, text: v[0], pm: true, to: nick, time: Date.now() }); toast('PM sent', 'ok'); }
  } else if (state.ptokax) {
    pxUserAction(b.dataset.u, nick);
  } else if (state.ynhub) {
    ynUserAction(b.dataset.u, nick);
  } else if (state.uhub) {
    uhUserAction(b.dataset.u, nick);
  } else if (b.dataset.u === 'vmmore') {
    vmUserMore(nick);
  } else if (b.dataset.u === 'reg') {
    go('reg'); $('#regNick').value = nick; $('#regPass').value = genPass(); $('#regPass').focus();
  } else if (b.dataset.u === 'info') {
    run(`getinfo ${nick}`).then((r) => r && dialog({ title: nick, text: r }));
  } else if (b.dataset.u === 'kick') {
    const v = await dialog({ title: `Kick ${nick}`, fields: [{ label: 'Reason (shown to the user)', value: 'Breaking hub rules' }], ok: 'Kick', danger: true });
    if (v) run(`kick ${nick} ${v[0]}`, `${nick} kicked`);
  } else if (b.dataset.u === 'ban') {
    const v = await dialog({ title: `Ban ${nick}`, fields: [
      { label: 'How long', options: [['_1h', '1 hour'], ['_1d', '1 day'], ['_7d', '1 week'], ['_30d', '30 days'], ['', 'Permanent']] },
      { label: 'Reason', value: 'Breaking hub rules' }], ok: 'Ban', danger: true });
    if (v) run(`ban${v[0]} ${nick} ${v[1]}`, `${nick} banned`);
  }
};

// ---------- registered users ----------
const REG_CLASSES = CLASSES.filter(([v]) => v !== 0); // Verlihub does not allow class 0 accounts
const regClassOptions = (sel) => REG_CLASSES.map(([v, l]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${l} (${v})</option>`).join('');
function genPass() {
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.getRandomValues(new Uint32Array(10));
  return [...b].map((x) => a[x % a.length]).join('');
}
$('#regClass').innerHTML = regClassOptions(1);
$('#regClassFilter').innerHTML = '<option value="">All classes</option>' + REG_CLASSES.map(([v, l]) => `<option value="${v}">${l} (${v})</option>`).join('');
$('#regGen').onclick = () => { $('#regPass').value = genPass(); };

async function loadReg() {
  $('#regTable tbody').innerHTML = '<tr><td colspan="4" class="muted">Loading accounts from the hub…</td></tr>';
  try { state.reg = await hub.regList(); renderReg(); } catch (e) { fail(e); state.reg = null; }
}
$('#regRefresh').onclick = loadReg;
$('#regFilter').oninput = renderReg;
$('#regClassFilter').onchange = renderReg;

function renderReg() {
  if (!state.reg) return;
  const f = $('#regFilter').value.toLowerCase();
  const cf = $('#regClassFilter').value;
  const rows = state.reg.filter((u) => (!f || u.nick.toLowerCase().includes(f)) && (cf === '' || u.cls === Number(cf)))
    .sort((a, b) => (b.cls - a.cls) || a.nick.localeCompare(b.nick));
  $('#regTable tbody').innerHTML = rows.map((u) => `
    <tr data-nick="${esc(u.nick)}" data-cls="${u.cls}">
      <td><b>${esc(u.nick)}</b></td>
      <td><select data-r="class">${regClassOptions(u.cls)}</select></td>
      <td>${u.online ? '<span class="on-badge">● online</span>' : '<span class="muted">—</span>'}</td>
      <td class="actions-cell">
        <button class="ghost small" data-r="pass">Password</button><button class="ghost small" data-r="rename">Rename</button><button class="ghost small" data-r="info">Info</button><button class="ghost small" data-r="disable">Disable</button><button class="ghost small" data-r="enable">Enable</button><button class="ghost small" data-vr="more">More…</button><button class="small danger" data-r="del">Delete</button>
      </td>
    </tr>`).join('') || `<tr><td colspan="4" class="muted">${state.reg.length ? 'No match.' : 'No registered users found.'}</td></tr>`;
}

async function regDo(label, fn) {
  try { const r = await fn(); toast(label + (r ? '\n' + r : ''), 'ok'); await loadReg(); return true; } catch (e) { fail(e); return false; }
}

$('#regAdd').onclick = async () => {
  const nick = $('#regNick').value.trim(), cls = Number($('#regClass').value), pass = $('#regPass').value;
  if (!state.online) return toast('Connect to the hub first.', 'err');
  if (!nick || !pass) return toast('Enter a nick and a password.', 'err');
  $('#regAdd').disabled = true;
  if (await regDo(`${nick} registered as ${className(cls)}`, () => hub.regNew(nick, cls, pass))) {
    await dialog({ title: `${nick} is registered`, text: `Class: ${className(cls)}\nPassword: ${pass}\n\nGive these to the user. They can change the password with +passwd.` });
    $('#regNick').value = ''; $('#regPass').value = '';
  }
  $('#regAdd').disabled = false;
};

$('#regTable').addEventListener('change', async (e) => {
  if (e.target.dataset.r !== 'class') return;
  const tr = e.target.closest('tr'); const nick = tr.dataset.nick; const from = Number(tr.dataset.cls); const to = Number(e.target.value);
  const ok = await dialog({ title: `Change class of ${nick}?`, text: `${className(from)} (${from}) → ${className(to)} (${to})`, ok: 'Change class' });
  if (!ok) { e.target.value = from; return; }
  e.target.disabled = true;
  if (!(await regDo(`${nick} is now ${className(to)}`, () => hub.regClass(nick, to)))) e.target.value = from;
  e.target.disabled = false;
});

$('#regTable').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-r]'); if (!b) return;
  const tr = b.closest('tr'); const nick = tr.dataset.nick; const cls = Number(tr.dataset.cls);
  switch (b.dataset.r) {
    case 'pass': {
      const v = await dialog({ title: `New password for ${nick}`, fields: [{ label: 'Password', value: genPass() }], ok: 'Set password' });
      if (v && v[0]) regDo(`Password changed for ${nick}`, () => hub.regPass(nick, v[0])).then((ok) => ok && dialog({ title: 'Password changed', text: `${nick}: ${v[0]}\n\nGive this to the user.` }));
      break;
    }
    case 'rename': {
      const v = await dialog({ title: `Rename ${nick}`, text: 'Verlihub cannot rename accounts directly, so the app registers the new nick with the same class and removes the old one. Notes and other account settings are not copied.', fields: [{ label: 'New nick', value: nick }, { label: 'Password for the new nick', value: genPass() }], ok: 'Rename' });
      if (v && v[0].trim() && v[0].trim() !== nick) regDo(`Renamed ${nick} → ${v[0].trim()}`, () => hub.regRename(nick, v[0].trim(), v[1])).then((ok) => ok && dialog({ title: 'Renamed', text: `New nick: ${v[0].trim()}\nClass: ${className(cls)}\nPassword: ${v[1]}` }));
      break;
    }
    case 'info':
      try { dialog({ title: nick, text: await hub.regInfo(nick) }); } catch (err) { fail(err); }
      break;
    case 'disable': regDo(`${nick} disabled`, () => hub.regEnable(nick, false)); break;
    case 'enable': regDo(`${nick} enabled`, () => hub.regEnable(nick, true)); break;
    case 'del':
      if (await dialog({ title: `Delete account ${nick}?`, text: `The ${className(cls)} account and its password are removed from the hub. This cannot be undone.`, ok: 'Delete', danger: true })) regDo(`${nick} deleted`, () => hub.regDel(nick));
      break;
    default:
  }
});

// ---------- hublists ----------
state.hlLive = {};
// Verlihub keeps one plain list of addresses (hublist_host). An address turned off is taken off that list and kept
// here, per hub, so it can be turned back on.
const hlOffKey = () => 'hloff:' + ($('#connHub').dataset.addr || '');
const hlOff = () => { try { return JSON.parse(localStorage.getItem(hlOffKey())) || []; } catch { return []; } };
const hlSetOff = (list) => localStorage.setItem(hlOffKey(), JSON.stringify([...new Set(list)]));
// Address typed by the user: no scheme, path or port. Returns null (and says why) if it can't be used.
function hlClean(raw, except) {
  let v = String(raw || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  if (!v) return null;
  const m = v.match(/^(.+):(\d+)$/);
  if (m) {
    v = m[1];
    if (Number(m[2]) !== state.hl.port) toast(`Verlihub uses one port (${state.hl.port}) for every hublist, so :${m[2]} was dropped. Change the port under Options if needed.`, 'err');
  }
  if (/\s/.test(v)) { toast('An address cannot have spaces.', 'err'); return null; }
  const low = v.toLowerCase();
  if ([...state.hl.hosts, ...hlOff()].some((x) => x.toLowerCase() === low && x.toLowerCase() !== (except || '').toLowerCase())) { toast(`${v} is already in the list.`, 'err'); return null; }
  return v;
}

$('#hlCheck').onclick = async () => {
  if (!state.hl) return toast('Connect to the hub first.', 'err');
  const hosts = [...new Set([...state.hl.hosts, ...hlOff()])];
  if (!hosts.length) return toast('There are no addresses to check.', 'err');
  $('#hlCheckMsg').textContent = 'Checking…'; $('#hlCheck').disabled = true;
  try {
    const res = await hub.hublistProbe(hosts, state.hl ? state.hl.port : 2501);
    res.forEach((r) => (state.hlLive[r.host] = r));
    $('#hlCheckMsg').textContent = `${res.filter((r) => r.live).length} of ${res.length} answer as hublists.`;
    renderHublists();
  } catch (e) { fail(e); $('#hlCheckMsg').textContent = ''; }
  $('#hlCheck').disabled = false;
};

function renderHublists() {
  const h = state.hl; if (!h) return;
  const off = hlOff().filter((x) => !h.hosts.some((y) => y.toLowerCase() === x.toLowerCase()));
  const rows = [...h.hosts.map((host) => ({ host, on: true })), ...off.map((host) => ({ host, on: false }))];
  $('#hlTable tbody').innerHTML = rows.map(({ host, on }) => `
    <tr data-host="${esc(host)}" data-on="${on ? 1 : 0}"><td class="name${on ? '' : ' muted'}">${esc(host)}</td><td class="muted">port ${h.port}</td>
    <td>${on ? '<span class="on-badge">● on</span>' : '<span class="muted">off</span>'}</td>
    <td>${state.hlLive[host] ? `<span class="${state.hlLive[host].live ? 'on-badge' : 'danger-text'}">● ${esc(state.hlLive[host].text)}</span>` : ''}</td>
    <td class="actions-cell"><button class="ghost small" data-hla="edit">Edit</button><button class="ghost small" data-hla="toggle">${on ? 'Turn off' : 'Turn on'}</button><button class="small danger" data-hla="remove">Remove</button></td></tr>`).join('')
    || '<tr><td class="muted">No hublist addresses. Add one below.</td></tr>';
  $('#hlPort').value = h.port;
  const auto = h.period > 0;
  const sel = $('#hlPeriod');
  if (auto && ![...sel.options].some((o) => Number(o.value) === h.period)) sel.insertAdjacentHTML('beforeend', `<option value="${h.period}">${Math.round(h.period / 60)} minutes</option>`);
  if (auto) sel.value = String(h.period);
  $$('#hlMode button').forEach((b) => b.classList.toggle('on', (b.dataset.mode === 'auto') === auto));
  $('#hlAutoRow').classList.toggle('hidden', !auto);
  $('#hlModeState').textContent = auto
    ? `Automatic — the hub registers itself every ${sel.options[sel.selectedIndex].text}.`
    : 'Manual — the hub only registers when you click "Register now".';
  $('#hlMinShare').checked = h.minshare; $('#hlListHost').checked = h.listhost;
}
async function loadHublists() {
  if (!state.online) return;
  try { state.hl = await hub.hublistGet(); renderHublists(); } catch (e) { fail(e); }
}
async function saveHublists(next, label) {
  try {
    const r = await hub.hublistSave(next);
    state.hl = r.saved; renderHublists();
    toast(label, 'ok'); $('#hlMsg').textContent = label;
    return true;
  } catch (e) { fail(e); await loadHublists(); return false; }
}
$('#hlReload').onclick = loadHublists;
$('#hlAdd').onclick = async () => {
  if (!state.hl) return toast('Connect to the hub first.', 'err');
  const v = hlClean($('#hlNew').value);
  if (!v) return;
  if (await saveHublists({ ...state.hl, hosts: [...state.hl.hosts, v] }, `${v} added`)) $('#hlNew').value = '';
};
$('#hlNew').onkeydown = (e) => { if (e.key === 'Enter') $('#hlAdd').click(); };
$('#hlTable').onclick = async (e) => {
  const b = e.target.closest('[data-hla]'); if (!b || !state.hl) return;
  const tr = b.closest('tr'); const host = tr.dataset.host; const on = tr.dataset.on === '1';
  const what = b.dataset.hla;
  if (what === 'remove') {
    if (!(await dialog({ title: `Remove ${host}?`, text: on ? 'The hub will stop registering on this hublist.' : 'It is taken off the list for good.', ok: 'Remove', danger: true }))) return;
    if (on) saveHublists({ ...state.hl, hosts: state.hl.hosts.filter((x) => x !== host) }, `${host} removed`);
    else { hlSetOff(hlOff().filter((x) => x !== host)); renderHublists(); toast(`${host} removed`, 'ok'); }
  } else if (what === 'toggle') {
    if (on) {
      hlSetOff([...hlOff(), host]);
      if (!(await saveHublists({ ...state.hl, hosts: state.hl.hosts.filter((x) => x !== host) }, `${host} turned off`))) hlSetOff(hlOff().filter((x) => x !== host));
    } else if (await saveHublists({ ...state.hl, hosts: [...state.hl.hosts, host] }, `${host} turned on`)) {
      hlSetOff(hlOff().filter((x) => x !== host)); renderHublists();
    }
  } else if (what === 'edit') {
    const r = await dialog({ title: `Change ${host}`, fields: [{ label: 'Hublist address', value: host }], ok: 'Save' });
    if (!r) return;
    const v = hlClean(r[0], host);
    if (!v || v === host) return;
    if (on) saveHublists({ ...state.hl, hosts: state.hl.hosts.map((x) => (x === host ? v : x)) }, `${host} changed to ${v}`);
    else { hlSetOff(hlOff().map((x) => (x === host ? v : x))); renderHublists(); toast(`${host} changed to ${v}`, 'ok'); }
  }
};
$('#hlSave').onclick = () => {
  if (!state.hl) return toast('Connect to the hub first.', 'err');
  const port = Number($('#hlPort').value);
  if (!(port > 0 && port < 65536)) return toast('Enter a port between 1 and 65535.', 'err');
  saveHublists({ ...state.hl, port, minshare: $('#hlMinShare').checked, listhost: $('#hlListHost').checked }, 'Hublist options saved');
};

// Manual = timer_hublist_period 0; Automatic = the chosen interval (default 6 hours).
$('#hlMode').onclick = (e) => {
  const b = e.target.closest('[data-mode]'); if (!b) return;
  if (!state.hl) return toast('Connect to the hub first.', 'err');
  const auto = b.dataset.mode === 'auto';
  if (auto === state.hl.period > 0) return;
  const period = auto ? Number($('#hlPeriod').value) || 21600 : 0;
  saveHublists({ ...state.hl, period }, auto ? 'Hublist registration set to Automatic' : 'Hublist registration set to Manual');
};
$('#hlPeriod').onchange = () => {
  if (state.hl && state.hl.period > 0) saveHublists({ ...state.hl, period: Number($('#hlPeriod').value) }, `Automatic registration every ${$('#hlPeriod').selectedOptions[0].text}`);
};

async function registerHublists() {
  if (!state.online) return toast('Connect to the hub first.', 'err');
  const btns = [$('#hlRegister'), $('[data-act="hublist"]')];
  btns.forEach((b) => (b.disabled = true));
  const box = $('#hlResult');
  box.classList.remove('hidden'); box.textContent = 'Registering on hublists… this can take up to a minute.';
  toast('Registering on hublists…');
  try {
    const r = await hub.hublistRegister();
    box.textContent = r; $('#dashReply').textContent = r;
    toast('Hublist registration finished', 'ok');
  } catch (e) { box.textContent = e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); fail(e); }
  btns.forEach((b) => (b.disabled = false));
}
$('#hlRegister').onclick = registerHublists;

// ---------- settings ----------
async function loadConfig() {
  try { state.config = await hub.config(); renderConfig(); } catch (e) { fail(e); }
}
$('#cfgRefresh').onclick = loadConfig;
$('#cfgFilter').oninput = renderConfig;
function cfgRow(c) {
  return `<tr data-name="${esc(c.name)}"><td class="name">${esc(c.name)}</td><td><input value="${esc(c.value)}"></td><td class="actions-cell"><button class="small">Set</button></td></tr>`;
}
function renderConfig() {
  const f = $('#cfgFilter').value.toLowerCase();
  const byName = new Map(state.config.map((c) => [c.name, c]));
  $('#cfgCommon tbody').innerHTML = COMMON_CFG.filter((n) => byName.has(n)).map((n) => cfgRow(byName.get(n))).join('') || '<tr><td class="muted">Load settings with Refresh.</td></tr>';
  $('#cfgAll tbody').innerHTML = state.config.filter((c) => !f || c.name.toLowerCase().includes(f) || c.value.toLowerCase().includes(f)).map(cfgRow).join('');
}
$('#page-settings').addEventListener('click', async (e) => {
  if (e.target.tagName !== 'BUTTON' || !e.target.closest('tr[data-name]')) return;
  const tr = e.target.closest('tr'); const name = tr.dataset.name; const value = $('input', tr).value;
  try {
    e.target.disabled = true; e.target.textContent = 'Saving…';
    const r = await hub.set(name, value); toast(r, 'ok');
  } catch (err) { fail(err); }
  await loadConfig(); // always show what the hub really has
});
$('#page-settings').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest('tr[data-name]')) $('button', e.target.closest('tr')).click(); });

// ---------- chat ----------
function addChat(c) {
  const log = $('#chatLog');
  const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 30;
  const d = new Date(c.time); const ts = d.toTimeString().slice(0, 5);
  const div = document.createElement('div');
  div.className = 'ln' + (c.pm ? ' pm' : '') + (c.from === state.me ? ' me' : '');
  const who = c.pm ? (c.to ? `PM → ${c.to}` : `PM ← ${c.from}`) : c.from;
  div.innerHTML = `<span class="t">[${ts}]</span> ${who ? `<span class="n">&lt;${esc(who)}&gt;</span> ` : ''}${esc(c.text)}`;
  log.appendChild(div);
  while (log.childNodes.length > 2000) log.removeChild(log.firstChild);
  if (atBottom) log.scrollTop = log.scrollHeight;
}
hub.onChat(addChat);
$('#chatMode').onchange = () => $('#chatTo').classList.toggle('hidden', $('#chatMode').value !== 'pm');
async function sendChat() {
  const text = $('#chatInput').value; if (!text.trim() || !state.online) return;
  const mode = $('#chatMode').value;
  try {
    if (mode === 'chat') await hub.say(text);
    else if (mode === 'pm') { const to = $('#chatTo').value.trim(); if (!to) return toast('Enter a nick.', 'err'); await hub.pm(to, text); addChat({ from: state.me, to, text, pm: true, time: Date.now() }); }
    else if (state.ynhub) hub.command(text).catch(fail); // the hub repeats the command in chat
    else { addChat({ from: state.me, text: '!' + text.replace(/^[!+]/, ''), time: Date.now() }); hub.command(text.replace(/^[!+]/, '')).catch(fail); }
    $('#chatInput').value = '';
  } catch (e) { fail(e); }
}
$('#chatSend').onclick = sendChat;
$('#chatInput').onkeydown = (e) => { if (e.key === 'Enter') sendChat(); };

// ---------- AI bot (talks to the bot by PM, see BOT-PROTOCOL.md) ----------
const BOT_SWITCHES = [
  ['ai_enabled', 'AI answers', 'The bot answers questions with the AI. Off = it still posts notices, welcomes and runs the quiz.'],
  ['welcome_on', 'Welcome message', 'The bot greets users when they connect.'],
  ['notice_on', 'Timed notice', 'The bot posts the timed notice every few minutes.'],
  ['tls_reminder_on', 'TLS reminder', 'The bot reminds users on plain connections to use the secure address.'],
];
// [name, label, type, help, min, max]
const BOT_FIELDS = [
  ['Identity', [
    ['nick', 'Bot nick', 'text', 'The name the bot uses on the hub (one word).'],
    ['description', 'Description', 'text', 'Shown next to the bot in the user list. No $, | or new lines.'],
    ['nmdcs_address', 'Secure address (nmdcs://)', 'text', 'The encrypted address the bot tells users about, e.g. nmdcs://hub.example.com:411'],
    ['triggers', 'Trigger words', 'text', 'Words that call the bot, separated by spaces, e.g. !app !android. The quiz adds !quiz !a !b !c itself.'],
  ]],
  ['AI', [
    ['model', 'Claude model', 'text', 'Model id, e.g. claude-haiku-5-5'],
    ['max_reply_chars_main', 'Longest reply in main chat (characters)', 'number', ''],
    ['max_reply_chars_pm', 'Longest reply in PM (characters)', 'number', ''],
    ['memory_messages', 'Messages remembered per user', 'number', ''],
    ['memory_timeout_minutes', 'Forget a user after (minutes)', 'number', 'Chat memory is in RAM only; a restart clears it.'],
    ['followup_minutes', 'Keep talking without the name for (minutes)', 'number', 'After the bot answers, the user can carry on without typing its name.'],
    ['followup_gap_seconds', 'Follow-up gap (seconds)', 'number', ''],
  ]],
  ['Who can chat with the bot', [
    ['min_class', 'Minimum class', 'class', 'Users below this class get no answer from the bot.'],
    ['cooldown', 'Cooldown per user (seconds)', 'number', 'How long each user waits between questions. 0 = no cooldown.'],
    ['rate_limit_count', 'Rate limit: questions', 'number', 'At most this many questions per user…'],
    ['rate_limit_seconds', 'Rate limit: per (seconds)', 'number', '…in this many seconds.'],
  ]],
  ['Timing', [
    ['notice_interval', 'Timed notice every (minutes)', 'number', 'The next language is posted each time.'],
    ['notice_languages', 'Notice languages, in order', 'text', 'Comma-separated, e.g. en,ru,ro,pl,de,it,es,fr,pt,nl'],
    ['tls_reminder_interval', 'TLS reminder every (minutes)', 'number', '4320 = 3 days'],
    ['tls_max_reminders', 'Most TLS reminders per user', 'number', ''],
  ]],
  ['Spend limits', [
    ['spend_cap_day', 'Daily cap (USD)', 'number', '0 = no cap. At the cap the bot pauses and tells Masters.'],
    ['spend_cap_month', 'Monthly cap (USD)', 'number', '0 = no cap.'],
  ]],
  ['Log and docs', [
    ['log_size', 'Replies to keep in the log', 'number', '0 to 1000', 0, 1000],
    ['docs_refresh_hours', 'Refresh GitHub docs every (hours)', 'number', ''],
    ['github_repo', 'GitHub repo', 'text', ''],
    ['github_branch', 'GitHub branch', 'text', ''],
    ['github_docs', 'Extra GitHub docs', 'text', 'Empty on purpose: the bot reads only the app guide.'],
  ]],
  ['Text encoding', [
    ['main_chat_encoding', 'Main chat encoding', 'text', 'e.g. utf-8'],
    ['fallback_input_encoding', 'Fallback input encoding', 'text', 'e.g. cp1252'],
  ]],
];
const BOT_TEXTS = [
  ['personality', 'Personality', 'How the bot talks and behaves, in normal words.', 10],
  ['rules', 'Rules', 'Hard rules for the AI, one per line.', 10],
  ['welcome_text', 'Welcome message', 'Sent when a user connects (if Welcome message is on). {nick} and {address} are filled in.'],
  ['notice_text', 'Timed notice', 'Posted every "timed notice" interval. The bot translates it automatically into each notice language.'],
  ['tls_reminder_text', 'TLS reminder', 'Sent to users on a plain connection.'],
  ['tls_first_text', 'First TLS reminder', 'The first reminder a user gets.'],
];
const QUIZ_SWITCHES = [
  ['quiz_enabled', 'Quiz on', 'Quiz commands and automatic games.'],
  ['quiz_chaser', 'The Chaser plays', 'The bot\'s "Chaser" plays along; players try to get more right than it.'],
  ['quiz_players_can_start', 'Players can start a quiz', 'Off = only operators, the app and automatic games can start one.'],
  ['quiz_instant', 'Instant answers', 'On = the first right answer ends the question at once, and wrong answers get an instant "wrong" PM. Off = everyone answers until the timer runs out.'],
  ['quiz_anyone_can_stop', 'Anyone can stop a quiz', 'On = anyone can type "quiz off". Off = only the person who started the game, or an operator.'],
];
const QUIZ_FIELDS = [
  ['Automatic games', [
    ['quiz_auto_interval_minutes', 'Automatic quiz every (minutes)', 'number', '0 = off. Changing it restarts the countdown.', 0, 1440],
  ]],
  ['Game length', [
    ['quiz_players', 'Players per game', 'number', 'Used for automatic games and when the starter gives no number. 1 = one-player game: the first answer ends the question. 0 = not set: each question waits for the timer unless someone gets it right.', 0, 50],
    ['quiz_questions', 'Questions per game', 'number', 'Used when game length is set by questions.', 1, 200],
    ['quiz_duration_minutes', 'Game length (minutes)', 'number', 'Used when game length is set by minutes.', 0, 240],
    ['quiz_answer_seconds', 'Time to answer (seconds)', 'number', '', 5, 300],
    ['quiz_gap_seconds', 'Pause between questions (seconds)', 'number', '', 2, 600],
    ['quiz_idle_stop', 'Stop after unanswered questions', 'number', 'Stop after this many questions in a row nobody answered. 0 = keep going regardless.', 0, 100],
  ]],
  ['Points', [
    ['quiz_points_right', 'Points for a right answer', 'number', '', 0, 100],
    ['quiz_points_fastest', 'Extra points for the fastest', 'number', '', 0, 100],
    ['quiz_chaser_accuracy', 'Chaser accuracy (%)', 'range', 'How often the Chaser is right.', 0, 100],
  ]],
  ['Who can play', [
    ['quiz_min_class', 'Minimum class to play', 'class', ''],
    ['quiz_cooldown_minutes', 'Wait between games for players (minutes)', 'number', 'Players (not operators) wait this long after a game before starting another.', 0, 1440],
  ]],
  ['Questions', [
    ['quiz_region', 'Region', 'text', 'Two letters, e.g. GB. Empty = worldwide. Changing it downloads more questions.'],
    ['quiz_bank_size', 'Questions to keep downloaded', 'number', 'About 0.27 MB per 1,000. Raising it downloads more straight away.', 100, 15000],
  ]],
];
// The bot on/off switch is deliberately not in the app: a bot switched off this way could not be
// switched back on from the app. 'enabled' is listed here only so it never shows under "Other settings".
const BOT_KNOWN = new Set(['enabled', 'hub_info', 'hub_info_chars', ...[...BOT_SWITCHES, ...QUIZ_SWITCHES].map((s) => s[0]), ...[...BOT_FIELDS, ...QUIZ_FIELDS].flatMap((g) => g[1].map((f) => f[0])), ...BOT_TEXTS.map((t) => t[0])]);
const FIELD_RANGE = Object.fromEntries([...BOT_FIELDS, ...QUIZ_FIELDS].flatMap((g) => g[1]).filter((f) => f[4] !== undefined).map((f) => [f[0], [f[4], f[5]]]));
const isYes = (v) => /^(yes|on|1|true)$/i.test(String(v || '').trim());
const keyEnd = (k) => String(k || '').replace(/^…|^\.\.\./, '');
const cleanErr = (e) => (e.message || String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const botStoreKey = () => 'botnick:' + ($('#connHub').dataset.addr || '');
state.bot = null; state.botStatus = null;

function botNick() { return $('#botNick').value.trim(); }
function loadBotNick() { $('#botNick').value = localStorage.getItem(botStoreKey()) || ''; }
function saveBotNick(n) { $('#botNick').value = n; localStorage.setItem(botStoreKey(), n); }
$('#botNick').onchange = () => saveBotNick(botNick());
$('#botNick').onkeydown = (e) => { if (e.key === 'Enter') { saveBotNick(botNick()); loadBot(); } };
$('#botLoad').onclick = () => { saveBotNick(botNick()); loadBot(); };
$('#dashBotTile').onclick = () => go('bot');

// Tabs inside the AI bot page. Everything except Overview is Master only.
function setBotMaster(on) {
  $$('#botTabs .master').forEach((b) => b.classList.toggle('hidden', !on));
  $$('#page-bot .bot-master').forEach((el) => el.classList.toggle('hidden', !on));
  $('#botRefreshDocs').classList.toggle('hidden', !on);
  if (!on && botTab() !== 'overview') showBotTab('overview');
}
const botTab = () => ($('#botTabs .on') || {}).dataset?.bt || 'overview';
function showBotTab(name) {
  $$('#botTabs button').forEach((b) => b.classList.toggle('on', b.dataset.bt === name));
  $$('#page-bot .bot-tab').forEach((t) => t.classList.toggle('on', t.id === 'bt-' + name));
  if (name === 'log') $('#botLogLoad').click();
  if (name === 'quiz') { loadQuizStatus(); loadQuizScores(); }
  if (name === 'hubinfo') loadHubInfo();
  quizTimer();
}
$$('#botTabs button').forEach((b) => (b.onclick = () => showBotTab(b.dataset.bt)));

async function loadBotStatus() {
  if (!state.online) return null;
  if (!botNick()) { renderBotStatus(null, "Enter the bot's nick on the AI bot page."); return null; }
  try {
    state.botStatus = await hub.botStatus(botNick());
    localStorage.setItem('botok:' + botStoreKey(), '1');
    renderBotStatus(state.botStatus); return state.botStatus;
  } catch (e) {
    localStorage.removeItem('botok:' + botStoreKey());
    state.botStatus = null; renderBotStatus(null, cleanErr(e)); return null;
  }
}
// On connect, only ask the bot if it answered properly last time: a bot without the control
// commands would treat every question as chat (and may spend money answering it).
function autoBotStatus() {
  if (botNick() && localStorage.getItem('botok:' + botStoreKey())) return loadBotStatus();
  renderBotStatus(null, '');
  $('#dashBotState').textContent = botNick() ? 'Open the AI bot page to load' : 'Set its nick on the AI bot page';
  return null;
}

function renderBotStatus(s, err) {
  const set = (id, text, cls = '') => { const el = $(id); const sm = el.classList.contains('sm'); el.textContent = text; el.className = (sm ? 'sm ' : '') + cls; };
  $('#botConn').textContent = err || (s ? `Connected to ${botNick()}` : '');
  $('#botConn').className = err ? 'danger-text' : 'muted';
  if (!s) {
    ['#bsRunning', '#bsDocs', '#bsDay', '#bsMonth', '#bsKey'].forEach((id) => set(id, '–'));
    $('#bsDayCap').textContent = ''; $('#bsMonthCap').textContent = '';
    $('#bsPaused').classList.add('hidden'); $('#bsSwitches').innerHTML = '';
    $('#botReadonly').classList.add('hidden'); setBotMaster(false);
    $('#dashBotRun').textContent = '–';
    $('#dashBotState').textContent = !botNick() ? 'Set its nick on the AI bot page' : err ? 'Not reachable' : '–';
    $('#dashBotTile').classList.add('plain'); // no bot added or not answering: plain tile
    $$('#page-bot .bot-stats .stat').forEach((t) => t.classList.remove('live'));
    return;
  }
  const running = isYes(s.running);
  const on = isYes(s.enabled);
  set('#bsRunning', running ? (on ? 'Running' : 'Running, switched off') : 'Not running', running && on ? 'good' : running ? 'warn' : 'bad');
  set('#bsDocs', s.docs_updated || '–');
  const money = (v) => (v === undefined || v === '' ? '–' : v);
  const cap = (v) => (v === undefined ? '' : Number(v) ? 'cap ' + v : 'no cap');
  set('#bsDay', money(s.spend_today)); $('#bsDayCap').textContent = cap(s.spend_cap_day);
  set('#bsMonth', money(s.spend_month)); $('#bsMonthCap').textContent = cap(s.spend_cap_month);
  const hasKey = s.key && s.key !== 'none';
  set('#bsKey', s.key === undefined ? '–' : hasKey ? 'Set, ends ' + keyEnd(s.key) : 'No key set', s.key !== undefined && !hasKey ? 'bad' : '');
  // Spend and key are Master-only: the tiles disappear when the bot leaves them out.
  [['#bsDay', 'spend_today'], ['#bsMonth', 'spend_month'], ['#bsKey', 'key']].forEach(([id, k]) => $(id).closest('.stat').classList.toggle('hidden', s[k] === undefined));
  $('#bsPaused').textContent = s.paused ? 'The bot turned itself off: ' + s.paused : '';
  $('#bsPaused').classList.toggle('hidden', !s.paused);
  $('#bsSwitches').innerHTML = BOT_SWITCHES.filter(([k]) => k in s)
    .map(([k, label]) => `<span class="badge ${isYes(s[k]) ? 'on' : ''}">${esc(label)}: ${isYes(s[k]) ? 'on' : 'off'}</span>`).join('');
  const canEdit = isYes(s.can_edit);
  $('#botReadonly').classList.toggle('hidden', canEdit);
  setBotMaster(canEdit);
  $('#dashBotRun').textContent = !running ? 'Not running' : on ? 'Running' : 'Switched off';
  $('#dashBotState').textContent = 'Open the AI bot page';
  $('#dashBotTile').classList.toggle('plain', !(running && on)); // green only while running and switched on
  // AI bot page Overview tiles: green like the dashboard while the bot is active; the API key tile only with a key set.
  $$('#page-bot .bot-stats .stat').forEach((t) => t.classList.toggle('live', running && on && (t !== $('#bsKey').closest('.stat') || !!hasKey)));
}

async function loadBot() {
  if (!state.online) return;
  $('#botLoad').disabled = true;
  const s = await loadBotStatus();
  if (s && isYes(s.can_edit)) {
    try { state.bot = await hub.botGet(botNick()); renderBotEdit(); } catch (e) { fail(e); }
    if (botTab() === 'quiz') { loadQuizStatus(); loadQuizScores(); }
    const info = await hub.info();
    $('#botKey').disabled = !info.tls; $('#botKeySave').disabled = !info.tls;
    $('#botKeyNote').textContent = info.tls
      ? 'The key is sent over your encrypted (TLS) connection, stored on the hub where only the bot can read it, and never shown again.'
      : 'Locked: you are not on an encrypted connection. Tick "Encrypted only (nmdcs / adcs)" under Connection → Advanced and reconnect to replace the key.';
    $('#botKeyState').textContent = s.key && s.key !== 'none' ? `A key is set (ends ${keyEnd(s.key)}).` : 'No key is set. The bot cannot answer until you add one.';
  }
  $('#botLoad').disabled = false;
}

function botInput(name, type, value, min, max, rows = 6) {
  if (type === 'class') return `<select data-bot="${esc(name)}">${classOptions(Number(value))}</select>`;
  if (type === 'textarea') return `<textarea data-bot="${esc(name)}" rows="${rows}">${esc(value)}</textarea>`;
  if (type === 'range') return `<span class="range"><input data-bot="${esc(name)}" type="range" min="${min}" max="${max}" step="1" value="${esc(value)}"><b>${esc(value)}%</b></span>`;
  const num = type === 'number' ? `type="number" step="any" min="${min ?? 0}" ${max !== undefined ? `max="${max}"` : ''}` : '';
  return `<input data-bot="${esc(name)}" ${num} value="${esc(value)}">`;
}
const switchRows = (list, v) => list.filter(([k]) => k in v).map(([k, label, help]) =>
  `<div class="sw-row"><div><b>${esc(label)}</b><div class="muted">${esc(help)}</div></div>
   <label class="switch big"><input type="checkbox" data-sw="${k}" ${isYes(v[k]) ? 'checked' : ''}><span></span></label></div>`).join('');
const fieldGroups = (groups, v) => groups.map(([group, items]) => {
  const have = items.filter(([k]) => k in v);
  if (!have.length) return '';
  return `<div class="bot-group"><b>${esc(group)}</b><div class="grid2">${have.map(([k, label, type, help, min, max]) =>
    `<label class="bot-field" data-field="${k}">${esc(label)}${botInput(k, type, v[k], min, max)}${help ? `<small>${esc(help)}</small>` : ''}</label>`).join('')}</div></div>`;
}).join('');
function renderBotEdit() {
  const v = state.bot.values;
  $('#botSwitches').innerHTML = switchRows(BOT_SWITCHES, v) || '<p class="muted">The bot reported no switches.</p>';
  $('#botFields').innerHTML = fieldGroups(BOT_FIELDS, v) + '<div class="row"><button data-botsave="botFields">Save settings</button></div>';
  // The Timed notice box is always shown, even if the bot didn't report notice_text.
  $('#botTexts').innerHTML = BOT_TEXTS.filter(([k]) => k in v || k === 'notice_text').map(([k, label, help, rows]) =>
    `<label class="bot-field">${esc(label)}${help ? `<small>${esc(help)}</small>` : ''}${botInput(k, 'textarea', v[k] ?? '', 0, 0, rows || 5)}</label>`).join('')
    + '<div class="row"><button data-botsave="botTexts">Save personality &amp; messages</button></div>';
  renderQuizEdit(v);
  // Any setting the app doesn't know by name still gets a box, so new bot settings need no app update.
  // Old per-language timed notices (notice_text_ru etc.) are not shown: the bot translates notice_text itself.
  const other = state.bot.order.filter((k) => !BOT_KNOWN.has(k) && k !== 'key' && !/^notice_text_/.test(k));
  $('#botOtherWrap').classList.toggle('hidden', !other.length);
  $('#botOther').innerHTML = other.map((k) => `<label class="bot-field"><code>${esc(k)}</code>${botInput(k, /\n/.test(v[k]) || v[k].length > 80 ? 'textarea' : 'text', v[k])}</label>`).join('')
    + '<div class="row"><button data-botsave="botOther">Save other settings</button></div>';
}

// ---- Quiz tab ----
const quizAutoKey = () => 'quizauto:' + botStoreKey();
const quizAutoMinutes = () => Number(localStorage.getItem(quizAutoKey())) || 30;
function renderQuizEdit(v) {
  const has = QUIZ_SWITCHES.some(([k]) => k in v) || QUIZ_FIELDS.some((g) => g[1].some(([k]) => k in v));
  // "Automatic quiz" is not a setting of its own: off = quiz_auto_interval_minutes 0, on = the last interval used.
  const autoMin = Number(v.quiz_auto_interval_minutes) || 0;
  if (autoMin > 0) localStorage.setItem(quizAutoKey(), String(autoMin));
  const autoRow = 'quiz_auto_interval_minutes' in v ? `<div class="sw-row"><div><b>Automatic quiz</b><div class="muted">${autoMin > 0
    ? `The bot starts a game by itself every ${autoMin} minutes. Change the time under Automatic games below.`
    : 'Off. Switch on to start a game automatically every ' + quizAutoMinutes() + ' minutes.'}</div></div>
     <label class="switch big"><input type="checkbox" data-autoquiz ${autoMin > 0 ? 'checked' : ''}><span></span></label></div>` : '';
  $('#quizSwitches').innerHTML = has ? switchRows(QUIZ_SWITCHES.slice(0, 1), v) + autoRow + switchRows(QUIZ_SWITCHES.slice(1), v) : '<p class="muted">This bot reports no quiz settings. Its script may be older than the quiz.</p>';
  $('#quizFields').classList.toggle('hidden', !has);
  if (!has) return;
  const byMinutes = Number(v.quiz_duration_minutes) > 0;
  $('#quizFields').innerHTML = `<div class="bot-group"><b>Game length set by</b><div class="row">
      <label class="check"><input type="radio" name="quizLen" value="q" ${byMinutes ? '' : 'checked'}> number of questions</label>
      <label class="check"><input type="radio" name="quizLen" value="m" ${byMinutes ? 'checked' : ''}> minutes</label></div></div>`
    + fieldGroups(QUIZ_FIELDS, v) + '<div class="row"><button data-botsave="quizFields">Save quiz settings</button></div>';
  quizLenMode(byMinutes ? 'm' : 'q', true);
}
// Questions mode: duration is 0 and locked. Minutes mode: the questions box is not used.
function quizLenMode(mode, first) {
  const d = $('#quizFields [data-bot="quiz_duration_minutes"]'); const q = $('#quizFields [data-bot="quiz_questions"]');
  if (!d) return;
  if (mode === 'q') { if (!first) d.dataset.prev = d.value; d.value = '0'; d.disabled = true; if (q) q.disabled = false; }
  else { d.disabled = false; if (Number(d.value) <= 0) d.value = d.dataset.prev && Number(d.dataset.prev) > 0 ? d.dataset.prev : '15'; d.min = '1'; if (q) q.disabled = true; }
}
$('#page-bot').addEventListener('change', (e) => { if (e.target.name === 'quizLen') quizLenMode(e.target.value); });
$('#page-bot').addEventListener('input', (e) => { if (e.target.type === 'range' && e.target.nextElementSibling) e.target.nextElementSibling.textContent = e.target.value + '%'; });

const fmtSecs = (s) => { s = Math.max(0, Math.round(Number(s) || 0)); const m = Math.floor(s / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : m ? `${m} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`; };
async function loadQuizStatus() {
  if (!state.online || !botNick()) return;
  try {
    const q = await hub.botQuiz(botNick(), 'status');
    renderQuizStatus(q.values);
  } catch (e) { $('#quizStatus').innerHTML = `<span class="danger-text">${esc(cleanErr(e))}</span>`; }
}
function renderQuizStatus(s) {
  if (!s || !('running' in s)) return;
  const running = isYes(s.running);
  const parts = [];
  if (running) {
    const total = /timed/i.test(s.questions || '') ? 'timed game' : `of ${s.questions}`;
    parts.push(`<b class="good">Quiz running</b>: question ${esc(s.question || '?')} ${esc(total)}`);
    parts.push(isYes(s.auto) ? 'automatic game' : `started by ${esc(s.started_by || '?')}`);
    if (s.game_players !== undefined) parts.push(/^[0-9]+$/.test(s.game_players) && Number(s.game_players) > 0 ? `for ${esc(s.game_players)} player${s.game_players === '1' ? '' : 's'}` : 'player count not set');
    if (s.players !== undefined) parts.push(`${esc(s.players)} players scored`);
    if (s.ends_in_seconds !== undefined) parts.push('ends in ' + fmtSecs(s.ends_in_seconds));
  } else parts.push('<b>No quiz running</b>');
  const next = s.next_auto_in_seconds;
  parts.push(next === undefined ? '' : next === 'off' ? 'automatic games off' : 'next automatic game in ' + fmtSecs(next));
  const bank = `${esc(s.bank_size ?? '?')} questions downloaded${isYes(s.bank_downloading) ? ' (downloading more…)' : ''}`;
  $('#quizStatus').innerHTML = parts.filter(Boolean).join(' · ') + `<div class="muted">${bank} · ${esc(s.scoreboard_players ?? '?')} players on the scoreboard</div>`;
  $('#quizStart').disabled = running; $('#quizStop').disabled = !running;
}
// Refresh the quiz status every 5 seconds while the Quiz tab is open.
let quizTick = null;
function quizTimer() {
  clearInterval(quizTick); quizTick = null;
  if (botTab() === 'quiz' && $('#page-bot').classList.contains('active') && state.online) quizTick = setInterval(() => {
    if (botTab() !== 'quiz' || !$('#page-bot').classList.contains('active') || !state.online) return quizTimer();
    loadQuizStatus();
  }, 5000);
}
async function loadQuizScores() {
  if (!state.online || !botNick()) return;
  $('#quizScoresMsg').textContent = 'Loading…';
  try {
    const rows = (await hub.botQuiz(botNick(), 'scores')).rows;
    $('#quizScores tbody').innerHTML = rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.nick)}</td><td>${esc(r.points)}</td><td>${esc(r.games)}</td><td>${esc(r.wins)}</td><td>${esc(r.beat_chaser)}</td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">Nobody on the scoreboard yet.</td></tr>';
    $('#quizScoresMsg').textContent = rows.length + ' players';
  } catch (e) { $('#quizScoresMsg').textContent = ''; fail(e); }
}
async function quizAction(btn, sub, okText) {
  btn.disabled = true; $('#quizMsg').textContent = '';
  try {
    const q = await hub.botQuiz(botNick(), sub);
    toast(okText, 'ok');
    if ('running' in q.values) renderQuizStatus(q.values);
  } catch (e) { fail(e); }
  btn.disabled = false;
  await loadQuizStatus();
}
$('#quizStart').onclick = (e) => quizAction(e.currentTarget, 'start', 'Quiz started. Questions are posted in main chat.');
$('#quizStop').onclick = (e) => quizAction(e.currentTarget, 'stop', 'Quiz stopped.');
$('#quizScoresLoad').onclick = loadQuizScores;
$('#quizReset').onclick = async () => {
  if (!(await dialog({ title: 'Reset the scoreboard?', text: 'Clears every player\'s all-time quiz score. This cannot be undone.', ok: 'Reset scoreboard' }))) return;
  $('#quizReset').disabled = true;
  try { await hub.botQuiz(botNick(), 'reset_scores'); toast('Scoreboard cleared.', 'ok'); } catch (e) { fail(e); }
  $('#quizReset').disabled = false;
  await loadQuizScores();
};

// ---- Hub info tab: the text the bot answers hub questions from ----
// Always loaded fresh from the bot (the owner may also edit it in Notepad on the hub PC). Master only.
const HUB_INFO_LIMIT = 20000;
let hubInfoSaved = null; // the text as last loaded or saved, to spot unsaved edits
const hubInfoLen = (s) => [...String(s).replace(/\r\n?/g, '\n')].length;
function hubInfoCount() {
  const n = hubInfoLen($('#hubInfoText').value);
  $('#hubInfoCount').textContent = `${n.toLocaleString('en-GB')} / ${HUB_INFO_LIMIT.toLocaleString('en-GB')}`;
  $('#hubInfoCount').classList.toggle('over', n > HUB_INFO_LIMIT);
  return n;
}
$('#hubInfoText').addEventListener('input', hubInfoCount);
const hubInfoDirty = () => hubInfoSaved !== null && $('#hubInfoText').value.replace(/\r\n?/g, '\n') !== hubInfoSaved;
async function loadHubInfo(ask) {
  if (!state.online || !botNick()) return;
  if (ask && hubInfoDirty() && !(await dialog({ title: 'Discard your changes?', text: 'Loading reads the additional bot info from the bot again. Your unsaved changes in the box will be lost.', ok: 'Load and discard' }))) return;
  if (!ask && hubInfoDirty()) return; // switching tabs never throws away unsaved edits
  $('#hubInfoMsg').textContent = 'Loading…'; $('#hubInfoLoad').disabled = true;
  try {
    const t = await hub.botHubInfoGet(botNick());
    $('#hubInfoText').value = t; hubInfoSaved = t;
    $('#hubInfoMsg').textContent = 'Loaded from the bot.';
  } catch (e) { $('#hubInfoMsg').textContent = ''; fail(e); }
  $('#hubInfoLoad').disabled = false;
  hubInfoCount();
}
$('#hubInfoLoad').onclick = () => loadHubInfo(true);
hub.onBotProgress((p) => { if ($('#hubInfoSave').disabled && p.total > 1) $('#hubInfoMsg').textContent = `Saving… piece ${Math.min(p.done + 1, p.total)} of ${p.total}`; });
$('#hubInfoSave').onclick = async () => {
  const text = $('#hubInfoText').value;
  const n = hubInfoCount();
  if (n > HUB_INFO_LIMIT) return toast(`The additional bot info is ${n.toLocaleString('en-GB')} characters; the limit is 20,000. Shorten it first.`, 'err');
  if (hubInfoSaved === null && !(await dialog({ title: 'Save without loading first?', text: 'This replaces the whole additional bot info file on the hub with the text in the box.', ok: 'Replace it' }))) return;
  const b = $('#hubInfoSave'); b.disabled = true; $('#hubInfoLoad').disabled = true;
  $('#hubInfoMsg').textContent = 'Saving…';
  try {
    const r = await hub.botHubInfoSet(botNick(), text);
    $('#hubInfoText').value = r.saved; hubInfoSaved = r.saved;
    $('#hubInfoMsg').textContent = `Saved (${r.chars.toLocaleString('en-GB')} characters${r.pieces > 1 ? `, sent in ${r.pieces} pieces` : ''}). The box now shows what the bot has.`;
    toast('Additional bot info saved. The bot uses it from its next answer.', 'ok');
  } catch (e) {
    $('#hubInfoMsg').textContent = 'Not saved. See the error.';
    toast(cleanErr(e), 'err');
  }
  b.disabled = false; $('#hubInfoLoad').disabled = false;
  hubInfoCount();
};

// Save settings one at a time; the main process checks each one by reading it back from the bot.
async function botSave(changes) {
  let nick = botNick(); const done = []; const errors = [];
  for (const [name, value] of changes) {
    try {
      await hub.botSet(nick, name, value);
      done.push(name);
      if (name === 'nick') { saveBotNick(String(value).trim()); nick = botNick(); }
    } catch (e) { errors.push(cleanErr(e)); }
  }
  try { state.bot = await hub.botGet(nick); renderBotEdit(); } catch (e) { errors.push(cleanErr(e)); }
  await loadBotStatus();
  if (errors.length) toast((done.length ? `Saved ${done.length}, but:\n` : '') + errors.join('\n'), 'err');
  else if (done.length) toast(`Saved: ${done.join(', ')}\nChecked: the bot reports the new values.`, 'ok');
  else toast('Nothing changed.');
}

$('#page-bot').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-botsave]'); if (!b) return;
  const changes = [];
  for (const el of $$('[data-bot]', $('#' + b.dataset.botsave))) {
    const name = el.dataset.bot; const val = el.value;
    const label = (el.closest('label') || {}).firstChild?.textContent?.trim() || name;
    if (el.type === 'number' && (val.trim() === '' || !Number.isFinite(Number(val)))) return toast(`${label} must be a number`, 'err');
    const rg = FIELD_RANGE[name];
    if (rg && (Number(val) < rg[0] || Number(val) > rg[1])) return toast(`${label} must be from ${rg[0]} to ${rg[1]}`, 'err');
    if (name === 'quiz_duration_minutes' && !el.disabled && Number(val) < 1) return toast('Game length in minutes must be at least 1 (or choose "number of questions")', 'err');
    if (name === 'quiz_region' && !/^([A-Za-z]{2})?$/.test(val.trim())) return toast('Region must be two letters (e.g. GB) or empty for worldwide', 'err');
    if (String(state.bot.values[name] ?? '').replace(/\r\n/g, '\n') !== val.replace(/\r\n/g, '\n')) changes.push([name, val]);
  }
  if (changes.some(([n, v]) => n === 'nick' && !/^[^\s$|<>]+$/.test(v))) return toast('The bot nick cannot be empty or contain spaces, $, |, < or >', 'err');
  b.disabled = true; b.textContent = 'Saving…';
  await botSave(changes);
});
$('#page-bot').addEventListener('change', async (e) => {
  const auto = e.target.closest('[data-autoquiz]');
  if (auto) { auto.disabled = true; return botSave([['quiz_auto_interval_minutes', auto.checked ? String(quizAutoMinutes()) : '0']]); }
  const sw = e.target.closest('[data-sw]'); if (!sw) return;
  sw.disabled = true;
  await botSave([[sw.dataset.sw, sw.checked ? 'yes' : 'no']]);
});

$('#botKeySave').onclick = async () => {
  const k = $('#botKey').value.trim();
  if (!k) return toast('Paste the new API key first.', 'err');
  if (!(await dialog({ title: 'Replace API key?', text: 'The old key stops working for the bot straight away.', ok: 'Replace key' }))) return;
  $('#botKeySave').disabled = true;
  try { const shown = await hub.botSetKey(botNick(), k); toast('API key replaced. The bot reports a key ending ' + keyEnd(shown), 'ok'); } catch (e) { fail(e); }
  $('#botKey').value = ''; // never keep the key in the page
  await loadBot();
};

$('#botTestSend').onclick = async () => {
  const q = $('#botTestIn').value; if (!q.trim()) return;
  const out = $('#botTestOut'); out.classList.remove('hidden'); out.textContent = 'Waiting for the bot…';
  $('#botTestSend').disabled = true;
  try { const r = await hub.botTest(botNick(), q); out.textContent = r.reply + (r.cost ? `\n\n(cost ${r.cost})` : ''); } catch (e) { out.textContent = cleanErr(e); }
  $('#botTestSend').disabled = false;
};
$('#botTestIn').onkeydown = (e) => { if (e.key === 'Enter') $('#botTestSend').click(); };

// "Refresh docs": PMs the bot its own command "#hubdroid refresh" (Master only), shows what the
// bot answers (PM or main chat) for the next 30 seconds, then reloads the status tiles.
let refreshWatch = null;
hub.onChat((m) => {
  if (!refreshWatch || Date.now() > refreshWatch.until || !m.from || m.from === state.me) return;
  if (/^\s*(OK|ERR) \S/.test(m.text)) return; // the app's own botctl answers, not the refresh reply
  if (m.from !== botNick() && !/hubdroid|refresh|docs|github/i.test(m.text)) return;
  const out = $('#botRefreshOut');
  out.textContent = (out.textContent === 'Sent #hubdroid refresh, waiting for the bot…' ? '' : out.textContent + '\n') + `<${m.from}> ${m.text}`;
  clearTimeout(refreshWatch.t);
  refreshWatch.t = setTimeout(() => loadBotStatus(), 1500);
});
$('#botRefreshDocs').onclick = async () => {
  const b = $('#botRefreshDocs'); const out = $('#botRefreshOut');
  b.disabled = true;
  out.classList.remove('hidden'); out.textContent = 'Sent #hubdroid refresh, waiting for the bot…';
  refreshWatch = { until: Date.now() + 30000 };
  try { await hub.pm(botNick(), '#hubdroid refresh'); } catch (e) { out.textContent = cleanErr(e); refreshWatch = null; }
  setTimeout(() => {
    if (out.textContent.startsWith('Sent #hubdroid refresh')) out.textContent = 'Sent #hubdroid refresh. The bot sent no reply; the "Last GitHub docs update" tile shows whether it worked.';
    loadBotStatus(); b.disabled = false;
  }, 8000);
};

// "Restart bot": reload the bot's Lua script on the hub. Shown even when the bot doesn't answer,
// because that is when it's needed. The script is found with !lualist and remembered per hub.
const scriptKey = () => 'botscript:' + botStoreKey();
async function pickBotScript() {
  const list = await hub.command('lualist');
  const scripts = [...new Set((list.match(/\/\S+\.lua\b/g) || []))];
  const saved = localStorage.getItem(scriptKey());
  if (saved && (scripts.includes(saved) || !scripts.length)) return saved;
  const guess = scripts.filter((s) => /droid|bot|ai/i.test(s.split('/').pop()));
  if (scripts.length === 1) return scripts[0];
  if (guess.length === 1) return guess[0];
  const v = await dialog({
    title: 'Which script is the bot?',
    text: scripts.length ? 'The hub has these Lua scripts loaded. Pick the AI bot.' : 'The hub reports no loaded Lua scripts. Enter the full path of the bot script.',
    fields: [scripts.length ? { label: 'Bot script', options: scripts.map((s) => [s, s]) } : { label: 'Bot script path', value: saved || '/etc/verlihub/scripts/hub_droid.lua' }],
    ok: 'Use this script',
  });
  return v && v[0].trim() ? v[0].trim() : null;
}
$('#botRestart').onclick = async () => {
  if (!state.online) return toast('Connect to the hub first.', 'err');
  const b = $('#botRestart'); const out = $('#botRefreshOut');
  b.disabled = true;
  try {
    const script = await pickBotScript();
    if (!script) return;
    if (!(await dialog({ title: 'Restart the AI bot?', text: `Reloads ${script} on the hub. The bot leaves and rejoins; it takes a few seconds.`, ok: 'Restart bot' }))) return;
    out.classList.remove('hidden'); out.textContent = 'Restarting the bot…';
    let r = await hub.command('luareload ' + script);
    if (/not (found|loaded|running)|no such|unknown/i.test(r) && !/now loaded/i.test(r)) r += '\n' + await hub.command('luaload ' + script);
    const ok = /now loaded|loaded|started/i.test(r) && !/error|couldn't|could not|cannot/i.test(r);
    out.textContent = r.trim();
    if (ok) {
      localStorage.setItem(scriptKey(), script);
      toast('Bot restarted: ' + script.split('/').pop(), 'ok');
      setTimeout(() => loadBot(), 3000);
    } else toast('The hub could not restart the bot. Its reply is shown under the buttons.', 'err');
  } catch (e) { fail(e); } finally { b.disabled = false; }
};

$('#botLogLoad').onclick = async () => {
  $('#botLogMsg').textContent = 'Loading…';
  try {
    const rows = await hub.botLog(botNick(), Number((state.bot && state.bot.values.log_size) || 50));
    $('#botLog tbody').innerHTML = rows.map((r) => `<tr><td>${esc(r.time)}</td><td>${esc(r.nick)}</td><td>${esc(r.question)}</td><td>${esc(r.answer)}</td></tr>`).join('')
      || '<tr><td colspan="4" class="muted">No replies yet.</td></tr>';
    $('#botLogMsg').textContent = rows.length + ' replies';
  } catch (e) { $('#botLogMsg').textContent = ''; fail(e); }
};

// ---------- reload hub, available on every page ----------
// Sends !reload (config, triggers, lists), then refreshes what the current page shows.
async function reloadHub() {
  if (!state.online) return toast('Connect to the hub first.', 'err');
  if (state.uhub) return uhReload();
  const btns = $$('.reload-hub, [data-act="reload"]');
  btns.forEach((b) => (b.disabled = true));
  const r = await run('reload', 'Hub reloaded');
  if (r !== null) {
    const page = ($('.page.active') || {}).id || '';
    await loadTriggers();
    if (page === 'page-settings' || state.config.length) await loadConfig();
    if (page === 'page-reg') await loadReg();
    if (page === 'page-hublists') await loadHublists();
    if (page === 'page-bot') await loadBot();
    if (page === 'page-docs' && state.doc && !state.doc.isNew) {
      const fresh = state.triggers.find((t) => t.command === state.doc.command);
      if (fresh) openDoc(fresh);
    }
    if (page === 'page-welcome') { delete $('#welText').dataset.loaded; renderWelcome(); }
  }
  btns.forEach((b) => (b.disabled = false));
}
$$('.page header').forEach((h) => {
  if (h.closest('#page-connect')) return;
  const b = document.createElement('button');
  b.className = 'ghost reload-hub';
  b.title = 'Send !reload: reload config, triggers and lists, then refresh this page';
  b.textContent = '⟳ Reload hub';
  b.onclick = reloadHub;
  h.appendChild(b);
});

// ---------- start ----------
(async () => {
  state.profiles = await hub.loadProfiles();
  renderProfiles();
  if (state.profiles.length) { renderProfiles('0'); fillProfileForm(state.profiles[0]); }
  go('connect');
})();
