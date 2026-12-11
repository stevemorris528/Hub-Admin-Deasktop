/* global hub, $, $$, esc, state, toast, fail, dialog, go, genPass */
// Pages and buttons for uHub hubs. Elements marked uh-only show on uHub; vh-only show on Verlihub.

const UH_LEVELS = [['user', 'Registered user'], ['operator', 'Operator'], ['super', 'Super operator'], ['admin', 'Admin'],
  ['bot', 'Bot'], ['ubot', 'Bot (unrestricted)'], ['opbot', 'Operator bot'], ['opubot', 'Operator bot (unrestricted)']];
const uhLevelName = (v) => (UH_LEVELS.find((l) => l[0] === v) || [v, v])[1];
const uhLevelOptions = (sel) => UH_LEVELS.map(([v, l]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${l}</option>`).join('');
const uhText = (r) => r.replace(/^\*\*\* \w+: /, '').trim();
const UH_NO = /^\*\*\* (Syntax error|Missing argument)|^\*\*\* \w+: (Access denied|Command not found|Cannot |Could not |Invalid |Unknown |No (ban|account|accounts|loaded|users|entries)|An account cannot|Only an admin|You can|A nick must|Password must|Missing|Unable|Out of memory|".*" is (already|a )|".*" has an)/;

function uhSet(on) {
  state.uhub = on;
  document.body.classList.toggle('uhub', on);
  state.uhReg = null;
  if (!on) { state.uhMore = 0; return; }
  ['#uhUsers', '#uhNet', '#uhUptime'].forEach((s) => { $(s).textContent = '–'; });
  ['#uhUsersNote', '#uhNetNote'].forEach((s) => { $(s).textContent = ''; });
}

// Send a command, show the hub's answer under "Last hub reply". Returns the answer, or null if the hub said no.
async function uhRun(line, label) {
  try {
    const r = await hub.command(line);
    $('#dashReply').textContent = r;
    if (/^\*\*\* Syntax error/.test(r)) { toast('The hub did not accept that. If it was about a user, they may have left.', 'err'); return null; }
    if (UH_NO.test(r)) { toast(uhText(r), 'err'); return null; }
    toast(label || uhText(r).slice(0, 300), 'ok');
    return r;
  } catch (e) { fail(e); return null; }
}
async function uhShow(line) {
  if ((await uhRun(line)) !== null) $('#dashReply').scrollIntoView({ block: 'nearest' });
}

// ---------- dashboard ----------
let uhBusy = false;
async function uhLoadStats() {
  if (!state.online || uhBusy) return;
  uhBusy = true;
  try {
    const s = await hub.command('stats');
    const u = s.match(/(\d+)\/(\d+) users \(peak (\d+)\)/);
    if (u) { $('#uhUsers').textContent = `${u[1]} / ${u[2]}`; $('#uhUsersNote').textContent = `peak ${u[3]}`; }
    const n = s.match(/tx=([^,]+), rx=([^,]+)(?:.*total_tx=([^,]+), total_rx=([^,\n]+))?/);
    if (n) { $('#uhNet').textContent = `↑ ${n[1].trim()}  ↓ ${n[2].trim()}`; $('#uhNetNote').textContent = n[3] ? `total ↑ ${n[3].trim()}  ↓ ${n[4].trim()}` : ''; }
    const t = await hub.command('uptime');
    const m = t.match(/^\*\*\* uptime: (.+)/);
    if (m && !UH_NO.test(t)) $('#uhUptime').textContent = m[1].trim();
  } catch { /* keep the last values */ }
  uhBusy = false;
}

const UH_ACTIONS = {
  async broadcast() {
    const v = await dialog({ title: 'Broadcast', text: 'Send a private message from the hub to every connected user.', fields: [{ label: 'Message', multiline: true }], ok: 'Send' });
    if (v && v[0].trim()) uhRun(`broadcast ${v[0].trim()}`);
  },
  async topic() {
    const v = await dialog({ title: 'Change topic', fields: [{ label: 'New topic', value: $('#dashTopic').textContent }], ok: 'Set topic' });
    if (v && v[0].trim()) uhRun(`topic ${v[0].trim()}`);
  },
  resettopic: () => uhRun('resettopic'),
  showtopic: () => uhShow('showtopic'),
  async unban() {
    const v = await dialog({ title: 'Unban', text: 'A ban covers both the nick and the CID, so you may need to unban each.', fields: [{ label: 'Nick, CID or IP address' }], ok: 'Unban' });
    if (v && v[0].trim()) uhRun(`unban ${v[0].trim()}`);
  },
  async whoip() {
    const v = await dialog({ title: 'Find users by IP', fields: [{ label: 'IP address or range', placeholder: '192.168.0.1 or 192.168.0.0/24' }], ok: 'Find' });
    if (v && v[0].trim()) uhShow(`whoip ${v[0].trim()}`);
  },
  async log() {
    const v = await dialog({ title: 'Hub log', text: 'Who left the hub, when and why.', fields: [{ label: 'Search for (nick, CID or IP; empty = all)' }], ok: 'Show' });
    if (v) uhShow(`log ${v[0].trim()}`.trim());
  },
  async loglevel() {
    const r = await uhRun('loglevel');
    if (r === null) return;
    const now = (r.match(/Log level: (\S+)\./) || [])[1];
    const levels = ((r.match(/Levels: ([^.]+)\./) || [])[1] || '').split(/\s+/).filter(Boolean);
    const v = await dialog({ title: 'Log level', text: now ? `Now: ${now}. A change lasts until the next reload or restart.` : uhText(r), fields: [{ label: 'New level', options: levels.sort((a, b) => (b === now) - (a === now)).map((l) => [l, l]) }], ok: 'Set' });
    if (v && v[0]) uhRun(`loglevel ${v[0]}`);
  },
  async history() {
    const v = await dialog({ title: 'Chat history', fields: [{ label: 'How many messages', value: '25' }], ok: 'Show' });
    if (v) uhShow(`history ${/^\d+$/.test(v[0].trim()) ? v[0].trim() : ''}`.trim());
  },
  async historycleanup() {
    if (await dialog({ title: 'Clear chat history?', text: 'The hub deletes its whole chat history. This cannot be undone.', ok: 'Clear', danger: true })) uhRun('historycleanup');
  },
  async stats() { await uhShow('stats'); },
  uptime: () => uhShow('uptime'),
  version: () => uhShow('version'),
  myip: () => uhShow('myip'),
  help: () => uhShow('help'),
  reload: () => uhReload(),
  async shutdown() {
    if (await dialog({ title: 'Shut down the hub?', text: 'uHub stops and everyone is disconnected. It has to be started again on the hub PC.', ok: 'Shut down', danger: true })) uhRun('shutdown');
  },
};
$$('[data-uh]').forEach((b) => (b.onclick = () => (state.online ? UH_ACTIONS[b.dataset.uh]() : toast('Connect to the hub first.', 'err'))));

async function uhReload() {
  const btns = $$('.reload-hub, [data-uh="reload"]');
  btns.forEach((b) => (b.disabled = true));
  const r = await uhRun('reload');
  if (r !== null && $('#page-uhreg').classList.contains('active')) await uhLoadReg();
  btns.forEach((b) => (b.disabled = false));
}

// ---------- users ----------
const uhUserButtons = () => ['pm:PM', 'getip:IP', 'reg:Register', 'redirect:Redirect', 'kick:Kick']
  .map((x) => x.split(':')).map(([k, l]) => `<button class="ghost small" data-u="${k}">${l}</button>`).join('') + '<button class="small danger" data-u="ban">Ban</button>';

// What the buttons on the Users page do on uHub (PM is the same as on Verlihub).
async function uhUserAction(what, nick) {
  if (/\s/.test(nick)) return toast('uHub commands cannot be used on a nick with a space in it.', 'err');
  if (what === 'getip') {
    const r = await uhRun(`getip ${nick}`);
    if (r) dialog({ title: nick, text: uhText(r) });
  } else if (what === 'reg') {
    go('uhreg'); $('#uhRegNick').value = nick; $('#uhRegPass').value = genPass(); $('#uhRegPass').focus();
  } else if (what === 'redirect') {
    const v = await dialog({ title: `Redirect ${nick}`, text: 'Sends the user to another hub.', fields: [{ label: 'Hub address', placeholder: 'adcs://hub.example.com:1511' }], ok: 'Redirect', danger: true });
    if (v && v[0].trim()) uhRun(`redirect ${nick} ${v[0].trim()}`);
  } else if (what === 'kick') {
    const v = await dialog({ title: `Kick ${nick}`, fields: [{ label: 'Reason (shown to the user)', value: 'Breaking hub rules' }], ok: 'Kick', danger: true });
    if (v) uhRun(`kick ${nick} ${v[0].trim()}`.trim());
  } else if (what === 'ban') {
    const v = await dialog({ title: `Ban ${nick}`, fields: [
      { label: 'How long', options: [['1h', '1 hour'], ['1d', '1 day'], ['7d', '1 week'], ['30d', '30 days'], ['0', 'Permanent']] },
      { label: 'Reason', value: 'Breaking hub rules' }], ok: 'Ban', danger: true });
    if (v) uhRun(`ban ${nick} ${v[0]} ${v[1].trim()}`.trim());
  }
  return undefined;
}

// ---------- registered users ----------
$('#uhRegLevel').innerHTML = uhLevelOptions('user');
$('#uhRegGen').onclick = () => { $('#uhRegPass').value = genPass(); };

async function uhLoadReg() {
  const find = state.uhMore ? $('#uhRegFilter').value.trim() : ''; // a list too long for one reply is searched on the hub
  $('#uhRegTable tbody').innerHTML = '<tr><td colspan="4" class="muted">Loading accounts from the hub…</td></tr>';
  try {
    const r = await hub.command(`userlist ${/\s/.test(find) ? '' : find}`.trim());
    if (/^\*\*\* userlist: (Access denied|Command not found|No loaded|Out of)/.test(r)) throw new Error(uhText(r));
    const lines = /^\*\*\* userlist: \d+ account/.test(r) ? r.split('\n').slice(1) : [];
    const more = lines.map((l) => l.match(/^\.\.\. and (\d+) more/)).find(Boolean);
    state.uhReg = lines.map((l) => l.match(/^(\S+)\s+(\S.*)$/)).filter((m) => m && UH_LEVELS.some((x) => x[0] === m[1])).map((m) => ({ level: m[1], nick: m[2].trim() }));
    if (!find) state.uhMore = more ? Number(more[1]) : 0;
    $('#uhRegMore').textContent = more ? `${more[1]} more not shown: type part of a nick and press Refresh.` : '';
    uhRenderReg();
  } catch (e) { fail(e); state.uhReg = null; $('#uhRegTable tbody').innerHTML = ''; }
}
function uhRenderReg() {
  if (!state.uhReg) return;
  const f = $('#uhRegFilter').value.trim().toLowerCase();
  const online = new Set(state.users.map((u) => u.nick.toLowerCase()));
  const rows = state.uhReg.filter((u) => !f || u.nick.toLowerCase().includes(f));
  $('#uhRegTable tbody').innerHTML = rows.map((u) => `
    <tr data-nick="${esc(u.nick)}" data-level="${esc(u.level)}"><td><b>${esc(u.nick)}</b></td><td><select data-r="level">${uhLevelOptions(u.level)}</select></td>
    <td>${online.has(u.nick.toLowerCase()) ? '<span class="on-badge">● online</span>' : '<span class="muted">—</span>'}</td>
    <td class="actions-cell"><button class="ghost small" data-r="pass">Password</button><button class="small danger" data-r="del">Delete</button></td></tr>`).join('')
    || `<tr><td colspan="4" class="muted">${state.uhReg.length ? 'No match.' : 'No registered users found.'}</td></tr>`;
}
$('#uhRegRefresh').onclick = uhLoadReg;
$('#uhRegFilter').oninput = uhRenderReg;

async function uhRegDo(line) {
  const r = await uhRun(line);
  if (r !== null) await uhLoadReg();
  return r !== null;
}
const uhBadPass = (p) => !p || /\s/.test(p) || p.length > 64;

$('#uhRegAdd').onclick = async () => {
  const nick = $('#uhRegNick').value.trim(); const pass = $('#uhRegPass').value; const level = $('#uhRegLevel').value;
  if (!state.online) return toast('Connect to the hub first.', 'err');
  if (!nick || /\s/.test(nick)) return toast('Enter a nick without spaces.', 'err');
  if (uhBadPass(pass)) return toast('Enter a password without spaces, up to 64 characters.', 'err');
  $('#uhRegAdd').disabled = true;
  if (await uhRegDo(`useradd ${nick} ${pass} ${level}`)) {
    await dialog({ title: `${nick} is registered`, text: `Level: ${uhLevelName(level)}\nPassword: ${pass}\n\nGive these to the user.` });
    $('#uhRegNick').value = ''; $('#uhRegPass').value = '';
  }
  $('#uhRegAdd').disabled = false;
};
$('#uhRegTable').addEventListener('change', async (e) => {
  if (e.target.dataset.r !== 'level') return;
  const { nick, level } = e.target.closest('tr').dataset; const to = e.target.value;
  if (!(await dialog({ title: `Change level of ${nick}?`, text: `${uhLevelName(level)} → ${uhLevelName(to)}`, ok: 'Change level' })) || !(await uhRegDo(`usermod ${nick} ${to}`))) e.target.value = level;
});
$('#uhRegTable').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-r]'); if (!b) return;
  const { nick } = b.closest('tr').dataset;
  if (b.dataset.r === 'pass') {
    const v = await dialog({ title: `New password for ${nick}`, fields: [{ label: 'Password', value: genPass() }], ok: 'Set password' });
    if (!v) return;
    if (uhBadPass(v[0])) return toast('Enter a password without spaces, up to 64 characters.', 'err');
    if (await uhRun(`userpass ${nick} ${v[0]}`)) dialog({ title: 'Password changed', text: `${nick}: ${v[0]}\n\nGive this to the user.` });
  } else if (await dialog({ title: `Delete account ${nick}?`, text: 'The account and its password are removed from the hub. This cannot be undone.', ok: 'Delete', danger: true })) uhRegDo(`userdel ${nick}`);
});
