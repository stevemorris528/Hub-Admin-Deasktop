/* global hub, $, $$, esc, state, toast, fail, dialog, go, genPass, renderUsers */
// Pages and buttons for YnHub hubs. Elements marked yn-only show on YnHub. Anything marked data-yc="command …" only shows
// when the hub's own §help lists one of those commands for you.

const YN_NO = new RegExp('^(?:' + [
  'Unknown command!', "You don't have (?:access|permission)", "You're not allowed", 'Wrong number of parameters', 'You need to', 'Account (?:already exists|not found)',
  'Profile does not exist', 'YnHub failed', "The profile .* wasn't found", '.* already uses ', "The date you've supplied", 'This nick is already', "The nick .* isn't registered",
  'Incorrect parameter', 'The hub (?:is already|failed)', 'The topic has been set by someone', 'There is no topic', 'Your topic is too long', 'An unknown error', 'The pace (?:may|is already)',
  'The userlimit has', 'The (?:share|hubs|slots|slotratio) parameter', "(?:The )?[Mm]ainchat (?:is already|isn't)", '.* hardly needs', '.* is already (?:allowed|blocked|muted|kennylized|lunarized)',
  ".* isn't (?:allowed|blocked|muted|kennylized|lunarized)", '.* is an operator', "The parameter you've", "You're forced", 'Your share is already', "Your share isn't", 'Your already hidden', "You're currently not hidden",
  'The text command .* is already', "The user you're trying", 'This user is (?:too powerful|protected)', 'This ban was issued', 'This (?:mute|\\w+ization) is set', 'The block is set',
  "The IP/IP range you've", 'The <(?:time|limit)> parameter', ".* wasn'?t? found", 'No ISP matching', '.* already exists', "You decide you'd better", 'Chatroom (?:not found|already)',
  'There were no temporary', "The type you've",
].join('|') + ')');
const ynErr = (r) => { const l = r.trim().split(/\r?\n/)[0] || ''; return YN_NO.test(l) ? l.replace(/ ?[Tt]ype \S*help for help[!.]?/, '') : null; };
const ynHide = (r) => r.replace(/(with password )\S+( @)/, '$1••••••$2').replace(/(with a new password: |[Pp]assword of \S+ (?:has been updated to|is):? ).+/, '$1••••••').replace(/^(\xa6 +Pass: ).*$/gm, '$1••••••');
const ynCan = (cmd) => !state.ynCmds || state.ynCmds.has(cmd);

async function ynSet(on) {
  state.ynhub = on;
  document.body.classList.toggle('ynhub', on);
  state.ynCmds = null; state.ynProfiles = null; state.ynInfo = null; state.ynLoaded = {};
  $('#ynTextEd').classList.add('hidden');
  ynApply();
  if (!on) return;
  ['#ynUsers', '#ynCpu', '#ynRam', '#ynUptime'].forEach((s) => { $(s).textContent = '–'; });
  ['#ynUsersNote', '#ynRamNote', '#ynUptimeNote'].forEach((s) => { $(s).textContent = ''; });
  try {
    const r = await hub.command('help');
    const names = [...r.matchAll(/^\s*\xa7(\w+)/gm)].map((m) => m[1]);
    if (!names.length || !state.ynhub) return;
    state.ynCmds = new Set(names);
    ynApply();
  } catch { /* everything stays shown; the hub refuses what you may not do */ }
}
function ynApply() {
  $$('[data-yc]').forEach((e) => e.classList.toggle('yn-off', !!state.ynhub && !e.dataset.yc.split(' ').some(ynCan)));
  if (state.users.length) renderUsers();
}

// Send a command, show the hub's answer under "Last hub reply". Returns the answer, or null if the hub said no.
async function ynRun(line, label) {
  try {
    const r = await hub.command(line);
    const no = ynErr(r);
    const text = ynHide(r).replace(/^\s*\r?\n/, '');
    $('#dashReply').textContent = text || label || 'Sent';
    if (no) { toast(no, 'err'); return null; }
    toast(label || text.slice(0, 300) || 'Sent', 'ok');
    return r;
  } catch (e) { fail(e); return null; }
}
async function ynShow(line, title) {
  const r = await ynRun(line, title);
  if (r !== null) dialog({ title, text: ynPlain(r) });
}
const ynPlain = (r) => r.replace(/\r/g, '').split('\n').filter((l) => !/^-{20,}$/.test(l)).map((l) => l.replace(/^\xa6 ?/, '').replace(/\t+/g, '   ')).join('\n').trim();

// YnHub's lists: lines of dashes, a heading ("Showing n hits …"), then one row per line.
function ynParse(text) {
  const parts = text.replace(/\r/g, '').split(/^-{20,}$/m).map((p) => p.split('\n').map((l) => l.replace(/^\xa6 {0,2}/, '').trimEnd()).filter((l) => l.trim()));
  const head = parts.length > 3 ? parts[1].join('\n') : '';
  const h = head.match(/Showing (\d+) hits from offset (\d+), total hits: (\d+)/);
  const one = head.match(/^(?:Account|Nick|Ban): (.+)$/m);
  return { total: h ? Number(h[3]) : null, shown: h ? Number(h[1]) : null, one: one ? one[1] : null, rows: (parts.length > 3 ? parts[2] : parts[1]) || [] };
}
// Read a whole list, page by page. Very long lists stop after a few pages ("… of total": search to narrow it down).
async function ynList(cmd, search = '') {
  const all = { rows: [], total: 0, one: null };
  for (let page = 0, off = 0; page < 5; page++) {
    const r = await hub.command(`${cmd} ${search} ${off || ''}`.replace(/\s+/g, ' ').trim());
    const no = ynErr(r); if (no) throw new Error(no);
    const p = ynParse(r);
    all.total = p.total ?? p.rows.length; all.one = p.one;
    all.rows.push(...p.rows);
    off += p.shown || 0;
    if (p.one || !p.shown || off >= all.total) break;
  }
  return all;
}
// The hub's searches each take different patterns, so a plain word is looked for here; a pattern (* or ?) goes to the hub as typed.
const ynFind = (v) => { v = v.trim().split(/\s+/)[0]; const own = !!v && !/[*?]/.test(v); return { pattern: own ? '*' : v || '*', own, has: (t) => !own || t.toLowerCase().includes(v.toLowerCase()) }; };
const ynField = (rows, name) => { const l = rows.find((x) => x.startsWith(name + ':')); return l ? l.slice(name.length + 1).trim() : ''; };
const ynCount = (id, n, total) => { $(id).textContent = total > n ? `${n} of ${total} shown: type part of a name to search.` : `${total}`; };
const ynNone = (cols, text) => `<tr><td colspan="${cols}" class="muted">${esc(text)}</td></tr>`;

// ---------- dashboard ----------
let ynBusy = false;
async function ynInfo() {
  const r = await hub.command('hubinfo');
  if (ynErr(r)) return null;
  const kv = {};
  for (const l of r.split(/\r?\n/)) { const m = l.match(/^\s*(.+?)(?: is)?: (.*)$/); if (m) kv[m[1].trim()] = m[2].trim(); }
  const t = r.match(/Current topic \(set by (.*?)\): (.*)/);
  const u = (kv['Users (current/peak/record)'] || '').split(' / ');
  const s = (r.match(/Sharelimit: (.*?) \(max: (.*)\)/) || []).slice(1);
  const sl = (kv['Slots (min/max)'] || '').split(' / ');
  state.ynInfo = { raw: r, kv, topic: t ? t[2].trim() : '', users: u[0], peak: u[1], record: u[2], limits: {
    userlimit: kv.Userlimit, setminshare: s[0], setmaxshare: s[1], setmaxhubs: kv.Hubs, setminslots: sl[0], setmaxslots: sl[1], setslotratio: kv.Slotratio, workpace: kv.Workpace } };
  return state.ynInfo;
}
async function ynLoadStats() {
  if (!state.online || ynBusy) return; // asked even when the help list doesn't show §hubinfo: the hub says if it's refused
  ynBusy = true;
  try {
    const i = await ynInfo();
    if (i) {
      if (i.kv['Hub name']) $('#dashHubName').textContent = i.kv['Hub name'];
      $('#dashTopic').textContent = i.topic || 'No topic';
      if (i.users) { $('#ynUsers').textContent = `${i.users} / ${i.kv.Userlimit || '–'}`; $('#ynUsersNote').textContent = `peak ${i.peak}, record ${i.record}`; } else $('#ynUsersNote').textContent = `Hub info answer not understood: ${Object.keys(i.kv).slice(0, 4).join(', ') || 'empty'}`;
      $('#ynCpu').textContent = (i.kv['CPU usage'] || '–').split(' ')[0];
      const m = (i.kv['Memory usage'] || '').match(/^(.+?) \((.+)\)$/);
      if (m) { $('#ynRam').textContent = m[1]; $('#ynRamNote').textContent = `peak ${m[2]}`; }
      $('#ynUptime').textContent = i.kv.Uptime || '–'; $('#ynUptimeNote').textContent = i.kv.Version ? `YnHub ${i.kv.Version}` : '';
    }
    else $('#ynUsersNote').textContent = 'The hub refused §hubinfo';
  } catch (e) { if ($('#ynUsers').textContent === '–') $('#ynUsersNote').textContent = `§hubinfo: ${e.message}`; } // keep the last values; say why there are none
  ynBusy = false;
}

async function ynOnOff(cmd, title, text, on, off) {
  const v = await dialog({ title, text, fields: [{ label: 'Set to', options: [['on', on], ['off', off]] }], ok: 'Set' });
  if (v) ynRun(`${cmd} ${v[0]}`);
}
async function ynAsk(cmd, title, label, text = '') {
  const v = await dialog({ title, text, fields: [{ label }], ok: 'Show' });
  if (v) ynShow(`${cmd} ${v[0].trim()}`.trim(), title);
}
// [key, icon, title, small, the commands it needs (any of), what it does, danger]
const YN_TILES = [
  ['message', '📢', 'Send message', 'From the hub: PM or main chat', 'pm opm pmprofile mc', async () => {
    const who = [['pm', 'PM to everyone'], ['opm', 'PM to all operators'], ['mc', 'Main chat, as the hub bot']].filter(([c]) => ynCan(c));
    if (ynCan('pmprofile')) (await ynProfiles()).forEach((p) => who.push([`pmprofile ${p.name}`, `PM to everyone with profile ${p.name}`]));
    const v = await dialog({ title: 'Send message', fields: [{ label: 'Send as', options: who }, { label: 'Message', multiline: true }], ok: 'Send' });
    if (v && v[1].trim()) ynRun(`${v[0]} ${v[1].trim()}`, 'Message sent');
  }],
  ['topic', 'T', 'Change topic', 'Set or delete the hub topic', 'topic', async () => {
    const v = await dialog({ title: 'Change topic', text: 'Leave empty to delete the topic.', fields: [{ label: 'New topic', value: state.ynInfo ? state.ynInfo.topic : '' }], ok: 'Set topic' });
    if (v && (await ynRun(`topic ${v[0].trim()}`.trim())) !== null) { $('#dashTopic').textContent = v[0].trim() || 'No topic'; if (state.ynInfo) state.ynInfo.topic = v[0].trim(); }
  }],
  ['mainchat', '☰', 'Main chat', 'Open or lock it', 'mainchat', () => ynOnOff('mainchat', 'Main chat', 'Locked: only operators and users you allow can talk.', 'Open to everyone', 'Locked')],
  ['users', '☺', 'Kick / ban / mute', 'Manage connected users', '', () => go('users')],
  ['bans', '⊘', 'Bans', 'See, add and remove bans', 'shownickbans showipbans showtemp', () => go('ynbans')],
  ['unban', '↺', 'Unban', 'By nick, IP or DNS', 'unban', async () => {
    const v = await dialog({ title: 'Unban', fields: [{ label: 'Nick, IP or DNS' }], ok: 'Unban' });
    if (v && v[0].trim()) ynRun(`unban ${v[0].trim()}`);
  }],
  ['accounts', '☷', 'Accounts', 'Add, change or delete accounts', 'showreg addreg', () => go('ynreg')],
  ['texts', '✎', 'Text commands', 'Motd and the other hub texts', 'listtextcommand', () => go('yntext')],
  ['settings', '⚙', 'Hub settings', 'Limits, redirects, ISPs', '', () => go('ynset')],
  ['bot', '✦', 'AI bot', 'Switches, texts, spend and test chat', '', () => go('bot')],
  ['userinfo', 'ℹ', 'User info', 'Search users, online and offline', 'userinfo', () => ynAsk('userinfo', 'User info', 'Nick, or part with * (empty = all)')],
  ['ipinfo', '⌖', 'IP info', 'Who has used an IP', 'ipinfo', () => ynAsk('ipinfo', 'IP info', 'IP address')],
  ['nickinfo', '⌖', 'Nicks on an IP', 'Nicks from an IP or range', 'nickinfo', () => ynAsk('nickinfo', 'Nicks on an IP', 'IP address or range')],
  ['traffic', '⇅', 'Traffic statistics', 'Top users by type', 'trafficstats', async () => {
    const v = await dialog({ title: 'Traffic statistics', fields: [{ label: 'Type', options: [['', 'All'], ['Search', 'Searches'], ['SR', 'Search replies'], ['Connect', 'Connections'], ['NickList', 'Nick lists'], ['MyINFO', 'MyINFO'], ['MC', 'Main chat'], ['PM', 'Private messages'], ['Data', 'Data'], ['BW', 'Bandwidth']] }], ok: 'Show' });
    if (v) ynShow(`trafficstats ${v[0]}`.trim(), 'Traffic statistics');
  }],
  ['history', '❐', 'Chat history', 'The last main chat lines', '', async () => {
    const v = await dialog({ title: 'Chat history', fields: [{ label: 'How many lines', value: '25' }], ok: 'Show' });
    if (v) ynShow(`+history ${/^\d+$/.test(v[0].trim()) ? v[0].trim() : 25}`, 'Chat history');
  }],
  ['hubinfo', 'ℹ', 'Hub info', 'Status and statistics', 'hubinfo', () => ynShow('hubinfo', 'Hub info')],
  ['coreinfo', '≡', 'Core info', 'Inside the hub', 'coreinfo', () => ynShow('coreinfo', 'Core info')],
  ['hideme', '◌', 'Hide me', 'Leave the nick list but stay on', 'hideme', () => ynOnOff('hideme', 'Hide me', 'Others no longer see you in the nick list.', 'Hidden', 'Visible')],
  ['hideshare', '◍', 'Hide my share', 'Show zero bytes', 'hideshare', () => ynOnOff('hideshare', 'Hide my share', '', 'Hidden', 'Visible')],
  ['help', '?', 'Commands', "The hub's §help list", '', () => ynShow('help', 'Commands')],
  ['save', '💾', 'Save settings', 'Write all hub settings to disk', 'savesettings', () => ynRun('savesettings')],
  ['lock', '🔒', 'Lock hub', 'The hub looks offline to new users', 'lock', () => ynOnOff('lock', 'Lock hub', 'A locked hub looks offline: nobody new can connect. That includes you if you get disconnected.', 'Locked', 'Unlocked'), true],
  ['redirectall', '⚠', 'Redirect everyone', 'Send all users to another hub', 'redirectall', async () => {
    const v = await dialog({ title: 'Redirect everyone?', text: 'Sends every user on the hub to another address.', fields: [{ label: 'Hub address' }, { label: 'Reason (optional)' }], ok: 'Redirect everyone', danger: true });
    if (v && v[0].trim()) ynRun(`redirectall ${v[0].trim()} ${v[1].trim()}`.trim());
  }, true],
];
$('#ynTiles').innerHTML = YN_TILES.map(([k, i, t, s, yc, , d]) => `<button class="tile ${d ? 'danger' : ''}" data-yn="${k}" ${yc ? `data-yc="${yc}"` : ''}><i>${i}</i><b>${esc(t)}</b><small>${esc(s)}</small></button>`).join('');
$$('[data-yn]').forEach((b) => (b.onclick = () => (state.online ? YN_TILES.find((t) => t[0] === b.dataset.yn)[5]() : toast('Connect to the hub first.', 'err'))));

// ---------- users ----------
const ynUserButtons = () => [['pm', 'PM'], ['info', 'Info', 'userinfo'], ['reg', 'Register', 'addreg'], ['kick', 'Kick', 'kick'], ['more', 'More…']]
  .filter((x) => !x[2] || ynCan(x[2])).map(([k, l]) => `<button class="ghost small" data-u="${k}">${l}</button>`).join('') + (['ban', 'tban', 'bannick'].some(ynCan) ? '<button class="small danger" data-u="ban">Ban</button>' : '');

// [command, label, label of the text it takes, must have text]
const YN_USER_CMDS = [
  ['warn', 'Warn', 'Reason', false], ['inform', 'PM from the hub bot', 'Message', true], ['drop', 'Drop (can come straight back)', '', false],
  ['mute', 'Mute', '', false], ['unmute', 'Unmute', '', false], ['block', 'Block searching and downloading', '', false], ['unblock', 'Unblock', '', false],
  ['kennylize', 'Kennylize', '', false], ['unkennylize', 'Unkennylize', '', false], ['lunarize', 'Lunarize', '', false], ['unlunarize', 'Unlunarize', '', false],
  ['allowmc', 'Allow to talk while main chat is locked', '', false], ['disallowmc', 'Stop allowing that', '', false],
  ['redirect', 'Redirect', 'Hub address', true], ['say', 'Say in main chat as this user', 'Message', true], ['trafficinfo', 'Traffic info', '', false],
];
async function ynUserAction(what, nick) {
  if (what === 'info') return ynShow(`userinfo ${nick}`, nick);
  if (what === 'reg') { go('ynreg'); $('#ynRegNick').value = nick; $('#ynRegPass').value = genPass(); return $('#ynRegPass').focus(); }
  if (what === 'kick') {
    const v = await dialog({ title: `Kick ${nick}`, fields: [{ label: 'Reason', value: 'Breaking hub rules' }], ok: 'Kick', danger: true });
    if (v) ynRun(`kick ${nick} ${v[0].trim()}`.trim());
  } else if (what === 'ban') {
    const kinds = [['ban', 'This user, by IP', 'tban'], ['bannick', 'The nick only', 'tbannick']].filter((k) => ynCan(k[0]) || ynCan(k[2]));
    const v = await dialog({ title: `Ban ${nick}`, fields: [{ label: 'Ban', options: kinds }, { label: 'For how many hours (empty = permanent)', placeholder: 'permanent' }, { label: 'Reason', value: 'Breaking hub rules' }], ok: 'Ban', danger: true });
    if (v) ynBan(v[0], nick, v[1], v[2]);
  } else if (what === 'more') {
    const list = YN_USER_CMDS.filter(([c]) => ynCan(c));
    const v = await dialog({ title: nick, fields: [{ label: 'Do', options: list.map(([c, l, t]) => [c, l + (t ? ` — uses: ${t.toLowerCase()}` : '')]) }, { label: 'Message, reason or address' }], ok: 'OK' });
    if (!v) return undefined;
    const [c, , label, must] = list.find((x) => x[0] === v[0]);
    if (must && !v[1].trim()) return toast(`Type the ${label.toLowerCase()} too.`, 'err');
    const line = `${c} ${nick} ${label ? v[1].trim() : ''}`.trim();
    if (c === 'trafficinfo') ynShow(line, nick); else ynRun(line);
  }
  return undefined;
}
// kind: ban, bannick, banip, bandns or banclient. With hours: the hub's t… command (client bans are always permanent).
async function ynBan(kind, what, hours, reason) {
  hours = hours.trim();
  if (hours && !/^[1-9]\d*$/.test(hours)) { toast('Hours must be a whole number, or empty for permanent.', 'err'); return null; }
  return ynRun(hours && kind !== 'banclient' ? `t${kind} ${what} ${hours} ${reason.trim()}`.trim() : `${kind} ${what} ${reason.trim()}`.trim());
}

// ---------- pages ----------
function ynGo(page) {
  const load = { ynreg: ynLoadReg, ynbans: ynLoadBans, yntext: ynLoadTexts, ynset: ynLoadSet }[page];
  if (load && !state.ynLoaded[page]) { state.ynLoaded[page] = true; load().catch((e) => { state.ynLoaded[page] = false; fail(e); }); }
}

async function ynProfiles() {
  if (!state.ynProfiles && ynCan('showprofiles')) {
    try {
      state.ynProfiles = ynParse(await hub.command('showprofiles')).rows.map((l) => l.match(/^\((\d+)\)(.+?) -\s*(.*)$/)).filter(Boolean).map((m) => ({ level: Number(m[1]), name: m[2].trim() }));
    } catch { state.ynProfiles = null; }
  }
  return state.ynProfiles || [];
}
const ynProfileOptions = (sel) => {
  const list = state.ynProfiles || [];
  return (sel && !list.some((p) => p.name === sel) ? `<option selected>${esc(sel)}</option>` : '') + list.map((p) => `<option value="${esc(p.name)}" ${p.name === sel ? 'selected' : ''}>${esc(p.name)} (level ${p.level})</option>`).join('');
};
const ynBadPass = (p) => !p || /[\s|$]/.test(p);
const ynBadNick = (n) => !n || /[\s|$<>]/.test(n);
const YN_NICK_ERR = 'Enter a nick without spaces, $, |, < or >.';
const YN_PASS_ERR = 'Enter a password without spaces, $ or |.';

// ---------- accounts ----------
async function ynLoadReg() {
  await ynProfiles();
  $('#ynRegProfile').innerHTML = ynProfileOptions();
  $('#ynRegFilterProfile').innerHTML = '<option value="all">All profiles</option>' + ynProfileOptions();
  if (ynCan('showreg')) await ynListReg();
  if (ynCan('usershowreg')) await ynListNicks();
}
async function ynListReg() {
  const tb = $('#ynRegTable tbody');
  tb.innerHTML = ynNone(4, 'Loading accounts from the hub…');
  try {
    const find = ynFind($('#ynRegFilter').value);
    const l = await ynList(`showreg ${$('#ynRegFilterProfile').value || 'all'}`, find.pattern);
    const rows = (l.one
      ? [{ nick: ynField(l.rows, 'Nick') || l.one, profile: ynField(l.rows, 'Profile'), exp: ynField(l.rows, 'Expire date').replace(/^\[Permanent\]$/, 'permanent') }]
      : l.rows.map((r) => r.match(/^(\S+)\s+(.+) \((.+)\)$/)).filter(Boolean).map((m) => ({ nick: m[1], profile: m[2].trim(), exp: m[3].replace(/^expires: /, '') }))).filter((u) => find.has(u.nick));
    ynCount('#ynRegMsg', rows.length, l.one || find.own ? rows.length : l.total);
    tb.innerHTML = rows.map((u) => `<tr data-nick="${esc(u.nick)}" data-profile="${esc(u.profile)}"><td><b>${esc(u.nick)}</b></td><td>${ynCan('setprofile') ? `<select data-r="profile">${ynProfileOptions(u.profile)}</select>` : esc(u.profile)}</td><td class="muted">${esc(u.exp)}</td><td class="actions-cell">${
      [['info', 'Details', 'showreg'], ['pass', 'Password', 'changereg'], ['show', 'Show password', 'showpass'], ['ips', 'Allowed IPs', 'showaccountip'], ['more', 'More…']].filter((b) => !b[2] || ynCan(b[2])).map(([k, t]) => `<button class="ghost small" data-r="${k}">${t}</button>`).join('')
    }${ynCan('delreg') ? '<button class="small danger" data-r="del">Delete</button>' : ''}</td></tr>`).join('') || ynNone(4, 'No accounts found.');
  } catch (e) { tb.innerHTML = ''; fail(e); }
}
$('#ynRegRefresh').onclick = () => ynListReg();
$('#ynRegFilterProfile').onchange = () => ynListReg();
$('#ynRegFilter').onkeydown = (e) => { if (e.key === 'Enter') ynListReg(); };
$('#ynRegGen').onclick = () => { $('#ynRegPass').value = genPass(); };
async function ynRegDo(line, again = ynListReg) {
  const r = await ynRun(line);
  if (r !== null) await again();
  return r !== null;
}
$('#ynRegAdd').onclick = async () => {
  const nick = $('#ynRegNick').value.trim(); const pass = $('#ynRegPass').value; const profile = $('#ynRegProfile').value; const ip = $('#ynRegIp').value.trim();
  if (!state.online) return toast('Connect to the hub first.', 'err');
  if (ynBadNick(nick)) return toast(YN_NICK_ERR, 'err');
  if (ynBadPass(pass)) return toast(YN_PASS_ERR, 'err');
  if (!profile) return toast('Pick a profile.', 'err');
  $('#ynRegAdd').disabled = true;
  if (await ynRegDo(`addreg ${nick} ${pass} ${profile} ${ip}`.trim())) {
    $('#ynRegNick').value = ''; $('#ynRegPass').value = ''; $('#ynRegIp').value = '';
    await dialog({ title: `${nick} has an account`, text: `Profile: ${profile}\nPassword: ${pass}\n\nGive these to the user.` });
  }
  $('#ynRegAdd').disabled = false;
  return undefined;
};
$('#ynRegTable').addEventListener('change', async (e) => {
  if (e.target.dataset.r !== 'profile') return;
  const { nick, profile } = e.target.closest('tr').dataset; const to = e.target.value;
  if (!(await dialog({ title: `Change profile of ${nick}?`, text: `${profile} → ${to}`, ok: 'Change profile' })) || !(await ynRegDo(`setprofile ${nick} ${to}`))) e.target.value = profile;
});
const YN_REG_MORE = [['rename', 'Rename to', 'changereg'], ['setaccountip', 'Only allow these IPs (; between, empty = any)', 'setaccountip'], ['setexpiredate', 'Expires on (yyyy-mm-dd, 0 = never)', 'setexpiredate'],
  ['setcomment', 'Comment', 'setcomment'], ['setgreeting', 'Greeting', 'setgreeting'], ['setowner', 'Owner (empty = you)', 'setowner']];
$('#ynRegTable').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-r]'); if (!b) return;
  const { nick } = b.closest('tr').dataset; const what = b.dataset.r;
  if (what === 'info') ynShow(`showreg all ${nick}`, nick);
  else if (what === 'show') ynShow(`showpass ${nick}`, nick);
  else if (what === 'ips') {
    // "Required IP/IP pattern for <nick> is: <ips>" (empty = any IP)
    const r = await ynRun(`showaccountip ${nick}`); if (r === null) return;
    const m = r.match(/Required IP\/IP pattern for \S+ is: ?(.*)/); if (!m) return dialog({ title: nick, text: ynPlain(r) });
    const cur = m[1].trim();
    if (!ynCan('setaccountip')) return dialog({ title: `Allowed IPs: ${nick}`, text: cur || 'Any IP (not limited).' });
    const v = await dialog({ title: `Allowed IPs: ${nick}`, text: cur ? '' : 'Now: any IP (not limited).', fields: [{ label: 'Only allow these IPs or ranges (; between, empty = any IP)', value: cur }], ok: 'Save' });
    if (!v || v[0].trim() === cur) return;
    if (/\s/.test(v[0].trim())) { toast('No spaces: put ; between the IPs.', 'err'); return; }
    ynRegDo(`setaccountip ${nick} ${v[0].trim()}`.trim());
  }
  else if (what === 'pass') {
    const v = await dialog({ title: `New password for ${nick}`, fields: [{ label: 'Password', value: genPass() }], ok: 'Set password' });
    if (!v) return;
    if (ynBadPass(v[0])) { toast(YN_PASS_ERR, 'err'); return; }
    if ((await ynRun(`changereg ${nick} ${nick} ${v[0]}`)) !== null) dialog({ title: 'Password changed', text: `${nick}: ${v[0]}\n\nGive this to the user.` });
  } else if (what === 'more') {
    const v = await dialog({ title: nick, fields: [{ label: 'Change', options: YN_REG_MORE.filter((x) => ynCan(x[2])).map(([k, l]) => [k, l]) }, { label: 'New value' }], ok: 'Change' });
    if (!v) return;
    const val = v[1].trim();
    if (v[0] !== 'rename') ynRegDo(`${v[0]} ${nick} ${val}`.trim());
    else if (ynBadNick(val)) toast(YN_NICK_ERR, 'err');
    else ynRegDo(`changereg ${nick} ${val}`);
  } else if (await dialog({ title: `Delete account ${nick}?`, text: 'The account and its password are removed from the hub. This cannot be undone.', ok: 'Delete', danger: true })) ynRegDo(`delreg ${nick}`);
});

// Nicks registered without a profile. The hub's list shows their passwords; the app only takes the nicks from it.
async function ynListNicks() {
  const tb = $('#ynNickTable tbody');
  tb.innerHTML = ynNone(2, 'Loading from the hub…');
  try {
    const find = ynFind($('#ynNickFilter').value);
    const l = await ynList('usershowreg', find.pattern);
    const nicks = (l.one ? [l.one] : l.rows.map((r) => r.split(/\s/)[0])).filter((n) => n && find.has(n));
    ynCount('#ynNickMsg', nicks.length, l.one || find.own ? nicks.length : l.total);
    tb.innerHTML = nicks.map((n) => `<tr data-nick="${esc(n)}"><td><b>${esc(n)}</b></td><td class="actions-cell">${
      [['usersetpass', 'Password'], ['usershowpass', 'Show password']].filter((x) => ynCan(x[0])).map(([k, t]) => `<button class="ghost small" data-r="${k}">${t}</button>`).join('')
    }${ynCan('userdelreg') ? '<button class="small danger" data-r="userdelreg">Delete</button>' : ''}</td></tr>`).join('') || ynNone(2, 'No registered nicks found.');
  } catch (e) { tb.innerHTML = ''; fail(e); }
}
$('#ynNickRefresh').onclick = () => ynListNicks();
$('#ynNickFilter').onkeydown = (e) => { if (e.key === 'Enter') ynListNicks(); };
$('#ynNickGen').onclick = () => { $('#ynNickPass').value = genPass(); };
$('#ynNickAdd').onclick = async () => {
  const nick = $('#ynNickNew').value.trim(); const pass = $('#ynNickPass').value;
  if (!state.online) return toast('Connect to the hub first.', 'err');
  if (ynBadNick(nick)) return toast(YN_NICK_ERR, 'err');
  if (ynBadPass(pass)) return toast(YN_PASS_ERR, 'err');
  if (await ynRegDo(`useraddreg ${nick} ${pass}`, ynListNicks)) {
    $('#ynNickNew').value = ''; $('#ynNickPass').value = '';
    dialog({ title: `${nick} is registered`, text: `Password: ${pass}\n\nGive this to the user.` });
  }
  return undefined;
};
$('#ynNickTable').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-r]'); if (!b) return;
  const { nick } = b.closest('tr').dataset; const cmd = b.dataset.r;
  if (cmd === 'usershowpass') ynShow(`usershowpass ${nick}`, nick);
  else if (cmd === 'usersetpass') {
    const v = await dialog({ title: `New password for ${nick}`, fields: [{ label: 'Password', value: genPass() }], ok: 'Set password' });
    if (!v) return;
    if (ynBadPass(v[0])) { toast(YN_PASS_ERR, 'err'); return; }
    if ((await ynRun(`usersetpass ${nick} ${v[0]}`)) !== null) dialog({ title: 'Password changed', text: `${nick}: ${v[0]}\n\nGive this to the user.` });
  } else if (await dialog({ title: `Delete ${nick}?`, text: 'The nick is no longer registered. This cannot be undone.', ok: 'Delete', danger: true })) ynRegDo(`userdelreg ${nick}`, ynListNicks);
});

// ---------- bans ----------
// key: [tab, label of what is banned, list, ban, unban, clear]
const YN_BANS = {
  nick: ['Nicks', 'Nick or pattern (*demo*)', 'shownickbans', 'bannick', 'unban', 'clearnickbans'],
  ip: ['IPs', 'IP or range (127.0.*)', 'showipbans', 'banip', 'unban', 'clearipbans'],
  dns: ['DNS', 'DNS or pattern (*.example.com)', 'showdnsbans', 'bandns', 'unban', 'cleardnsbans'],
  client: ['Clients', 'Client or pattern (DC++0.1*)', 'showclientbans', 'banclient', 'unbanclient', 'clearclientbans'],
  temp: ['Temporary', '', 'showtemp', '', '', 'cleartemp'],
};
let ynBanTab = 'nick';
function ynBanTabs() {
  const tabs = Object.keys(YN_BANS).filter((k) => ynCan(YN_BANS[k][2]));
  if (tabs.length && !tabs.includes(ynBanTab)) ynBanTab = tabs[0];
  $('#ynBanTabs').innerHTML = tabs.map((k) => `<button class="ghost ${k === ynBanTab ? 'on' : ''}" data-tab="${k}">${YN_BANS[k][0]}</button>`).join('');
  const [, label, , ban, , clear] = YN_BANS[ynBanTab];
  $('#ynBanNew').classList.toggle('hidden', !ban || !ynCan(ban));
  $('#ynBanHoursL').classList.toggle('hidden', ynBanTab === 'client');
  $('#ynBanWhatLabel').textContent = label;
  $('#ynBanFilter').classList.toggle('hidden', ynBanTab === 'temp');
  $('#ynBanClear').classList.toggle('hidden', !ynCan(clear));
}
$('#ynBanTabs').onclick = (e) => { const k = e.target.dataset.tab; if (k) { ynBanTab = k; $('#ynBanFilter').value = ''; $('#ynBanWhat').value = ''; ynLoadBans(); } };
async function ynLoadBans() {
  ynBanTabs();
  const tab = ynBanTab; const [, , cmd, , unban] = YN_BANS[tab]; const temp = tab === 'temp';
  const tb = $('#ynBanTable tbody');
  $('#ynBanTable thead').innerHTML = temp ? '<tr><th>Nick</th><th>IP</th><th>Time left</th><th>Reason</th></tr>' : '<tr><th>Banned</th><th>Until</th><th>Reason</th><th></th></tr>';
  tb.innerHTML = ynNone(4, 'Loading bans from the hub…'); $('#ynBanMsg').textContent = '';
  try {
    const find = ynFind($('#ynBanFilter').value);
    const l = await ynList(cmd, temp ? '' : find.pattern);
    if (tab !== ynBanTab) return;
    let rows;
    if (temp) {
      const part = (r, name) => ((r.match(new RegExp(`${name}: (.*?)(?:\\t|$)`)) || [])[1] || '').trim();
      rows = l.rows.filter((r) => r.startsWith('Nick:')).map((r) => `<tr><td><b>${esc(part(r, 'Nick'))}</b></td><td>${esc(part(r, 'IP'))}</td><td>${esc(part(r, 'Time'))}</td><td class="muted">${esc(part(r, 'Reason'))}</td></tr>`);
    } else {
      const list = (l.one ? [{ what: l.one, until: ynField(l.rows, 'Expires'), reason: ynField(l.rows, 'Reason') }]
        : l.rows.map((r) => r.match(/^(.+?)\s+(\[Permanent\]|\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\s*(.*)$/)).filter(Boolean).map((m) => ({ what: m[1], until: m[2], reason: m[3] }))).filter((b) => find.has(`${b.what} ${b.reason}`));
      rows = list.map((b) => `<tr data-what="${esc(b.what)}"><td><b>${esc(b.what)}</b></td><td>${esc(b.until.replace(/^\[Permanent\]$/, 'Permanent'))}</td><td class="muted">${esc(b.reason.replace(/^\[None\]$/, ''))}</td><td class="actions-cell"><button class="ghost small" data-b="info">Details</button>${ynCan(unban) ? '<button class="ghost small" data-b="un">Unban</button>' : ''}</td></tr>`);
    }
    ynCount('#ynBanMsg', rows.length, l.one || find.own ? rows.length : l.total);
    tb.innerHTML = rows.join('') || ynNone(4, 'No bans.');
  } catch (e) { if (tab === ynBanTab) tb.innerHTML = ''; fail(e); }
}
$('#ynBanRefresh').onclick = () => ynLoadBans();
$('#ynBanFilter').onkeydown = (e) => { if (e.key === 'Enter') ynLoadBans(); };
$('#ynBanAdd').onclick = async () => {
  const what = $('#ynBanWhat').value.trim();
  if (!state.online) return toast('Connect to the hub first.', 'err');
  if (!what || /\s/.test(what)) return toast('Enter what to ban, without spaces.', 'err');
  if ((await ynBan(YN_BANS[ynBanTab][3], what, ynBanTab === 'client' ? '' : $('#ynBanHours').value, $('#ynBanReason').value)) === null) return undefined;
  ['#ynBanWhat', '#ynBanHours', '#ynBanReason', '#ynBanFilter'].forEach((s) => { $(s).value = ''; });
  return ynLoadBans();
};
$('#ynBanTable').onclick = async (e) => {
  const b = e.target.closest('button[data-b]'); if (!b) return;
  const { what } = b.closest('tr').dataset;
  if (b.dataset.b === 'info') ynShow(`${YN_BANS[ynBanTab][2]} ${what}`, what);
  else if ((await ynRun(`${YN_BANS[ynBanTab][4]} ${what}`)) !== null) ynLoadBans();
};
$('#ynBanClear').onclick = async () => {
  const [name, , , , , clear] = YN_BANS[ynBanTab];
  if (await dialog({ title: `Clear all bans: ${name}?`, text: 'Every ban in this list that you may remove is deleted. This cannot be undone.', ok: 'Clear all', danger: true }) && (await ynRun(clear)) !== null) ynLoadBans();
};

// ---------- text commands ----------
async function ynLoadTexts() {
  const tb = $('#ynTextTable tbody');
  tb.innerHTML = ynNone(2, 'Loading from the hub…');
  try {
    const l = await ynList('listtextcommand', '*');
    ynCount('#ynTextMsg', l.rows.length, l.total);
    tb.innerHTML = l.rows.map((n) => n.trim()).map((n) => `<tr data-name="${esc(n)}"><td><b>${esc(n)}</b></td><td class="actions-cell">${ynCan('showtextcommand') ? '<button class="ghost small" data-t="open">Open</button>' : ''}${
      ynCan('textcommand') ? '<button class="ghost small" data-t="on">Turn on</button><button class="ghost small" data-t="off">Turn off</button>' : ''}</td></tr>`).join('') || ynNone(2, 'No text commands you can see.');
  } catch (e) { tb.innerHTML = ''; fail(e); }
}
$('#ynTextRefresh').onclick = () => ynLoadTexts();
$('#ynTextTable').onclick = async (e) => {
  const b = e.target.closest('button[data-t]'); if (!b) return;
  const { name } = b.closest('tr').dataset;
  if (b.dataset.t !== 'open') { ynRun(`textcommand ${name} ${b.dataset.t}`); return; }
  try {
    const r = await hub.command(`showtextcommand ${name}`);
    const no = ynErr(r); if (no) throw new Error(no);
    $('#ynTextArea').value = r.replace(/\r\n/g, '\n').replace(/^.*\n/, '').replace(/\|$/, ''); // the hub puts a "|" at the end by itself
    $('#ynTextName').textContent = name; $('#ynTextEd').dataset.name = name;
    $('#ynTextSave').classList.toggle('hidden', !ynCan('settextcommand'));
    $('#ynTextEd').classList.remove('hidden'); $('#ynTextArea').focus();
  } catch (err) { fail(err); }
};
$('#ynTextSave').onclick = async () => {
  const { name } = $('#ynTextEd').dataset; const text = $('#ynTextArea').value;
  if (!text.trim()) return toast('The text is empty.', 'err');
  return ynRun(`settextcommand ${name} ${text}`);
};

// ---------- hub settings ----------
const YN_LIMITS = [['userlimit', 'Most users allowed', 'A whole number, e.g. 3000'], ['setminshare', 'Minimum share', 'E.g. 1 GiB; 0 = no limit'], ['setmaxshare', 'Maximum share', 'E.g. 50 GiB; 0 = no limit'], ['setmaxhubs', 'Most hubs a user may be in', '0 = no limit'],
  ['setminslots', 'Fewest slots', '0 = no limit'], ['setmaxslots', 'Most slots', '0 = no limit'], ['setslotratio', 'Slots per hub', '0 = no limit'], ['workpace', 'Work pace', '']];
const YN_PACES = ['Coma', 'Sleeping', 'Turtle', 'Lazy', 'Normal', 'Rabbit', 'Cheetah'];
const YN_REDIRECTS = [['full', 'On full hub'], ['isp', 'On incorrect ISP'], ['lowshare', 'On too small share'], ['highshare', 'On too big share'], ['regonly', 'On reg. only'], ['passive', 'On passive mode'], ['notag', 'On no MyINFO tag'],
  ['hubs', 'On too many hubs'], ['lowslots', 'On not enough slots'], ['highslots', 'On too many slots'], ['slotratio', 'On low slotratio'], ['banned', 'On banned']];
async function ynLoadSet() {
  ynRenderLimits();
  if (ynCan('hubinfo')) { await ynInfo(); ynRenderLimits(); }
  if (ynCan('showredirects')) await ynLoadRedirects();
  if (ynCan('showisp')) await ynLoadIsps();
}
function ynRenderLimits() {
  const now = (state.ynInfo || {}).limits || {};
  $('#ynLimits tbody').innerHTML = YN_LIMITS.filter(([c]) => ynCan(c)).map(([c, l]) => `<tr><td>${esc(l)}</td><td><b>${esc(now[c] || '–')}</b></td><td class="actions-cell"><button class="ghost small" data-l="${c}">Change</button></td></tr>`).join('') || ynNone(3, 'You cannot change any limits on this hub.');
}
$('#ynLimits').onclick = async (e) => {
  const c = e.target.dataset.l; if (!c) return;
  const [, label, help] = YN_LIMITS.find((x) => x[0] === c); const now = (((state.ynInfo || {}).limits || {})[c] || '').replace(/^disabled$/, '0');
  const opts = YN_PACES.map((p, i) => [String(i), p]).sort((a, b) => (b[1] === now) - (a[1] === now));
  const v = await dialog({ title: label, text: help, fields: [c === 'workpace' ? { label: 'Pace', options: opts } : { label: 'New value', value: now }], ok: 'Change' });
  if (v && v[0].trim() && (await ynRun(`${c} ${v[0].trim()}`)) !== null && ynCan('hubinfo')) { await ynInfo().catch(() => {}); ynRenderLimits(); }
};
async function ynLoadRedirects() {
  const r = await hub.command('showredirects');
  $('#ynRedirects tbody').innerHTML = YN_REDIRECTS.map(([k, label]) => {
    const line = r.split(/\r?\n/).find((l) => l.trim().startsWith(label + ':')); const to = line ? line.trim().slice(label.length + 1).trim() : '';
    const off = !to || to === '[disabled]';
    return `<tr data-k="${k}" data-to="${off ? '' : esc(to)}"><td>${esc(label)}</td><td>${off ? '<span class="muted">off</span>' : `<b>${esc(to)}</b>`}</td><td class="actions-cell">${ynCan('setredirect') ? `<button class="ghost small" data-d="set">Change</button>${off ? '' : '<button class="small danger" data-d="off">Turn off</button>'}` : ''}</td></tr>`;
  }).join('');
}
$('#ynRedirects').onclick = async (e) => {
  const d = e.target.dataset.d; if (!d) return;
  const { k, to } = e.target.closest('tr').dataset;
  let addr = '';
  if (d === 'set') {
    const v = await dialog({ title: YN_REDIRECTS.find((x) => x[0] === k)[1], text: 'Send those users to this hub address.', fields: [{ label: 'Hub address', value: to }], ok: 'Change' });
    if (!v || !v[0].trim()) return;
    addr = v[0].trim();
  }
  if ((await ynRun(`setredirect ${k} ${addr}`.trim())) !== null) ynLoadRedirects().catch(fail);
};
$('#ynRoomAdd').onclick = async () => { const n = $('#ynRoom').value.trim(); if (n && (await ynRun(`addchatroom ${n}`)) !== null) $('#ynRoom').value = ''; };
$('#ynRoomDel').onclick = async () => {
  const n = $('#ynRoom').value.trim();
  if (n && await dialog({ title: `Delete chat room ${n}?`, ok: 'Delete', danger: true }) && (await ynRun(`delchatroom ${n}`)) !== null) $('#ynRoom').value = '';
};

async function ynLoadIsps() {
  const rows = ynParse(await hub.command('showisp')).rows.map((l) => l.match(/^(\S+)\s+Prefix: ?(.*)$/)).filter(Boolean);
  $('#ynIsps tbody').innerHTML = rows.map((m) => `<tr data-isp="${esc(m[1])}"><td><b>${esc(m[1])}</b></td><td>${esc(m[2])}</td><td class="actions-cell">${
    [['info', 'Details', 'showisp'], ['ips', 'IPs', 'ispiplist'], ['addip', 'Add IP', 'addip'], ['delip', 'Remove IP', 'delip'], ['limit', 'Limits', 'ispminshare']].filter((b) => ynCan(b[2])).map(([k, t]) => `<button class="ghost small" data-i="${k}">${t}</button>`).join('')
  }${ynCan('delisp') ? '<button class="small danger" data-i="del">Delete</button>' : ''}</td></tr>`).join('') || ynNone(3, 'No ISPs.');
}
$('#ynIspAdd').onclick = async () => {
  const n = $('#ynIspName').value.trim(); if (!n || /\s/.test(n)) return toast('Enter the ISP name as one word.', 'err');
  if ((await ynRun(`addisp ${n} ${$('#ynIspPrefix').value.trim()}`.trim())) !== null) { $('#ynIspName').value = ''; $('#ynIspPrefix').value = ''; ynLoadIsps().catch(fail); }
  return undefined;
};
$('#ynIspMatch').onclick = () => ynAsk('matchisp', 'Match an IP', 'IP address');
$('#ynIspSearch').onclick = () => ynAsk('searchisp', 'Search IPs', 'Search (* = any)');
$('#ynIsps').onclick = async (e) => {
  const k = e.target.dataset.i; if (!k) return;
  const { isp } = e.target.closest('tr').dataset;
  if (k === 'info') ynShow(`showisp ${isp}`, isp);
  else if (k === 'ips') ynShow(`ispiplist ${isp}`, isp);
  else if (k === 'addip' || k === 'delip') {
    const v = await dialog({ title: `${k === 'addip' ? 'Add IP to' : 'Remove IP from'} ${isp}`, fields: [{ label: 'IP or range (10.0.*)' }], ok: k === 'addip' ? 'Add' : 'Remove' });
    if (v && v[0].trim()) ynRun(`${k} ${v[0].trim()} ${isp}`);
  } else if (k === 'limit') {
    const v = await dialog({ title: `Limits for ${isp}`, fields: [{ label: 'Limit', options: [['ispminshare', 'Minimum share'], ['ispmaxshare', 'Maximum share'], ['ispmaxhubs', 'Most hubs'], ['ispminslots', 'Fewest slots'], ['ispmaxslots', 'Most slots'], ['ispslotratio', 'Slots per hub']].filter((x) => ynCan(x[0])) }, { label: 'Value (0 = no limit; shares like 50 GiB)' }], ok: 'Set' });
    if (v && v[1].trim()) ynRun(`${v[0]} ${isp} ${v[1].trim()}`);
  } else if (await dialog({ title: `Delete ISP ${isp}?`, text: 'This cannot be undone.', ok: 'Delete', danger: true }) && (await ynRun(`delisp ${isp}`)) !== null) ynLoadIsps().catch(fail);
};
