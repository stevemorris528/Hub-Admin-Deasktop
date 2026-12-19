const { app, BrowserWindow, WebContentsView, ipcMain, safeStorage, Menu, dialog } = require('electron');
const uconf = require('./uhubconf');
const { AsyncLocalStorage } = require('async_hooks');
const path = require('path');
const fs = require('fs');
const { NmdcClient } = require('./nmdc');
const ptokax = require('./ptokax');
const { AdcClient, newPid } = require('./adc');
const { detect } = require('./detect');
const vh = require('./verlihub');
const bot = require('./bot');

let win;
// One entry per hub tab, in tab order. Each tab is a whole page of the interface with its own hub connection:
// { id, wc, view, client, wanted, retry, name, addr, state }. The first one is the window's own page (no view); the others lie on top of it.
const hubs = [];
let shown = null; // the tab on screen
const ctx = new AsyncLocalStorage(); // the tab whose request is being handled
const handle = (ch, fn) => ipcMain.handle(ch, (e, ...args) => ctx.run(hubs.find((h) => h.wc === e.sender), () => fn(e, ...args)));
const profilesFile = () => path.join(app.getPath('userData'), 'profiles.json');

function loadProfiles() {
  try {
    const list = JSON.parse(fs.readFileSync(profilesFile(), 'utf8'));
    return list.map((p) => {
      const out = { ...p };
      if (p.passwordEnc && safeStorage.isEncryptionAvailable()) {
        try { out.password = safeStorage.decryptString(Buffer.from(p.passwordEnc, 'base64')); } catch { out.password = ''; }
      }
      delete out.passwordEnc;
      return out;
    });
  } catch { return []; }
}

const profileKey = (p) => `${p.nick}@${p.host}:${p.port}`;

// Change one saved hub, starting from what is on disk now: another copy of the app may have saved hubs too.
function changeProfiles(fn) {
  const file = profilesFile();
  const list = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  fn(list);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`; // never leaves a half-written file
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
  fs.renameSync(tmp, file);
  return loadProfiles();
}

function saveProfile(p) {
  const out = { ...p };
  delete out.password;
  if (p.savePassword && p.password && safeStorage.isEncryptionAvailable()) {
    out.passwordEnc = safeStorage.encryptString(p.password).toString('base64');
  }
  return changeProfiles((list) => {
    const at = list.findIndex((x) => profileKey(x) === profileKey(p));
    if (at === -1) list.push(out); else list[at] = out;
  });
}

const deleteProfile = (p) => changeProfiles((list) => {
  const at = list.findIndex((x) => profileKey(x) === profileKey(p));
  if (at !== -1) list.splice(at, 1);
});

const send = (h, ch, data) => {
  if (ch === 'hub:status') { h.state = data.state; tabsChanged(); }
  if (ch === 'hub:hubname') { h.name = data; tabsChanged(); }
  if (!h.wc.isDestroyed()) h.wc.send(ch, data);
};
const need = () => { const { client } = ctx.getStore() || {}; if (!client || !client.loggedIn) throw new Error('Not connected to a hub'); return client; };

// ---------- hub tabs ----------
let nextTab = 1;
const PREFS = { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false };
const PAGE = path.join(__dirname, 'ui', 'index.html');
const freshHub = (wc, view) => ({ id: nextTab++, wc, view, client: null, wanted: null, retry: { n: 0, timer: null, lost: false }, name: '', addr: '', state: 'disconnected' });
const tabList = () => hubs.map((h) => ({ id: h.id, name: h.name, addr: h.addr, state: h.state, on: h === shown }));
function tabsChanged() { const list = tabList(); hubs.forEach((h) => { if (!h.wc.isDestroyed()) h.wc.send('tabs', list); }); }
function fitViews() { const [width, height] = win.getContentSize(); hubs.forEach((h) => { if (h.view) h.view.setBounds({ x: 0, y: 0, width, height }); }); }
function showTab(h) {
  shown = h;
  hubs.forEach((x) => { if (x.view) x.view.setVisible(x === h); });
  h.wc.focus();
  tabsChanged();
}
function addTab() {
  let h;
  if (!hubs.some((x) => !x.view)) h = freshHub(win.webContents, null); // the window's own page is free again
  else {
    const view = new WebContentsView({ webPreferences: PREFS });
    view.setBackgroundColor('#14171c');
    h = freshHub(view.webContents, view);
    win.contentView.addChildView(view);
    rightClickMenu(view.webContents);
  }
  hubs.push(h);
  h.wc.loadFile(PAGE, { query: { tab: String(h.id) } });
  fitViews(); showTab(h);
}
function closeTab(h) {
  stopHub(h);
  const at = hubs.indexOf(h); hubs.splice(at, 1);
  if (h.view) { win.contentView.removeChildView(h.view); h.wc.close(); } else if (hubs.length) h.wc.loadFile(PAGE);
  if (!hubs.length) return addTab();
  if (shown === h) showTab(hubs[Math.min(at, hubs.length - 1)]); else tabsChanged();
  return undefined;
}
handle('tabs:list', () => tabList());
handle('tabs:new', () => { addTab(); });
handle('tabs:show', (_e, id) => { const h = hubs.find((x) => x.id === id); if (h) showTab(h); });
handle('tabs:close', (_e, id) => { const h = hubs.find((x) => x.id === id); if (h) setImmediate(closeTab, h); });

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 980, minHeight: 640,
    title: 'Hub Admin',
    backgroundColor: '#14171c',
    webPreferences: PREFS,
  });
  Menu.setApplicationMenu(null);
  hubs.push(freshHub(win.webContents, null)); [shown] = hubs;
  win.loadFile(PAGE);
  win.on('resize', fitViews);
  rightClickMenu(win.webContents);
  if (process.env.VHADMIN_DEVTOOLS) win.webContents.openDevTools();
}

function rightClickMenu(wc) {
  // Right-click menu: Cut / Copy / Paste / Select all in text boxes, Copy on selected text.
  wc.on('context-menu', (_e, p) => {
    const f = p.editFlags;
    const items = p.isEditable
      ? [{ label: 'Cut', role: 'cut', enabled: f.canCut }, { label: 'Copy', role: 'copy', enabled: f.canCopy }, { label: 'Paste', role: 'paste', enabled: f.canPaste },
        { type: 'separator' }, { label: 'Select all', role: 'selectAll', enabled: f.canSelectAll }]
      : p.selectionText.trim() ? [{ label: 'Copy', role: 'copy' }] : [];
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
}

handle('profiles:load', () => loadProfiles());
handle('profiles:save', (_e, p) => saveProfile(p));
handle('profiles:delete', (_e, p) => deleteProfile(p));

// Auto reconnect: if the connection is lost (closed, or the hub stops answering the connection check),
// log in again with the same details. Not after "Disconnect", a wrong password, a taken nick or a redirect.
const RETRY_DELAYS = [5, 10, 30, 60]; // seconds; then every 60 s
// A tab's `wanted` is the login to keep alive, or null after Disconnect.

// Our permanent ADC ID. It is private (only ever sent to the hub when logging in), so it is stored encrypted.
let pid = null;
function adcPid() {
  if (pid) return pid;
  const file = path.join(app.getPath('userData'), 'adc-id.json');
  try { pid = safeStorage.decryptString(Buffer.from(JSON.parse(fs.readFileSync(file, 'utf8')).pidEnc, 'base64')); } catch { pid = null; }
  if (!/^[A-Z2-7]{39}$/.test(pid || '')) {
    pid = newPid();
    if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(file, JSON.stringify({ pidEnc: safeStorage.encryptString(pid).toString('base64') }));
  }
  return pid;
}

// The connection is gone: try again later, if the login is still wanted.
function lostClient(h, c, why) {
  if (c !== h.client || !h.wanted) return;
  if (c.refused) { h.wanted = null; return; } // wrong password, nick taken or redirected: don't loop
  h.retry.lost = true;
  const wait = Math.max(RETRY_DELAYS[Math.min(h.retry.n, RETRY_DELAYS.length - 1)], c.retryAfter || 0) * (Number(process.env.VHADMIN_RETRY_SCALE) || 1);
  h.retry.n++;
  send(h, 'hub:status', { state: 'connecting', text: `${why}. Reconnecting in ${Math.round(wait)} s (try ${h.retry.n})…` });
  clearTimeout(h.retry.timer);
  h.retry.timer = setTimeout(() => { if (h.wanted && h.client === c) startClient(h, h.wanted); }, wait * 1000);
}

// p.proto is 'nmdc' or 'adc' when the address said so (nmdcs://, adcs://…) or it was found before; else find out.
function startClient(h, p) {
  if (p.proto) return openClient(h, p);
  const d = detect({ host: p.host, port: Number(p.port) || 411, tlsOnly: !!p.tls });
  const c = { loggedIn: false, opts: { tls: false }, disconnect: () => d.cancel() };
  h.client = c;
  if (!h.retry.lost) send(h, 'hub:status', { state: 'connecting', text: 'Checking the hub type…' });
  d.done.then((r) => {
    if (c !== h.client || !h.wanted) { if (r.sock) r.sock.destroy(); return; }
    h.wanted = { ...h.wanted, proto: r.proto, tls: r.tls }; // reconnects use the same type
    openClient(h, h.wanted, r.sock ? r : null);
  }, (e) => {
    if (c !== h.client) return;
    if (!h.retry.lost) send(h, 'hub:status', { state: 'error', text: e.message });
    lostClient(h, c, 'Connection lost');
  });
}

// Hubs that banned us for sending chat lines too fast: there we always take it slowly, whatever our class.
const slowFile = () => path.join(app.getPath('userData'), 'slow-hubs.json');
const slowKey = (p) => `${p.host}:${Number(p.port) || 411}`.toLowerCase();
function slowHubs() { try { const l = JSON.parse(fs.readFileSync(slowFile(), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } }

function openClient(h, p, pre) {
  const label = (p.proto === 'adc' ? 'ADC' : 'NMDC') + (p.tls ? 'S' : '');
  const c = new (p.proto === 'adc' ? AdcClient : NmdcClient)({
    host: p.host, port: Number(p.port) || 411, nick: p.nick, password: p.password,
    encoding: p.encoding || 'utf8', tls: !!p.tls, cmdPrefix: p.cmdPrefix || '!', hubSecurity: p.hubSecurity || '', slow: slowHubs().includes(slowKey(p)), pid: p.proto === 'adc' ? adcPid() : undefined,
    checkEvery: Number(process.env.VHADMIN_CHECK_MS) || undefined, answerWithin: Number(process.env.VHADMIN_ANSWER_MS) || undefined,
  });
  h.client = c;
  c.on('flooded', () => { try { fs.writeFileSync(slowFile(), JSON.stringify([...new Set([...slowHubs(), slowKey(p)])])); } catch { /* only this session then */ } });
  c.on('status', (s) => {
    if (c !== h.client) return;
    if (s.state === 'online') {
      const was = h.retry.lost;
      h.retry = { n: 0, timer: null, lost: false };
      s = { ...s, uhub: !!c.isUhub, ynhub: !!c.isYnhub, ptokax: !!c.isPtokax, text: `${s.text} (${label}${c.isUhub ? ', uHub' : c.isYnhub ? ', YnHub' : c.isPtokax ? ', PtokaX' : ''})` };
      return send(h, 'hub:status', was ? { ...s, reconnected: true } : s);
    }
    // While reconnecting, errors are shown as "Reconnecting…", not as a new error box each try.
    if (h.retry.lost && h.wanted && !c.refused && (s.state === 'error' || s.state === 'disconnected')) return;
    send(h, 'hub:status', s);
  });
  c.on('closed', () => lostClient(h, c, c.stale ? 'The hub stopped answering' : 'Connection lost'));
  c.on('chat', (m) => { if (c === h.client) send(h, 'hub:chat', m); });
  c.on('users', (u) => { if (c === h.client) send(h, 'hub:users', u); });
  c.on('hubname', (n) => { if (c === h.client) send(h, 'hub:hubname', n); });
  c.on('topic', (t) => { if (c === h.client) send(h, 'hub:topic', t); });
  c.connect(pre);
}

// Drop a tab's connection and stop trying to get it back.
function stopHub(h) {
  h.wanted = null; clearTimeout(h.retry.timer); h.retry = { n: 0, timer: null, lost: false };
  const old = h.client; h.client = null;
  if (old) old.disconnect();
}

handle('hub:connect', (_e, p) => {
  const h = ctx.getStore();
  stopHub(h);
  h.wanted = { ...p }; h.name = ''; h.addr = `${p.host}:${p.port}`;
  startClient(h, h.wanted);
  tabsChanged();
  return true;
});

handle('hub:disconnect', () => {
  const h = ctx.getStore();
  stopHub(h);
  send(h, 'hub:status', { state: 'disconnected', text: 'Disconnected' });
  return true;
});
handle('hub:say', (_e, text) => { need().say(text); return true; });
handle('hub:pm', (_e, nick, text) => { need().pm(nick, text); return true; });
// The dashboard's questions: the hub bot may say something else meanwhile, so only take what looks like the answer (or a refusal).
const NO = 'no rights|unknown command|not? (?:found|exist)';
const STAT_MATCH = { hubinfo: new RegExp(`hub information|\\[\\*\\].*(?:uptime|version)|${NO}`, 'i'), sysinfo: new RegExp(`system information|cpu usage|total ram|${NO}`, 'i') };
handle('hub:command', async (_e, line) => (await need().command(line)).text);
handle('hub:stats', async (_e, what) => (await need().command(what, { match: STAT_MATCH[what] })).text);

// ---- PtokaX ----
handle('px:commands', async () => [...await ptokax.allowed(need())]);
handle('px:accounts', () => ptokax.accounts(need()));
handle('px:editAccount', (_e, what, nick, value) => ptokax.editAccount(need(), what, nick, value));
handle('uconf:pick', async (e) => { const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender) || win, { title: 'The hub\'s uhub.conf', defaultPath: fs.existsSync('C:\\uhub\\uhub.conf') ? 'C:\\uhub\\uhub.conf' : undefined, filters: [{ name: 'uHub settings', extensions: ['conf'] }], properties: ['openFile'] }); return r.canceled ? null : r.filePaths[0]; });
handle('uconf:read', (_e, f) => uconf.read(f));
handle('uconf:save', (_e, f, changes) => uconf.save(f, changes));
handle('uconf:plugins', (_e, f, list) => uconf.savePlugins(f, list));
handle('uconf:readFile', (_e, f, t) => uconf.readFile(f, t));
handle('uconf:writeFile', (_e, f, t, text) => uconf.writeFile(f, t, text));
handle('px:admin', (_e, line) => ptokax.admin(need(), line));
handle('px:info', () => need().pxInfo || null);
handle('px:act', (_e, what, nick, addr, msg) => ptokax.act(need(), what, nick, addr, msg));

// ---- Docs / triggers ----
handle('vh:triggers', async () => {
  const r = await need().command('lsttrigger');
  return vh.parseTriggerList(r.text);
});

handle('vh:getTriggerText', async (_e, t) => {
  const c = need();
  if (t.flags & vh.FLAGS.DB) {
    // Current Verlihub uses !gettrigger; some builds list it as !triggerget.
    for (const name of ['gettrigger', 'triggerget']) {
      const r = await c.command(name + ' ' + t.command);
      if (/^Trigger definition:/i.test(r.text.trim())) return { text: vh.parseGetTrigger(r.text), source: 'db' };
    }
    throw new Error('The hub would not show the text of ' + t.command);
  }
  // Stored in a file on the server: fire the trigger and capture what the hub sends us.
  const senders = [...new Set([t.sender, c.hubSecurity].filter(Boolean))];
  const fire = () => c.request(t.command, { from: senders.length ? senders : undefined, timeout: 6000 })
    .then((r) => (UNKNOWN_CMD.test(r.text.trim().split(/\r?\n/)[0]) && (!t.sender || r.from !== t.sender) ? null : r))
    .catch(() => null);

  let r = await fire();
  let widened = false;
  if (!r) {
    // The doc only answers some classes (e.g. +motd_master), so the hub says "unknown command" to us.
    // Briefly open its class range and pause "on login", read it, then put the original settings back.
    const orig = { command: t.command, flags: t.flags, minClass: t.minClass, maxClass: t.maxClass };
    const open = await c.command('modtrigger ' + vh.triggerArgs({ command: t.command, flags: t.flags & ~vh.FLAGS.LOGIN, minClass: -1, maxClass: 10 }));
    if (!/success|modified/i.test(open.text)) throw new Error(`Could not read ${t.command}: the hub would not let the app open it.\nHub replied: ${open.text.trim().slice(0, 300)}`);
    widened = true;
    try {
      r = await fire();
    } finally {
      await c.command('modtrigger ' + vh.triggerArgs(orig));
      const after = vh.parseTriggerList((await c.command('lsttrigger')).text);
      const problem = vh.verifyTrigger(orig, after);
      if (problem) throw new Error(`WARNING: could not restore ${t.command} (${problem}). Set its classes to ${t.minClass}–${t.maxClass} and flags to ${t.flags} by hand.`);
    }
    if (!r) throw new Error(`The hub did not send the text of ${t.command}. Its file may be missing or empty on the server.`);
  }
  return { text: r.text.replace(/\r\n/g, '\n'), source: 'file', widened };
});
const UNKNOWN_CMD = /unknown|not recogni[sz]ed|no such command|command not found|no rights/i;

handle('vh:saveTrigger', async (_e, t, isNew) => {
  const c = need();
  const r = await c.command((isNew ? 'addtrigger ' : 'modtrigger ') + vh.triggerArgs(t));
  // Never trust the reply alone: read the list back and check the hub really applied it.
  const after = vh.parseTriggerList((await c.command('lsttrigger')).text);
  const problem = vh.verifyTrigger(t, after);
  if (problem) throw new Error(`The hub did not save ${t.command}: ${problem}.\nHub replied: ${r.text.trim().slice(0, 300)}`);

  // Verlihub says "successfully modified" even when writing to its database fails; the change then
  // disappears on the next !reload. So reload now and check the change is still there.
  await c.command('reload');
  const reloaded = vh.parseTriggerList((await c.command('lsttrigger')).text);
  const lost = vh.verifyTrigger(t, reloaded);
  let textLost = false;
  if (!lost && t.text !== undefined) {
    const stored = await dbTriggerText(c, t.command);
    textLost = stored === null || !vh.sameText(stored, vh.storedText(t.text));
  }
  if (lost || textLost) {
    throw new Error(`The hub accepted ${t.command} but did NOT store it in its database, so the change was lost when the hub reloaded.`
      + ' This usually means the text has characters the hub database cannot store (emoji, special symbols or accented letters with the wrong Text encoding under Connection > Advanced).'
      + ' Remove those characters and save again.');
  }
  return r.text.trim().split(/\r?\n/)[0] + '\nStored permanently (checked after a hub reload).';
});

async function dbTriggerText(c, command) {
  for (const name of ['gettrigger', 'triggerget']) {
    const r = await c.command(name + ' ' + command);
    if (/^Trigger definition:/i.test(r.text.trim())) return vh.parseGetTrigger(r.text);
  }
  return null;
}

handle('vh:deleteTrigger', async (_e, command) => (await need().command('deltrigger ' + command)).text);

// ---- Registered users ----
async function regListAll(c) {
  const all = [];
  for (const cls of vh.REG_CLASSES) {
    const r = await c.command('reglist ' + cls);
    vh.parseRegList(r.text).forEach((u) => all.push({ ...u, cls }));
  }
  return all;
}
async function regClassOf(c, nick) {
  for (const cls of vh.REG_CLASSES) {
    const r = await c.command('reglist ' + cls);
    if (vh.parseRegList(r.text).some((u) => u.nick.toLowerCase() === nick.toLowerCase())) return cls;
  }
  return null;
}
async function regCmd(c, line) {
  const r = await c.command(line);
  if (vh.REPLY_ERROR.test(r.text)) throw new Error('Hub replied: ' + r.text.trim().slice(0, 300));
  return r.text;
}
const badNick = (n) => !n || /[\s$|<>]/.test(n);
const badPass = (p) => !p || /[\s|$]/.test(p);

handle('reg:list', async () => regListAll(need()));
handle('reg:info', async (_e, nick) => (await need().command('reginfo ' + nick)).text);

handle('reg:new', async (_e, nick, cls, pass) => {
  const c = need();
  if (badNick(nick)) throw new Error('Nick cannot be empty or contain spaces, $, |, < or >');
  if (badPass(pass)) throw new Error('Password cannot be empty or contain spaces, $ or |');
  const reply = await regCmd(c, `regnew ${nick} ${cls} ${pass}`);
  if ((await regClassOf(c, nick)) !== Number(cls)) throw new Error(`The hub did not register ${nick}.\nHub replied: ${reply.trim().slice(0, 300)}`);
  return reply;
});

handle('reg:pass', async (_e, nick, pass) => {
  if (badPass(pass)) throw new Error('Password cannot be empty or contain spaces, $ or |');
  return regCmd(need(), `regpass ${nick} ${pass}`);
});

handle('reg:class', async (_e, nick, cls) => {
  const c = need();
  const reply = await regCmd(c, `regclass ${nick} ${cls}`);
  const now = await regClassOf(c, nick);
  if (now !== Number(cls)) throw new Error(`The hub did not change the class of ${nick} (still ${now}).\nHub replied: ${reply.trim().slice(0, 300)}`);
  return reply;
});

handle('reg:del', async (_e, nick) => {
  const c = need();
  const reply = await regCmd(c, `regdel ${nick}`);
  if ((await regClassOf(c, nick)) !== null) throw new Error(`The hub did not remove ${nick}.\nHub replied: ${reply.trim().slice(0, 300)}`);
  return reply;
});

handle('reg:enable', async (_e, nick, on) => regCmd(need(), `${on ? 'regenable' : 'regdisable'} ${nick}`));

// Verlihub has no rename: register the new nick with the same class, then remove the old one.
handle('reg:rename', async (_e, oldNick, newNick, pass) => {
  const c = need();
  if (badNick(newNick)) throw new Error('Nick cannot be empty or contain spaces, $, |, < or >');
  if (badPass(pass)) throw new Error('Password cannot be empty or contain spaces, $ or |');
  const cls = await regClassOf(c, oldNick);
  if (cls === null) throw new Error(`${oldNick} is not registered`);
  if ((await regClassOf(c, newNick)) !== null) throw new Error(`${newNick} is already registered`);
  await regCmd(c, `regnew ${newNick} ${cls} ${pass}`);
  if ((await regClassOf(c, newNick)) !== cls) throw new Error(`The hub did not register ${newNick}; ${oldNick} was left unchanged.`);
  await regCmd(c, `regdel ${oldNick}`);
  return `${oldNick} renamed to ${newNick} (class ${cls}).`;
});

// ---- Hublists ----
const HL_VARS = ['hublist_host', 'hublist_port', 'hublist_send_minshare', 'hublist_send_listhost', 'timer_hublist_period'];
async function hublistGet(c) {
  const cfg = vh.parseConfig((await c.command('gc')).text);
  const v = Object.fromEntries(cfg.filter((x) => HL_VARS.includes(x.name)).map((x) => [x.name, x.value.trim()]));
  if (!('hublist_host' in v)) throw new Error('Could not read hublist settings (needs Admin class or higher)');
  return {
    hosts: (v.hublist_host || '').split(/\s+/).filter(Boolean),
    port: Number(v.hublist_port || 2501),
    minshare: v.hublist_send_minshare !== '0',
    listhost: v.hublist_send_listhost !== '0',
    period: Number(v.timer_hublist_period || 0),
  };
}
handle('hl:get', async () => hublistGet(need()));

handle('hl:save', async (_e, s) => {
  const c = need();
  const hosts = s.hosts.map((h) => h.trim()).filter(Boolean);
  if (hosts.some((h) => /[\s$|]/.test(h))) throw new Error('A hublist address cannot contain spaces, $ or |');
  const cur = await hublistGet(c);
  const want = {
    hublist_host: hosts.join(' '),
    hublist_port: String(s.port),
    hublist_send_minshare: s.minshare ? '1' : '0',
    hublist_send_listhost: s.listhost ? '1' : '0',
    timer_hublist_period: String(s.period),
  };
  const have = {
    hublist_host: cur.hosts.join(' '), hublist_port: String(cur.port),
    hublist_send_minshare: cur.minshare ? '1' : '0', hublist_send_listhost: cur.listhost ? '1' : '0', timer_hublist_period: String(cur.period),
  };
  const replies = [];
  for (const k of HL_VARS) if (want[k] !== have[k]) replies.push((await c.command(`set ${k} ${want[k]}`)).text.trim());
  const now = await hublistGet(c);
  if (now.hosts.join(' ') !== want.hublist_host) throw new Error('The hub did not save the hublist addresses.\nHub replied: ' + replies.join(' / ').slice(0, 300));
  if (String(now.port) !== want.hublist_port) throw new Error('The hub did not save the hublist port.\nHub replied: ' + replies.join(' / ').slice(0, 300));
  if (String(now.period) !== want.timer_hublist_period) throw new Error('The hub did not change Manual/Automatic registration.\nHub replied: ' + replies.join(' / ').slice(0, 300));
  return { saved: now, changed: replies.length };
});

// Check whether a hublist registration server is up: it should greet us with $Lock.
function probeHublist(host, port) {
  return new Promise((resolve) => {
    const net = require('net');
    let data = '';
    const s = net.connect({ host, port });
    const done = (live, text) => { s.destroy(); resolve({ host, live, text }); };
    s.setTimeout(6000, () => done(false, data ? 'Answers, but not like a hublist' : 'No answer'));
    s.on('data', (d) => { data += d.toString('latin1'); if (data.includes('|')) done(/^\$Lock/.test(data), /^\$Lock/.test(data) ? 'Live' : 'Not a hublist'); });
    s.on('error', (e) => done(false, e.code === 'ENOTFOUND' ? 'Address not found' : 'Down (' + e.code + ')'));
  });
}
handle('hl:probe', async (_e, hosts, port) => Promise.all(hosts.map((h) => probeHublist(h, Number(port) || 2501))));

// !hublist answers "Registering in hublists, please wait." and later sends the results.
handle('hl:register', async () => {
  const c = need();
  const first = (await c.command('hublist')).text.trim();
  if (/nothing to do|no rights|invalid/i.test(first)) throw new Error('Hub replied: ' + first);
  if (/finished registering/i.test(first)) return first;
  const done = await c.waitMessage(/finished registering in hublists|hublist/i, 120000);
  return done.text.replace(/^[\r\n]+/, '').trimEnd();
});

// ---- Hub settings ----
handle('vh:config', async () => vh.parseConfig((await need().command('gc')).text));
// Set a hub setting, then read it back (and again after a reload) to be sure it was really stored.
handle('vh:set', async (_e, name, value) => {
  const c = need();
  if (/[\r\n]/.test(value)) throw new Error('Hub settings must be one line. Use a doc (MOTD & docs) for longer texts.');
  const r = (await c.command(`set ${name} ${value}`)).text.trim();
  const read = async () => (vh.parseConfig((await c.command('gc')).text).find((x) => x.name === name) || {}).value;
  const now = await read();
  if (now === undefined) throw new Error(`${name} is not a setting on this hub.\nHub replied: ${r.slice(0, 300)}`);
  if (now.trim() !== value.trim()) throw new Error(`The hub did not change ${name} (it is still "${now}").\nHub replied: ${r.slice(0, 300)}`);
  await c.command('reload');
  const after = await read();
  if ((after || '').trim() !== value.trim()) throw new Error(`The hub accepted ${name} but did NOT store it, so it went back to "${after}" after a reload.\nHub replied: ${r.slice(0, 300)}`);
  return r.split(/\r?\n/)[0] + '\nStored permanently (checked after a hub reload).';
});

// ---- AI bot (see BOT-PROTOCOL.md) ----
// The app PMs the bot "botctl <command>" and the bot answers "OK <command>" plus "name = value" lines.
// The bot checks the sender's class itself; the app never trusts its own view of rights.
async function botAsk(nick, cmd, args = '', timeout = 15000, alsoFrom = []) {
  const c = need();
  if (!nick || /[\s$|<>]/.test(nick)) throw new Error("Enter the bot's nick on the hub first");
  const line = bot.command(cmd) + (args !== '' ? ' ' + args : '');
  // Notice if the bot answers with something else (a bot without the control commands treats "botctl" as chat).
  // Give up 3 seconds after such an answer instead of waiting the full time.
  let other = ''; let giveUp;
  const early = new Promise((_res, rej) => { giveUp = rej; });
  early.catch(() => {});
  const spy = (m) => {
    if (m.pm && (m.from === nick || alsoFrom.includes(m.from)) && !/^\s*(OK|ERR) /.test(m.text) && !other) {
      other = m.text; setTimeout(() => giveUp(new Error('not the protocol')), 3000);
    }
  };
  c.on('chat', spy);
  let r;
  try {
    r = await Promise.race([c.pmRequest(nick, line, { match: new RegExp('^\\s*(OK|ERR) ' + cmd + '(\\s|$)'), timeout, from: alsoFrom }), early]);
  } catch (e) {
    if (!c.loggedIn) throw e;
    if (other) throw new Error(`${nick} answered, but not with the control commands: its bot script does not support Hub Admin yet. Add the commands from BOT-PROTOCOL.md to the bot script. (It replied: "${other.slice(0, 120)}")`);
    const where = c.users.has(nick) ? `${nick} is online but did not answer.` : `${nick} is not in the hub's user list.`;
    throw new Error(`${where} Check the bot's nick, and that the bot script is running and has the commands from BOT-PROTOCOL.md.`);
  } finally { c.off('chat', spy); }
  const p = bot.parseReply(r.text, cmd);
  if (!p.ok) throw new Error(`${nick}: ${p.error}`);
  return p;
}

handle('bot:status', async (_e, nick) => (await botAsk(nick, 'status', '', 8000)).values);
handle('bot:get', async (_e, nick) => { const p = await botAsk(nick, 'get'); return { values: p.values, order: p.order }; });

handle('bot:set', async (_e, nick, name, value) => {
  if (!/^[A-Za-z0-9_.-]+$/.test(name)) throw new Error('Bad setting name: ' + name);
  if (name === 'key') throw new Error('Use "Replace key" to change the API key');
  // After a nick change the bot may answer under its old or its new nick.
  const newNick = name === 'nick' ? String(value).trim() : nick;
  const p = await botAsk(nick, 'set', `${name} ${bot.escVal(value)}`, 15000, newNick !== nick ? [newNick] : []);
  if (!(name in p.values)) throw new Error(`${nick} did not confirm the new value of ${name}`);
  if (!bot.sameVal(p.values[name], value)) throw new Error(`${nick} stored a different value for ${name}: "${p.values[name].slice(0, 200)}"`);
  // Read everything back to be sure the change is really there.
  const back = await botAsk(newNick, 'get');
  if (!bot.sameVal(back.values[name] ?? '', value)) throw new Error(`${nick} said it saved ${name}, but reading it back shows "${String(back.values[name] ?? '').slice(0, 200)}"`);
  return back.values[name];
});

handle('bot:setKey', async (_e, nick, key) => {
  const c = need();
  if (!c.opts.tls) throw new Error('The API key can only be sent over an encrypted connection. Tick "Encrypted only (nmdcs / adcs)" under Connection > Advanced and connect again.');
  key = String(key || '').trim();
  if (key.length < 8 || /\s/.test(key)) throw new Error('That does not look like an API key (no spaces, at least 8 characters)');
  const p = await botAsk(nick, 'setkey', bot.escVal(key));
  const shown = p.values.key || '';
  if (!shown.endsWith(key.slice(-4))) throw new Error(`${nick} did not confirm the new key (it reports "${shown}")`);
  return shown;
});

handle('bot:log', async (_e, nick, count) => {
  const p = await botAsk(nick, 'log', String(Number(count) || 50));
  return p.rows.map(bot.parseLogRow).filter(Boolean);
});

handle('bot:test', async (_e, nick, message) => {
  if (!String(message || '').trim()) throw new Error('Type a message to test');
  const p = await botAsk(nick, 'test', bot.escVal(message), 60000);
  return { reply: p.values.reply ?? p.rows.join('\n'), cost: p.values.cost };
});

// Quiz: botctl quiz status|start|stop|scores|reset_scores. Scores are nick<TAB>points<TAB>games<TAB>wins<TAB>beat_chaser.
handle('bot:quiz', async (_e, nick, sub) => {
  if (!['status', 'start', 'stop', 'scores', 'reset_scores'].includes(sub)) throw new Error('Unknown quiz command: ' + sub);
  const p = await botAsk(nick, 'quiz', sub, sub === 'status' ? 8000 : 15000);
  const rows = sub === 'scores' ? p.rows.map((raw) => {
    const f = raw.split('\t').map(bot.unescVal);
    return f.length >= 2 ? { nick: f[0], points: f[1], games: f[2] ?? '', wins: f[3] ?? '', beat_chaser: f[4] ?? '' } : null;
  }).filter(Boolean) : [];
  return { values: p.values, rows };
});

// Hub info text (the bot answers hub questions from it). Always read fresh: it can also be edited in Notepad on the hub PC.
handle('bot:hubInfoGet', async (_e, nick) => {
  const p = await botAsk(nick, 'get', '', 20000);
  if (!('hub_info' in p.values)) throw new Error(`${nick} did not send hub_info. Its bot program may be older than the hub info feature.`);
  return bot.hubInfoText(p.values.hub_info);
});
// Save: replace the whole text. Long text goes in pieces (hub PM limit 1,024): set hub_info, then set hub_info_add.
handle('bot:hubInfoSet', async (e, nick, text) => {
  const plain = bot.hubInfoText(text);
  const total = bot.hubInfoLength(plain);
  if (total > bot.HUB_INFO_LIMIT) throw new Error(`The text is ${total} characters; the limit is ${bot.HUB_INFO_LIMIT}. Nothing was saved.`);
  const pieces = plain === '' ? [''] : bot.splitHubInfo(plain);
  let chars = null;
  for (let i = 0; i < pieces.length; i++) {
    const name = i === 0 ? 'hub_info' : 'hub_info_add';
    e.sender.send('bot:progress', { done: i, total: pieces.length });
    let p;
    try { p = await botAsk(nick, 'set', `${name} ${bot.escVal(pieces[i])}`, 20000); } catch (err) {
      throw new Error(`Saving stopped at piece ${i + 1} of ${pieces.length}: ${err.message.replace(/^[^:]+: /, '')}` + (i ? '\nOnly part of the text is saved now. Click Save again to save it all.' : ''));
    }
    if (i === 0) chars = bot.hubInfoLength(p.values.hub_info ?? '');
    else chars = Number(p.values.hub_info_chars);
  }
  e.sender.send('bot:progress', { done: pieces.length, total: pieces.length });
  if (chars !== total) throw new Error(`The bot reports ${chars} characters saved, but the text is ${total}.\nClick Save again to save it all.`);
  return { saved: await (async () => { const p = await botAsk(nick, 'get', '', 20000); return bot.hubInfoText(p.values.hub_info ?? ''); })(), pieces: pieces.length, chars: total };
});

handle('hub:info', () => { const { client } = ctx.getStore(); return { tls: !!(client && client.opts.tls), loggedIn: !!(client && client.loggedIn) }; });

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { hubs.forEach((h) => { if (h.client) h.client.disconnect(); }); app.quit(); });
