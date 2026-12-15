/* global hub, $, $$, esc, state, toast, fail, dialog, go, genPass, renderUsers */
// Pages and buttons for PtokaX hubs. Elements marked px-only show on PtokaX. Anything marked data-pc="command …" only shows
// when the hub's own !help lists one of those commands for you.

const PX_NO = /^(?:\*\*\* )?(?:Error|Sorry|Syntax error|Please don't|You (?:are not|can)|(?:Nick|User|IP|Range) .* (?:already|is not in)|\S+ is already)/i;
const pxErr = (r) => { const l = r.trim().split(/\r?\n/)[0] || ''; return PX_NO.test(l) ? l.replace(/^\*\*\* /, '') : null; };
const pxCan = (c) => !!state.pxCmds && state.pxCmds.has(c);
const pxFirst = (...cmds) => cmds.find(pxCan);
const pxBadWord = (s) => !s || /[\s|$<>]/.test(s);
const PX_NICK_ERR = 'Enter a nick without spaces, $, |, < or >.';
const PX_PROFILES = ['Reg', 'VIP', 'Operator', 'Master'];
const PX_PASS_ERR = 'Enter a password without spaces, $ or |.';

async function pxSet(on) {
  state.ptokax = on;
  document.body.classList.toggle('ptokax', on);
  state.pxCmds = null; state.pxLoaded = {};
  pxApply();
  if (!on) return;
  $('#pxUptime').textContent = '–'; $('#pxUptimeNote').textContent = ''; $('#dashTopic').textContent = '';
  for (let i = 0; i < 2 && !state.pxCmds; i++) { // the hub may be slow to answer just after the login
    try {
      const names = await hub.pxCommands();
      if (!state.ptokax) return;
      state.pxCmds = new Set(names);
    } catch (e) { if (i) fail(e); }
  }
  pxApply();
  const page = $('#nav a.active'); if (page) pxGo(page.dataset.page);
}
function pxApply() {
  $$('[data-pc]').forEach((e) => e.classList.toggle('px-off', !!state.ptokax && !e.dataset.pc.split(' ').some(pxCan)));
  if (state.users.length) renderUsers();
}

// Send a command, show the hub's answer under "Last hub reply". Returns the answer, or null if the hub said no.
async function pxRun(line, label) {
  try {
    const r = await hub.command(line);
    const no = pxErr(r); const text = r.trim();
    $('#dashReply').textContent = text || label || 'Sent';
    if (no) { toast(no, 'err'); return null; }
    toast(label || text.replace(/^\*\*\* /, '').slice(0, 300) || 'Sent', 'ok');
    return r;
  } catch (e) { fail(e); return null; }
}
async function pxShow(line, title) {
  const r = await pxRun(line, title);
  if (r !== null) dialog({ title, text: r.trim().replace(/\t+/g, '   ') });
}
async function pxAsk(cmd, title, label, text = '') {
  const v = await dialog({ title, text, fields: [{ label }], ok: 'Show' });
  if (v && v[0].trim()) pxShow(`${cmd} ${v[0].trim()}`, title);
}
const pxNone = (cols, text) => `<tr><td colspan="${cols}" class="muted">${esc(text)}</td></tr>`;

// ---------- dashboard ----------
async function pxLoadStats() {
  if (!state.online) return;
  try {
    const i = await hub.pxInfo();
    if (!i) return;
    const min = Math.max(0, Math.floor((Date.now() - i.started) / 60000)); const d = Math.floor(min / 1440); const h = Math.floor(min / 60) % 24;
    $('#pxUptime').textContent = `${d ? d + 'd ' : ''}${d || h ? h + 'h ' : ''}${min % 60}m`;
    $('#pxUptimeNote').textContent = `PtokaX ${i.version}`;
  } catch { /* keep the last values */ }
}

// [key, icon, title, small, the commands it needs (any of), what it does, danger]
const PX_TILES = [
  ['message', '📢', 'Send message', 'PM from the hub to everyone or operators', 'massmsg opmassmsg', async () => {
    const who = [['massmsg', 'PM to everyone'], ['opmassmsg', 'PM to all operators']].filter(([c]) => pxCan(c));
    const v = await dialog({ title: 'Send message', fields: [{ label: 'Send as', options: who }, { label: 'Message', multiline: true }], ok: 'Send' });
    if (v && v[1].trim()) pxRun(`${v[0]} ${v[1].trim()}`);
  }],
  ['topic', 'T', 'Change topic', 'Set or clear the hub topic', 'topic', async () => {
    const v = await dialog({ title: 'Change topic', text: 'Leave empty to clear the topic.', fields: [{ label: 'New topic' }], ok: 'Set topic' });
    if (v) pxRun(`topic ${v[0].trim() || 'off'}`);
  }],
  ['users', '☺', 'Kick / ban / gag', 'Manage connected users', '', () => go('users')],
  ['bans', '⊘', 'Bans', 'See, add and remove bans', 'getbans getpermbans gettempbans getrangebans getrangepermbans getrangetempbans', () => go('pxbans')],
  ['unban', '↺', 'Unban', 'By nick or IP', 'unban', async () => {
    const v = await dialog({ title: 'Unban', fields: [{ label: 'Nick or IP address' }], ok: 'Unban' });
    if (v && v[0].trim()) pxRun(`unban ${v[0].trim()}`);
  }],
  ['accounts', '☷', 'Accounts', 'Add or remove accounts', 'addreguser reguser delreguser', () => go('pxreg')],
  ['scripts', '❐', 'Scripts', 'Start, stop and restart them', 'getscripts', () => go('pxscripts')],
  ['bot', '✦', 'AI bot', 'Switches, texts, spend and test chat', '', () => go('bot')],
  ['getinfo', 'ℹ', 'User info', 'Search users, online and offline', 'getinfo', () => pxAsk('getinfo', 'User info', 'Nick', 'Use % for "anything": % alone lists every user the hub has seen.')],
  ['getipinfo', '⌖', 'IP info', 'Who has used an IP', 'getipinfo', () => pxAsk('getipinfo', 'IP info', 'IP address', 'Use % for "anything", e.g. 10.0.%')],
  ['me', '✎', 'Speak in 3rd person', 'The !me command', 'me', async () => {
    const v = await dialog({ title: 'Speak in 3rd person', fields: [{ label: 'Message' }], ok: 'Send' });
    if (v && v[0].trim()) pxRun(`me ${v[0].trim()}`);
  }],
  ['myip', '⇄', 'My IP', 'Your address as the hub sees it', 'myip', () => pxRun('myip')],
  ['help', '?', 'Commands', "The hub's !help list", '', () => pxShow('help', 'Commands')],
  ['reloadtxt', '⟳', 'Reload text files', 'MOTD and the other hub texts', 'reloadtxt', () => pxRun('reloadtxt')],
  ['restart', '⚠', 'Restart hub', 'Disconnects everyone', 'restart', async () => {
    if (await dialog({ title: 'Restart hub?', text: 'Everyone, including you, is disconnected for a moment. The app reconnects by itself.', ok: 'Restart', danger: true })) pxRun('restart');
  }, true],
];
$('#pxTiles').innerHTML = PX_TILES.map(([k, i, t, s, pc, , d]) => `<button class="tile ${d ? 'danger' : ''}" data-px="${k}" ${pc ? `data-pc="${pc}"` : ''}><i>${i}</i><b>${esc(t)}</b><small>${esc(s)}</small></button>`).join('');
$$('[data-px]').forEach((b) => (b.onclick = () => (state.online ? PX_TILES.find((t) => t[0] === b.dataset.px)[5]() : toast('Connect to the hub first.', 'err'))));

// ---------- users ----------
const pxUserButtons = () => [['pm', 'PM'], ['info', 'Info', 'getinfo'], ['kick', 'Kick'], ['more', 'More…']]
  .filter((x) => !x[2] || pxCan(x[2])).map(([k, l]) => `<button class="ghost small" data-u="${k}">${l}</button>`).join('') + (pxBanKinds().length ? '<button class="small danger" data-u="ban">Ban</button>' : '');

async function pxAct(what, nick, addr, msg) {
  try {
    const r = (await hub.pxAct(what, nick, addr, msg)).trim();
    $('#dashReply').textContent = r || 'Sent';
    const no = pxErr(r); toast(no || r.replace(/^\*\*\* /, '') || 'Sent', no ? 'err' : 'ok');
  } catch (e) { fail(e); }
}
// [command or action, label, label of the text it takes]
const PX_USER = [
  ['drop', 'Drop (disconnect and ban for a while)', 'Reason'], ['close', 'Disconnect (can come straight back)', ''], ['redirect', 'Redirect to another hub', 'Hub address'],
  ['gag', 'Gag: no talking in main chat', ''], ['ungag', 'Ungag', ''], ['op', 'Make operator until they leave', ''], ['reguser', 'Register: they choose a password', ''],
];
async function pxUserAction(what, nick) {
  if (what === 'info') return pxShow(`getinfo ${nick}`, nick);
  if (what === 'kick') {
    if (await dialog({ title: `Kick ${nick}?`, text: "They can come back after the hub's own temporary ban time.", ok: 'Kick', danger: true })) pxAct('kick', nick);
  } else if (what === 'ban') {
    const kinds = pxBanKinds().filter(([k]) => k === 'user' || k === 'nick');
    const v = await dialog({ title: `Ban ${nick}`, fields: [{ label: 'Ban', options: kinds.flatMap(([k, l]) => (k === 'user' ? [[k, l], ['full', `${l}, nobody from that IP`]] : [[k, l]])) },
      { label: 'For how long (empty = permanent)', placeholder: '30m, 2h, 7d, 4w, 6M or 1Y' }, { label: 'Reason', value: 'Breaking hub rules' }], ok: 'Ban', danger: true });
    if (v) pxBan(v[0] === 'full' ? 'user' : v[0], nick, v[1], v[2], v[0] === 'full');
  } else if (what === 'more') {
    const list = PX_USER.filter(([c]) => c === 'close' || c === 'redirect' || pxCan(c));
    const v = await dialog({ title: nick, fields: [{ label: 'Do', options: list.map(([c, l, t]) => [c, l + (t ? ` — uses: ${t.toLowerCase()}` : '')]) }, { label: 'Reason or hub address' }], ok: 'OK' });
    if (!v) return undefined;
    const [c, text] = [v[0], v[1].trim()];
    if (c === 'redirect' && !text) return toast('Type the hub address too.', 'err');
    if (c === 'reguser') {
      const p = await dialog({ title: `Register ${nick}`, text: 'The hub asks them to choose their own password.', fields: [{ label: 'Profile', options: PX_PROFILES.map((x) => [x, x]) }], ok: 'Register' });
      if (p) pxRun(`reguser ${nick} ${p[0]}`);
      return undefined;
    }
    if (c === 'close') pxAct('close', nick);
    else if (c === 'redirect') { const [addr, ...msg] = text.split(/\s+/); pxAct('redirect', nick, addr, msg.join(' ')); } else pxRun(`${c} ${nick} ${c === 'drop' ? text : ''}`.trim());
  }
  return undefined;
}

// ---------- bans ----------
// [kind, label, label of what is banned, permanent, temporary, full permanent, full temporary]
const PX_KINDS = [
  ['user', 'This user, by nick and IP', 'Nick', 'ban', 'tempban', 'fullban', 'fulltempban'],
  ['nick', 'The nick only', 'Nick', 'nickban', 'nicktempban'],
  ['ip', 'An IP address', 'IP address', 'banip', 'tempbanip', 'fullbanip', 'fulltempbanip'],
  ['range', 'A range of IPs', 'First and last IP, with a space between', 'rangeban', 'rangetempban', 'fullrangeban', 'fullrangetempban'],
];
const pxBanKinds = () => PX_KINDS.filter((k) => k.slice(3).some(pxCan));
const PX_TIME = /^[1-9]\d*[mhdwMY]$/;
async function pxBan(kind, what, time, reason, full) {
  const k = PX_KINDS.find((x) => x[0] === kind); time = time.trim();
  if (time && !PX_TIME.test(time)) { toast('The time must be a number and a letter: 30m, 2h, 7d, 4w, 6M or 1Y.', 'err'); return null; }
  const cmd = k[3 + (time ? 1 : 0) + (full ? 2 : 0)];
  return pxRun(`${cmd} ${what} ${time} ${reason.trim()}`.replace(/\s+/g, ' ').trim());
}
function pxGo(page) {
  const load = { pxreg: pxLoadReg, pxbans: pxLoadBans, pxscripts: pxLoadScripts }[page];
  if (load && state.pxCmds && !state.pxLoaded[page]) { state.pxLoaded[page] = true; load(); }
}
const PX_LISTS = {
  bans: ['Nicks and IPs', 'getbans', 'gettempbans', 'getpermbans', 'clrtempbans', 'clrpermbans'],
  range: ['IP ranges', 'getrangebans', 'getrangetempbans', 'getrangepermbans', 'clrrangetempbans', 'clrrangepermbans'],
};
let pxTab = 'bans'; let pxBanList = [];

// "[ 1 ] Banned IP: 1.2.3.4 (Full) Banned Nick: x By: y Reason: z Expire: …" / "[ 1 ] Range: a-b (Full) By: …"
function pxParseBans(text) {
  return text.split(/\r?\n/).filter((l) => /^\s*\[ ?\d+ ?\] /.test(l)).map((l) => {
    const m = l.match(/^\s*\[ ?\d+ ?\] (.*?)(?: By: (\S+))?(?: Reason: (.*?))?(?: Expire: ([^:]+:\d\d:\d\d.*))?\s*$/);
    const part = (re) => ((m[1].match(re) || [])[1] || '');
    const range = m[1].match(/^Range: (\S+?)-(\S+)/);
    return { ip: part(/Banned IP: (\S+)/), nick: part(/Banned Nick: (\S+)/), range: range ? [range[1], range[2]] : null, full: /\(Full\)/.test(m[1]), by: m[2] || '', reason: m[3] || '', until: m[4] || '' };
  }).filter((b) => b.ip || b.nick || b.range);
}
function pxBanForm() {
  const kinds = pxBanKinds(); const sel = $('#pxBanKind'); const was = sel.value;
  sel.innerHTML = kinds.map(([k, l]) => `<option value="${k}" ${k === was ? 'selected' : ''}>${esc(l)}</option>`).join('');
  $('#pxBanNew').classList.toggle('hidden', !kinds.length);
  const k = kinds.find((x) => x[0] === sel.value);
  if (k) { $('#pxBanWhatLabel').textContent = k[2]; $('#pxBanFullL').classList.toggle('hidden', !k.slice(5).some(pxCan)); }
}
$('#pxBanKind').onchange = pxBanForm;
async function pxLoadBans() {
  pxBanForm();
  const tabs = Object.keys(PX_LISTS).filter((k) => PX_LISTS[k].slice(1, 4).some(pxCan));
  if (!tabs.includes(pxTab)) pxTab = tabs[0] || 'bans';
  $('#pxBanTabs').innerHTML = tabs.map((k) => `<button class="ghost ${k === pxTab ? 'on' : ''}" data-tab="${k}">${PX_LISTS[k][0]}</button>`).join('');
  const tab = pxTab; const [, all, temp, perm, clrT, clrP] = PX_LISTS[tab];
  $('#pxClrTemp').classList.toggle('hidden', !pxCan(clrT)); $('#pxClrPerm').classList.toggle('hidden', !pxCan(clrP));
  $('#pxBanTable tbody').innerHTML = pxNone(5, 'Loading bans from the hub…');
  try {
    let list = [];
    for (const c of pxCan(all) ? [all] : [temp, perm].filter(pxCan)) {
      const r = await hub.command(c); const no = pxErr(r); if (no) throw new Error(no);
      list = list.concat(pxParseBans(r));
    }
    if (tab !== pxTab) return;
    pxBanList = list; pxRenderBans();
  } catch (e) { if (tab === pxTab) $('#pxBanTable tbody').innerHTML = ''; state.pxLoaded.pxbans = false; fail(e); }
}
const pxBanName = (b) => (b.range ? b.range.join(' – ') : [b.nick, b.ip].filter(Boolean).join(' / '));
const pxUnban = (b) => (b.range ? pxFirst(b.until ? 'rangetempunban' : 'rangepermunban', 'rangeunban') : pxFirst(b.until ? 'tempunban' : 'permunban', 'unban'));
function pxRenderBans() {
  const f = $('#pxBanFilter').value.toLowerCase();
  const rows = pxBanList.map((b, i) => [b, i]).filter(([b]) => !f || [pxBanName(b), b.by, b.reason].join(' ').toLowerCase().includes(f));
  $('#pxBanMsg').textContent = `${rows.length}`;
  $('#pxBanTable tbody').innerHTML = rows.map(([b, i]) => `<tr><td><b>${esc(pxBanName(b))}</b>${b.full ? ' <span class="badge">full</span>' : ''}</td><td>${esc(b.until || 'Permanent')}</td><td>${esc(b.by)}</td><td class="muted">${esc(b.reason)}</td><td class="actions-cell">${pxUnban(b) ? `<button class="ghost small" data-unban="${i}">Unban</button>` : ''}</td></tr>`).join('') || pxNone(5, pxBanList.length ? 'No match.' : 'No bans.');
}
$('#pxBanFilter').oninput = pxRenderBans;
$('#pxBanRefresh').onclick = () => pxLoadBans();
$('#pxBanTabs').onclick = (e) => { const k = e.target.dataset.tab; if (k) { pxTab = k; pxLoadBans(); } };
$('#pxBanTable').onclick = async (e) => {
  const i = e.target.dataset.unban; if (i === undefined) return;
  const b = pxBanList[Number(i)];
  if ((await pxRun(`${pxUnban(b)} ${b.range ? b.range.join(' ') : b.nick || b.ip}`)) !== null) pxLoadBans();
};
$('#pxBanAdd').onclick = async () => {
  const kind = $('#pxBanKind').value; const what = $('#pxBanWhat').value.trim().replace(/\s*-\s*(?=\d+\.)/, ' ');
  if (!state.online) return toast('Connect to the hub first.', 'err');
  if (what.split(/\s+/).filter(Boolean).length !== (kind === 'range' ? 2 : 1)) return toast(kind === 'range' ? 'Enter the first and the last IP.' : 'Enter what to ban, without spaces.', 'err');
  if ((await pxBan(kind, what, $('#pxBanTime').value, $('#pxBanReason').value, $('#pxBanFull').checked && kind !== 'nick')) === null) return undefined;
  ['#pxBanWhat', '#pxBanTime', '#pxBanReason', '#pxBanFilter'].forEach((s) => { $(s).value = ''; }); $('#pxBanFull').checked = false;
  pxTab = kind === 'range' ? 'range' : 'bans';
  return pxLoadBans();
};
$('#pxBanCheck').onclick = async () => {
  const kinds = [['checknickban', 'Nick'], ['checkipban', 'IP address'], ['checkrangeban', 'Range: first and last IP']].filter(([c]) => pxCan(c));
  if (!kinds.length) return toast('Your account on this hub may not check bans.', 'err');
  const v = await dialog({ title: 'Check a ban', fields: [{ label: 'Look for', options: kinds }, { label: 'Nick or IP' }], ok: 'Check' });
  if (v && v[1].trim()) pxShow(`${v[0]} ${v[1].trim()}`, 'Check a ban');
  return undefined;
};
const pxClear = async (i, kind) => {
  const l = PX_LISTS[pxTab];
  if (await dialog({ title: `Clear all ${kind} bans: ${l[0]}?`, text: 'Every one of them is removed. This cannot be undone.', ok: 'Clear all', danger: true }) && (await pxRun(l[i])) !== null) pxLoadBans();
};
$('#pxClrTemp').onclick = () => pxClear(4, 'temporary');
$('#pxClrPerm').onclick = () => pxClear(5, 'permanent');

// ---------- accounts ----------
$('#pxRegProfile').innerHTML = $('#pxAskProfile').innerHTML = PX_PROFILES.map((p) => `<option>${p}</option>`).join('');
let pxRegs = [];
async function pxLoadReg() {
  const tb = $('#pxRegTable tbody');
  tb.innerHTML = pxNone(4, 'Loading accounts from the hub…'); $('#pxRegMsg').textContent = '';
  try {
    const list = await hub.pxAccounts();
    if (!list) { pxRegs = []; state.pxLoaded.pxreg = false; tb.innerHTML = pxNone(4, 'The hub cannot list its accounts yet: start the script hubadmin.lua on the Scripts page, then press Refresh.'); return; }
    pxRegs = list; pxRenderReg();
  } catch (e) { tb.innerHTML = ''; state.pxLoaded.pxreg = false; fail(e); }
}
function pxRenderReg() {
  const f = $('#pxRegFilter').value.toLowerCase();
  const rank = (p) => PX_PROFILES.indexOf(p);
  const rows = pxRegs.filter((u) => !f || `${u.nick} ${u.profile}`.toLowerCase().includes(f)).sort((a, b) => rank(b.profile) - rank(a.profile) || a.nick.localeCompare(b.nick));
  const on = new Set(state.users.map((u) => u.nick.toLowerCase()));
  $('#pxRegMsg').textContent = `${rows.length}`;
  $('#pxRegTable tbody').innerHTML = rows.map((u) => `<tr data-nick="${esc(u.nick)}" data-profile="${esc(u.profile)}"><td><b>${esc(u.nick)}</b></td><td>${pxCanEdit() ? pxProfileSelect(u.profile) : esc(u.profile)}</td><td>${on.has(u.nick.toLowerCase()) ? '<span class="on-badge">● online</span>' : '<span class="muted">—</span>'}</td><td class="actions-cell">${pxCanEdit() ? '<button class="ghost small" data-r="pass">Password</button><button class="ghost small" data-r="rename">Rename</button>' : ''}${pxCan('delreguser') ? '<button class="small danger" data-del>Remove</button>' : ''}</td></tr>`).join('') || pxNone(4, pxRegs.length ? 'No match.' : 'No accounts.');
}
$('#pxRegFilter').oninput = () => { if (pxRegs.length) pxRenderReg(); };
$('#pxRegRefresh').onclick = () => { if (state.online) pxLoadReg(); else toast('Connect to the hub first.', 'err'); };
const pxCanEdit = () => pxCan('addreguser') && pxCan('delreguser');
const pxProfileSelect = (now) => `<select data-r="profile">${[...new Set([...PX_PROFILES, now])].map((p) => `<option ${p === now ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>`;
async function pxEdit(what, nick, value) {
  try { const t = await hub.pxEditAccount(what, nick, value); $('#dashReply').textContent = t; toast(t, 'ok'); return true; } catch (e) { fail(e); return false; }
}
$('#pxRegTable').addEventListener('change', async (e) => {
  if (e.target.dataset.r !== 'profile') return;
  const { nick, profile } = e.target.closest('tr').dataset; const to = e.target.value;
  const text = `${profile} → ${to}` + (nick === state.me ? '\n\nThis is your own account.' : '');
  if (await dialog({ title: `Change profile of ${nick}?`, text, ok: 'Change profile', danger: nick === state.me }) && await pxEdit('profile', nick, to)) pxLoadReg();
  else e.target.value = profile;
});
$('#pxRegTable').onclick = async (e) => {
  const row = e.target.closest('tr'); if (!row) return;
  const { nick } = row.dataset; const mine = nick === state.me;
  if ('del' in e.target.dataset) pxRemove(nick);
  else if (e.target.dataset.r === 'pass') {
    const v = await dialog({ title: `New password for ${nick}`, text: mine ? 'This is your own account: type the new password on the Connection page too.' : '', fields: [{ label: 'Password', value: mine ? '' : genPass() }], ok: 'Set password' });
    if (!v) return;
    if (!v[0] || /[\s|$]/.test(v[0])) { toast(PX_PASS_ERR, 'err'); return; }
    if (await pxEdit('pass', nick, v[0]) && !mine) dialog({ title: 'Password changed', text: `${nick}: ${v[0]}\n\nGive this to the user.` });
  } else if (e.target.dataset.r === 'rename') {
    const v = await dialog({ title: `Rename ${nick}`, text: 'The password and profile stay the same.' + (mine ? ' This is your own account: type the new nick on the Connection page too.' : ''), fields: [{ label: 'New nick', value: nick }], ok: 'Rename' });
    if (!v || v[0].trim() === nick) return;
    if (pxBadWord(v[0].trim())) { toast(PX_NICK_ERR, 'err'); return; }
    if (await pxEdit('rename', nick, v[0].trim())) pxLoadReg();
  }
};
async function pxRemove(nick) {
  if (!(await dialog({ title: `Remove account ${nick}?`, text: 'The account and its password are removed from the hub. This cannot be undone.', ok: 'Remove', danger: true })) || (await pxRun(`delreguser ${nick}`)) === null) return false;
  pxLoadReg();
  return true;
}
$('#pxRegGen').onclick = () => { $('#pxRegPass').value = genPass(); };
$('#pxRegAdd').onclick = async () => {
  const nick = $('#pxRegNick').value.trim(); const pass = $('#pxRegPass').value; const profile = $('#pxRegProfile').value.trim();
  if (!state.online) return toast('Connect to the hub first.', 'err');
  if (pxBadWord(nick)) return toast(PX_NICK_ERR, 'err');
  if (!pass || /[\s|$]/.test(pass)) return toast(PX_PASS_ERR, 'err');
  if (!profile) return toast('Type the profile.', 'err');
  if ((await pxRun(`addreguser ${nick} ${pass} ${profile}`)) === null) return undefined;
  $('#pxRegNick').value = ''; $('#pxRegPass').value = '';
  pxLoadReg();
  return dialog({ title: `${nick} has an account`, text: `Profile: ${profile}\nPassword: ${pass}\n\nGive these to the user.` });
};
$('#pxAskAdd').onclick = async () => {
  const nick = $('#pxAskNick').value.trim(); const profile = $('#pxAskProfile').value.trim();
  if (!state.online) return toast('Connect to the hub first.', 'err');
  if (pxBadWord(nick)) return toast(PX_NICK_ERR, 'err');
  if (!profile) return toast('Type the profile.', 'err');
  if ((await pxRun(`reguser ${nick} ${profile}`)) !== null) $('#pxAskNick').value = '';
  return undefined;
};
$('#pxDel').onclick = async () => {
  const nick = $('#pxDelNick').value.trim();
  if (!state.online) return toast('Connect to the hub first.', 'err');
  if (pxBadWord(nick)) return toast(PX_NICK_ERR, 'err');
  if (await pxRemove(nick)) $('#pxDelNick').value = '';
  return undefined;
};
$('#pxMyPassSet').onclick = async () => {
  const pass = $('#pxMyPass').value;
  if (!state.online) return toast('Connect to the hub first.', 'err');
  if (!pass || /[\s|$]/.test(pass)) return toast(PX_PASS_ERR, 'err');
  if (!(await dialog({ title: 'Change your own password?', text: 'Afterwards, type the new password on the Connection page too.', ok: 'Change' }))) return undefined;
  if ((await pxRun(`passwd ${pass}`, 'Your password was changed')) !== null) $('#pxMyPass').value = '';
  return undefined;
};

// ---------- scripts ----------
async function pxLoadScripts() {
  const tb = $('#pxScripts tbody');
  tb.innerHTML = pxNone(4, 'Loading from the hub…');
  try {
    const r = await hub.command('getscripts'); const no = pxErr(r); if (no) throw new Error(no);
    const rows = [...r.matchAll(/^\s*\[ ?(\d+) ?\] (.+?)(?: \(([^)]*)\))?\s*$/gm)];
    tb.innerHTML = rows.map(([, on, name, mem]) => [on !== '0', name, mem]).map(([on, name, mem]) => `<tr data-name="${esc(name)}"><td><b>${esc(name)}</b></td><td>${on ? '<span class="on-badge">● running</span>' : '<span class="muted">stopped</span>'}</td><td class="muted">${esc(mem || '')}</td><td class="actions-cell">${!on && pxCan('startscript') ? '<button class="ghost small" data-s="startscript">Start</button>' : ''}${on && pxCan('restartscript') ? '<button class="ghost small" data-s="restartscript">Restart</button>' : ''}${on && pxCan('stopscript') ? '<button class="small danger" data-s="stopscript">Stop</button>' : ''}<button class="ghost small" data-o="up" title="Run earlier">↑</button><button class="ghost small" data-o="down" title="Run later">↓</button></td></tr>`).join('') || pxNone(4, 'No scripts on the hub.');
  } catch (e) { tb.innerHTML = ''; state.pxLoaded.pxscripts = false; fail(e); }
}
const pxScriptDo = async (line) => { if ((await pxRun(line)) !== null) pxLoadScripts(); };
$('#pxScriptsRefresh').onclick = () => pxLoadScripts();
$('#pxScriptsRestart').onclick = () => pxScriptDo('restartscripts');
$('#pxScriptStart').onclick = () => { const n = $('#pxScript').value.trim(); if (n) pxScriptDo(`startscript ${n}`); else toast('Type the script file name.', 'err'); };
$('#pxScripts').onclick = async (e) => {
  const c = e.target.dataset.s; const name = e.target.closest('tr') && e.target.closest('tr').dataset.name;
  if (c) return pxScriptDo(`${c} ${name}`);
  const o = e.target.dataset.o; // script order, through hubadmin.lua
  if (o) try { await hub.pxAdmin(`!hascript${o} ${name}`); toast(`${name} moved ${o}`, 'ok'); pxLoadScripts(); } catch (err) { fail(err); }
};
