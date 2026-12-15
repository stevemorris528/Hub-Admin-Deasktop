/* global hub, $, $$, esc, state, toast, fail, dialog, go, CLASSES */
// More Verlihub pages: Bans, User rights, Find users, Connection types, Client rules, Plugins, Hub tools,
// plus extra user / registered-user actions and Lua plugin controls. Commands and answers as in the Verlihub source.

const vmNone = (cols, text) => `<tr><td colspan="${cols}" class="muted">${esc(text)}</td></tr>`;
// Answers that mean the hub did not do it.
const VM_ERR = /no rights to do this|Missing command parameters|User not found|not online|Unknown range|Invalid |Please (use|provide|specify)|Command usage|^Use !|Usage example|blocked by a plugin|not implemented|was not added|too few parts|Error |must be|expected to be|not found|already exists|not unloaded|not reloaded|You don't want/im;
const vmSpaceless = (v) => v && !/\s/.test(v);
const vmTime = (len, unit) => (String(len).trim() ? `${Number(len)}${unit}` : '');

// Send a command, show the answer in `box` (a <pre>) and under "Last hub reply". ok: regex an answer must match.
async function vmRun(cmd, { box, ok, quiet } = {}) {
  try {
    const r = (await hub.command(cmd)).trim();
    $('#dashReply').textContent = r;
    if (box) { const b = $(box); b.classList.remove('hidden'); b.textContent = r; }
    const good = ok ? ok.test(r) : !VM_ERR.test(r);
    if (!good) { toast(r || 'The hub did not answer.', 'err'); return null; }
    if (!quiet) toast(r.split(/\r?\n/).find((l) => l.trim()) || 'Done', 'ok');
    return r;
  } catch (e) { fail(e); return null; }
}

function vmGo(page) {
  const load = { vhbans: vmLoadBans, vhconn: vmLoadCts, vhclients: vmLoadCls, vhplugins: vmLoadPls, vhscripts: vmLoadLua }[page];
  if (load) load();
}

// ---------- Bans ----------
// !lstban N: rows "\t<item>\t…\t<type>\t…\t<operator>\t\t<time>\t\t<last hit>"; types as in cBan::GetBanType.
const VM_BANTYPES = { 'Nick + IP': 'nick', IP: 'ip', Nick: 'nick', 'IP range': 'range', 'Host level 1': 'host1', 'Host level 2': 'host2', 'Host level 3': 'host3', 'Share size': 'share', 'Nick prefix': 'prefix', 'Reverse host': 'hostr1' };
const VM_BANHINT = {
  nickip: ['Nick of a user who is online', 'Bans their nick and their IP.'], nick: ['Nick', 'Also works for users who are not online.'],
  ip: ['IP address', ''], range: ['1.2.3.0/24 or 1.2.3.0-1.2.3.255', ''], prefix: ['Start of a nick, e.g. [BOT]', 'Bans every nick that starts with it.'],
  share: ['Share in bytes', 'Bans users whose share is exactly this size.'], host1: ['Host, e.g. example.com', ''], host2: ['Host, e.g. dsl.example.com', ''],
  host3: ['Host', ''], hostr1: ['Host', ''],
};
state.vmBans = [];
function vmParseBans(text) {
  const out = []; let body = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\t-{20,}/.test(line)) { body = true; continue; }
    if (!body || !line.startsWith('\t')) continue;
    const p = line.split('\t').map((x) => x.trim()).filter(Boolean);
    if (p.length < 4 || !(p[1] in VM_BANTYPES)) continue;
    const [item, type] = p; const rest = p.slice(2);
    const [by, time, last] = rest.length >= 3 ? rest : ['', rest[0], rest[1]];
    out.push({ item, type, by, time, last });
  }
  return out;
}
async function vmLoadBans() {
  const tb = $('#vmBans tbody'); tb.innerHTML = vmNone(6, 'Loading from the hub…');
  try {
    const r = await hub.command(`lstban ${$('#vmBanCount').value}`);
    if (VM_ERR.test(r) && !/\t-{20,}/.test(r)) throw new Error(r.trim());
    state.vmBans = vmParseBans(r); vmRenderBans();
    $('#vmBanMsg').textContent = `${state.vmBans.length} ban${state.vmBans.length === 1 ? '' : 's'} shown`;
  } catch (e) { tb.innerHTML = vmNone(6, 'Could not read the bans.'); fail(e); }
}
function vmRenderBans() {
  const f = $('#vmBanFilter').value.toLowerCase();
  $('#vmBans tbody').innerHTML = state.vmBans.map((b, i) => ({ b, i })).filter(({ b }) => !f || Object.values(b).join(' ').toLowerCase().includes(f))
    .map(({ b, i }) => `<tr data-i="${i}"><td class="name">${esc(b.item)}</td><td>${esc(b.type)}</td><td>${esc(b.by)}</td><td>${esc(b.time)}</td><td class="muted">${esc(b.last)}</td>
      <td class="actions-cell"><button class="ghost small" data-b="info">Details</button><button class="small danger" data-b="del">Remove</button></td></tr>`).join('')
    || vmNone(6, 'No bans.');
}
// The value a ban is found by: for Nick + IP the nick (unbannick removes both nick and nick+IP bans).
const vmBanKey = (b) => (b.type === 'Nick + IP' ? b.item.split(' + ')[0] : b.item);
$('#vmBans').onclick = async (e) => {
  const btn = e.target.closest('[data-b]'); if (!btn) return;
  const b = state.vmBans[Number(btn.closest('tr').dataset.i)]; const type = VM_BANTYPES[b.type]; const key = vmBanKey(b);
  if (btn.dataset.b === 'info') {
    const r = await vmRun(`infoban${type} ${key}`, { quiet: true, ok: /ban/i });
    if (r) dialog({ title: key, text: r });
  } else {
    const v = await dialog({ title: `Remove ban on ${key}?`, fields: [{ label: 'Reason (kept in the unban history)', value: 'Ban lifted' }], ok: 'Remove ban', danger: true });
    if (!v) return;
    if (await vmRun(`unban${type} ${key} ${v[0].trim()}`.trim(), { box: '#vmBanReply', ok: /Removed ban[\s\S]*[1-9]\d* bans? found/i })) vmLoadBans();
  }
};
$('#vmBanType').onchange = () => { const [ph, hint] = VM_BANHINT[$('#vmBanType').value]; $('#vmBanWho').placeholder = ph; $('#vmBanHint').textContent = hint; };
$('#vmBanType').onchange();
$('#vmBanAdd').onclick = async () => {
  const type = $('#vmBanType').value; const who = $('#vmBanWho').value.trim(); const reason = $('#vmBanReason').value.trim();
  const len = $('#vmBanLen').value.trim();
  if (!vmSpaceless(who)) return toast('Fill in Who, without spaces.', 'err');
  if (len && !/^[1-9]\d*$/.test(len)) return toast('How long must be a whole number, or empty for permanent.', 'err');
  if (type === 'range' && !/^\d+\.\d+\.\d+\.\d+(\/\d+|(-|\.\.)\d+\.\d+\.\d+\.\d+)$/.test(who)) return toast('Write the range as 1.2.3.0/24 or 1.2.3.0-1.2.3.255.', 'err');
  if (type === 'ip' && !/^\d+\.\d+\.\d+\.\d+$/.test(who)) return toast('Write a full IP address, e.g. 1.2.3.4.', 'err');
  if (type === 'share' && !/^\d+$/.test(who)) return toast('Share must be a number of bytes.', 'err');
  const t = vmTime(len, $('#vmBanUnit').value);
  const cmd = `ban${type === 'nickip' ? '' : type}${t ? '_' + t : ''} ${who} ${reason}`.trim();
  if (!(await dialog({ title: `Ban ${who}?`, text: `${t ? 'For ' + len + ' ' + $('#vmBanUnit').selectedOptions[0].text : 'Permanently'}.${reason ? ' Reason: ' + reason : ''}`, ok: 'Ban', danger: true }))) return;
  if (await vmRun(cmd, { box: '#vmBanReply', ok: /Added new ban/i })) { $('#vmBanWho').value = ''; $('#vmBanReason').value = ''; vmLoadBans(); }
};
$('#vmBanRefresh').onclick = vmLoadBans;
$('#vmBanCount').onchange = vmLoadBans;
$('#vmBanFilter').oninput = vmRenderBans;
$('#vmTbInfo').onclick = () => { const w = $('#vmTbWho').value.trim(); if (!vmSpaceless(w)) return toast('Type a nick or IP address.', 'err'); vmRun(`infotempban ${w}`, { box: '#vmBanReply', quiet: true }); };
$('#vmTbDel').onclick = async () => {
  const w = $('#vmTbWho').value.trim(); if (!vmSpaceless(w)) return toast('Type a nick or IP address.', 'err');
  vmRun(`deltempban ${w}`, { box: '#vmBanReply', ok: /Removed temporary/i });
};
const VM_CLEAN = { banlist: 'every ban', tempbans: 'every temporary ban', unbanlist: 'the unban history', kicklist: 'the kick history', temprights: 'every temporary right and restriction', allban: 'all bans, unbans, kicks, temporary bans and chat gags' };
$$('[data-clean]').forEach((b) => (b.onclick = async () => {
  const k = b.dataset.clean;
  if (!(await dialog({ title: 'Clear list?', text: `This removes ${VM_CLEAN[k]} from the hub. It cannot be undone.`, ok: 'Clear', danger: true }))) return;
  if (await vmRun(`clean${k}`, { box: '#vmBanReply', ok: /has been cleaned/i }) && /ban/.test(k)) vmLoadBans();
}));

// ---------- User rights ----------
// !<right> <nick> [time]   undo: !un<right> <nick>. Default time 7 days.
const VM_RIGHTS = [
  ['nochat', 'Block main chat'], ['nopm', 'Block private messages'], ['nochats', 'Block main chat and PMs'], ['noctm', 'Block downloading (connections)'],
  ['nodl', 'Block downloading'], ['nosearch', 'Block search'], ['noinfo', 'Block changing their info'],
  ['noshare', 'Allow hiding their share'], ['maykick', 'Allow kicking others'], ['mayreg', 'Allow registering others'], ['mayopchat', 'Allow operator chat'],
  ['mayinfo', 'Allow changing info'], ['kvip', 'Make a VIP that may kick'], ['temprights', 'Clear all their temporary rights'],
];
$('#vmRtWhat').innerHTML = VM_RIGHTS.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('');
$('#vmRtDo').onclick = () => {
  const n = $('#vmRtNick').value.trim(); const len = $('#vmRtLen').value.trim();
  if (!vmSpaceless(n)) return toast('Type the nick, without spaces.', 'err');
  if (len && !/^[1-9]\d*$/.test(len)) return toast('How long must be a whole number, or empty for 7 days.', 'err');
  const t = vmTime(len, $('#vmRtUnit').value);
  vmRun(`${$('#vmRtWhat').value} ${n}${t ? ' ' + t : ''}`, { box: '#vmRtReply' });
};
$('#vmRtUndo').onclick = () => {
  const n = $('#vmRtNick').value.trim(); if (!vmSpaceless(n)) return toast('Type the nick, without spaces.', 'err');
  vmRun(`un${$('#vmRtWhat').value} ${n}`, { box: '#vmRtReply' });
};

// ---------- Find users ----------
$('#vmWhoGo').onclick = () => {
  const v = $('#vmWhoVal').value.trim(); if (!v) return toast('Type what to look for.', 'err');
  vmRun(`who${$('#vmWhoType').value} ${v}`, { box: '#vmWhoReply', quiet: true });
};
$('#vmWhoVal').onkeydown = (e) => { if (e.key === 'Enter') $('#vmWhoGo').click(); };

// ---------- shared list helpers (tListConsole: lst / add / mod / del, answers "Item successfully …") ----------
const VM_ITEM_OK = /Item successfully/i;
const vmRows = (text) => { const out = []; let body = false; for (const l of text.split(/\r?\n/)) { if (/^\t-{20,}/.test(l)) { body = true; continue; } if (body && l.startsWith('\t')) out.push(l.split('\t').map((x) => x.trim()).filter(Boolean)); } return out; };
const vmQuote = (v) => (/\s/.test(v) ? `"${v}"` : v);

// ---------- Connection types ----------
// row: name, "min - max", limit, ls ratio, description
state.vmCts = []; let vmCtEdit = null;
async function vmLoadCts() {
  const tb = $('#vmCts tbody'); tb.innerHTML = vmNone(6, 'Loading from the hub…');
  try {
    const r = await hub.command('lstconntype');
    if (!/\t-{20,}/.test(r)) throw new Error(r.trim() || 'The hub did not list its connection types.');
    state.vmCts = vmRows(r).filter((p) => p.length >= 4 && / - /.test(p[1])).map(([name, slots, lim, ls, ...d]) => { const [min, max] = slots.split(' - '); return { name, min, max, lim, ls, desc: d.join(' ') }; });
    tb.innerHTML = state.vmCts.map((c, i) => `<tr data-i="${i}"><td class="name">${esc(c.name)}</td><td>${esc(`${c.min === '0' ? 'any' : c.min} to ${c.max === '0' ? 'any' : c.max}`)}</td>
      <td>${esc(Number(c.lim) < 0 ? 'none' : c.lim)}</td><td>${esc(Number(c.ls) < 0 ? 'none' : c.ls)}</td><td class="muted">${esc(c.desc)}</td>
      <td class="actions-cell"><button class="ghost small" data-c="edit">Edit</button><button class="small danger" data-c="del">Delete</button></td></tr>`).join('') || vmNone(6, 'No connection types.');
  } catch (e) { tb.innerHTML = vmNone(6, 'Could not read the connection types.'); fail(e); }
}
function vmCtForm(c) {
  vmCtEdit = c ? c.name : null;
  $('#vmCtTitle').textContent = c ? `Change ${c.name}` : 'Add a connection type';
  $('#vmCtSave').textContent = c ? 'Save' : 'Add'; $('#vmCtCancel').classList.toggle('hidden', !c);
  $('#vmCtName').value = c ? c.name : ''; $('#vmCtName').disabled = !!c;
  $('#vmCtMin').value = c ? c.min : 0; $('#vmCtMax').value = c ? c.max : 0; $('#vmCtLim').value = c ? c.lim : -1; $('#vmCtLs').value = c ? c.ls : -1;
  $('#vmCtDesc').value = c && c.desc !== 'no description' ? c.desc : '';
}
$('#vmCtSave').onclick = async () => {
  const name = $('#vmCtName').value.trim(); const desc = $('#vmCtDesc').value.trim();
  const n = (id) => $(id).value.trim();
  if (!vmSpaceless(name) || name.length > 16) return toast('Type the connection type: no spaces, at most 16 letters.', 'err');
  if (![n('#vmCtMin'), n('#vmCtMax')].every((x) => /^\d+$/.test(x))) return toast('Slots must be whole numbers, 0 or more.', 'err');
  if (![n('#vmCtLim'), n('#vmCtLs')].every((x) => /^-?\d+(\.\d+)?$/.test(x))) return toast('Upload limits must be numbers (-1 = no limit).', 'err');
  if (/"/.test(desc)) return toast('The description cannot have " in it.', 'err');
  const cmd = `${vmCtEdit ? 'mod' : 'add'}conntype ${name}${desc ? ` -d "${desc}"` : ''} -s ${n('#vmCtMin')} -S ${n('#vmCtMax')} -l ${n('#vmCtLim')} -ls ${n('#vmCtLs')}`;
  if (await vmRun(cmd, { ok: VM_ITEM_OK })) { vmCtForm(null); vmLoadCts(); }
};
$('#vmCtCancel').onclick = () => vmCtForm(null);
$('#vmCtRefresh').onclick = vmLoadCts;
$('#vmCts').onclick = async (e) => {
  const b = e.target.closest('[data-c]'); if (!b) return; const c = state.vmCts[Number(b.closest('tr').dataset.i)];
  if (b.dataset.c === 'edit') return vmCtForm(c);
  if (!(await dialog({ title: `Delete ${c.name}?`, text: 'Users with this connection type then follow the "default" rules.', ok: 'Delete', danger: true }))) return;
  if (await vmRun(`delconntype ${c.name}`, { ok: VM_ITEM_OK })) vmLoadCts();
};

// ---------- Client rules ----------
// row: name, tag id, versions ("Any" | "Minimum: x" | "Maximum: x" | "x - y"), use ("Any" | x), Yes/No, On/Off
state.vmCls = []; let vmClEdit = null;
function vmVers(v) {
  if (/^Any$/i.test(v)) return ['-1', '-1'];
  let m = v.match(/^Minimum: ([\d.]+)/); if (m) return [m[1], '-1'];
  m = v.match(/^Maximum: ([\d.]+)/); if (m) return ['-1', m[1]];
  m = v.match(/^([\d.]+) - ([\d.]+)/); return m ? [m[1], m[2]] : ['-1', '-1'];
}
async function vmLoadCls() {
  const tb = $('#vmCls tbody'); tb.innerHTML = vmNone(7, 'Loading from the hub…');
  try {
    const r = await hub.command('lstclient');
    if (!/\t-{20,}/.test(r)) throw new Error(r.trim() || 'The hub did not list its client rules.');
    state.vmCls = vmRows(r).filter((p) => p.length === 6).map(([name, tag, vers, use, ban, on]) => { const [min, max] = vmVers(vers); return { name, tag, vers, min, max, use: /^Any$/i.test(use) ? '-1' : use, useText: use, ban: /^Yes$/i.test(ban), on: /^On$/i.test(on) }; });
    tb.innerHTML = state.vmCls.map((c, i) => `<tr data-i="${i}"><td class="name">${esc(c.name)}</td><td>${esc(c.tag)}</td><td>${esc(c.vers)}</td><td>${esc(c.useText)}</td>
      <td>${c.ban ? '<span class="danger-text">Yes</span>' : 'No'}</td><td>${c.on ? '<span class="on-badge">● on</span>' : '<span class="muted">off</span>'}</td>
      <td class="actions-cell"><button class="ghost small" data-c="edit">Edit</button><button class="ghost small" data-c="toggle">${c.on ? 'Turn off' : 'Turn on'}</button><button class="small danger" data-c="del">Delete</button></td></tr>`).join('') || vmNone(7, 'No client rules.');
  } catch (e) { tb.innerHTML = vmNone(7, 'Could not read the client rules.'); fail(e); }
}
function vmClForm(c) {
  vmClEdit = c ? c.name : null;
  $('#vmClTitle').textContent = c ? `Change ${c.name}` : 'Add a client rule';
  $('#vmClSave').textContent = c ? 'Save' : 'Add'; $('#vmClCancel').classList.toggle('hidden', !c);
  $('#vmClName').value = c ? c.name : ''; $('#vmClName').disabled = !!c; $('#vmClTag').value = c ? c.tag : '';
  $('#vmClBan').value = c && c.ban ? '1' : '0'; $('#vmClMin').value = c ? c.min : -1; $('#vmClMax').value = c ? c.max : -1; $('#vmClUse').value = c ? c.use : -1;
  $('#vmClOn').checked = c ? c.on : true;
}
const vmClArgs = (d) => `${vmQuote(d.name)} -t ${vmQuote(d.tag)} -b ${d.ban} -v ${d.min} -V ${d.max} -u ${d.use} -e ${d.on}`;
$('#vmClSave').onclick = async () => {
  const d = { name: $('#vmClName').value.trim(), tag: $('#vmClTag').value.trim(), ban: $('#vmClBan').value, min: $('#vmClMin').value.trim(), max: $('#vmClMax').value.trim(), use: $('#vmClUse').value.trim(), on: $('#vmClOn').checked ? 1 : 0 };
  if (!d.name || /"/.test(d.name)) return toast('Type the client name (no ").', 'err');
  if (!d.tag || /"/.test(d.tag)) return toast('Type the client ID from its tag (no ").', 'err');
  if (![d.min, d.max, d.use].every((x) => /^-?\d+(\.\d+)?$/.test(x))) return toast('Versions must be numbers (-1 = any).', 'err');
  if (await vmRun(`${vmClEdit ? 'mod' : 'add'}client ${vmClArgs(d)}`, { ok: VM_ITEM_OK })) { vmClForm(null); vmLoadCls(); }
};
$('#vmClCancel').onclick = () => vmClForm(null);
$('#vmClRefresh').onclick = vmLoadCls;
$('#vmCls').onclick = async (e) => {
  const b = e.target.closest('[data-c]'); if (!b) return; const c = state.vmCls[Number(b.closest('tr').dataset.i)];
  if (b.dataset.c === 'edit') return vmClForm(c);
  if (b.dataset.c === 'toggle') { if (await vmRun(`modclient ${vmClArgs({ ...c, ban: c.ban ? 1 : 0, on: c.on ? 0 : 1 })}`, { ok: VM_ITEM_OK })) vmLoadCls(); return; }
  if (!(await dialog({ title: `Delete ${c.name}?`, text: 'The rule is removed from the hub.', ok: 'Delete', danger: true }))) return;
  if (await vmRun(`delclient ${vmQuote(c.name)}`, { ok: VM_ITEM_OK })) vmLoadCls();
};

// ---------- Plugins (Plugman) ----------
// !lstplug: " [*] Name: <nick> [On|Off] [Automated|Manual]", " [*] Path: …", " [*] Description: …", " [*] Last error: …"
state.vmPls = []; let vmPlEdit = null;
async function vmLoadPls() {
  const tb = $('#vmPls tbody'); tb.innerHTML = vmNone(5, 'Loading from the hub…');
  try {
    const r = await hub.command('lstplug');
    if (VM_ERR.test(r) && !/Name: /.test(r)) throw new Error(r.trim());
    const out = [];
    for (const l of r.split(/\r?\n/)) {
      let m = l.match(/^\s*\[\*\] Name: (\S+) \[(On|Off)\] \[(Automated|Manual)\]/);
      if (m) { out.push({ name: m[1], on: m[2] === 'On', auto: m[3] === 'Automated', path: '', desc: '', err: '' }); continue; }
      const cur = out[out.length - 1]; if (!cur) continue;
      if ((m = l.match(/^\s*\[\*\] Path: (.*)$/))) cur.path = m[1].trim();
      else if ((m = l.match(/^\s*\[\*\] Description: (.*)$/))) cur.desc = m[1].trim();
      else if ((m = l.match(/^\s*\[\*\] Last error: (.*)$/))) cur.err = m[1].trim();
    }
    state.vmPls = out;
    tb.innerHTML = out.map((p, i) => `<tr data-i="${i}"><td><b>${esc(p.name)}</b>${p.desc ? `<div class="muted">${esc(p.desc)}</div>` : ''}${p.err ? `<div class="danger-text">${esc(p.err)}</div>` : ''}</td>
      <td>${p.on ? '<span class="on-badge">● loaded</span>' : '<span class="muted">not loaded</span>'}</td><td>${p.auto ? 'When the hub starts' : 'By hand'}</td><td class="muted">${esc(p.path)}</td>
      <td class="actions-cell">${p.on ? '<button class="ghost small" data-p="replug">Reload</button><button class="ghost small" data-p="offplug">Unload</button>' : '<button class="ghost small" data-p="onplug">Load</button>'}<button class="ghost small" data-p="edit">Edit</button><button class="small danger" data-p="delplug">Delete</button></td></tr>`).join('') || vmNone(5, 'No plugins registered.');
  } catch (e) { tb.innerHTML = vmNone(5, 'Could not read the plugins.'); fail(e); }
}
function vmPlForm(p) {
  vmPlEdit = p ? p.name : null;
  $('#vmPlTitle').textContent = p ? `Change ${p.name}` : 'Add a plugin';
  $('#vmPlSave').textContent = p ? 'Save' : 'Add'; $('#vmPlCancel').classList.toggle('hidden', !p);
  $('#vmPlName').value = p ? p.name : ''; $('#vmPlName').disabled = !!p; $('#vmPlPath').value = p ? p.path : ''; $('#vmPlDesc').value = p ? p.desc : ''; $('#vmPlAuto').checked = p ? p.auto : true;
}
$('#vmPlSave').onclick = async () => {
  const name = $('#vmPlName').value.trim(); const path = $('#vmPlPath').value.trim(); const desc = $('#vmPlDesc').value.trim();
  if (!vmSpaceless(name)) return toast('Type a short name, without spaces.', 'err');
  if (!path || /"/.test(path) || /"/.test(desc)) return toast('Type the plugin file (no ").', 'err');
  const cmd = `${vmPlEdit ? 'mod' : 'add'}plug ${name} -p "${path}"${desc ? ` -d "${desc}"` : ''} -a ${$('#vmPlAuto').checked ? 1 : 0}`;
  if (await vmRun(cmd, { ok: VM_ITEM_OK })) { vmPlForm(null); vmLoadPls(); }
};
$('#vmPlCancel').onclick = () => vmPlForm(null);
$('#vmPlRefresh').onclick = vmLoadPls;
$('#vmPlCalls').onclick = () => vmRun('plugcalls', { box: '#vmPlReply', quiet: true, ok: /Plugin callbacks/i });
$('#vmPls').onclick = async (e) => {
  const b = e.target.closest('[data-p]'); if (!b) return; const p = state.vmPls[Number(b.closest('tr').dataset.i)]; const a = b.dataset.p;
  if (a === 'edit') return vmPlForm(p);
  if (a === 'offplug' && !(await dialog({ title: `Unload ${p.name}?`, text: 'Everything this plugin does stops until it is loaded again.', ok: 'Unload', danger: true }))) return;
  if (a === 'delplug' && !(await dialog({ title: `Delete ${p.name}?`, text: 'It is taken off the plugin list. The file stays on the hub\'s PC.', ok: 'Delete', danger: true }))) return;
  const ok = { onplug: /Plugin loaded/i, offplug: /Plugin unloaded/i, replug: /Plugin reloaded/i, delplug: VM_ITEM_OK }[a];
  if (await vmRun(`${a} ${p.name}`, { box: '#vmPlReply', ok })) vmLoadPls();
};

// ---------- Lua plugin (on the Scripts page) ----------
$('#vmLuaErr').innerHTML = CLASSES.filter(([v]) => v >= 0).map(([v, l]) => `<option value="${v}">${esc(l)} (${v})</option>`).join('');
async function vmLoadLua() {
  try {
    const l = await hub.command('lualog'); const m = l.match(/Current log level: (\d+)/); if (m) $('#vmLuaLog').value = m[1];
    const e = await hub.command('luaerr'); const n = e.match(/Current error class: (\d+)/); if (n) $('#vmLuaErr').value = n[1];
  } catch (err) { /* the Scripts list shows connection problems */ }
}
$('#vmLuaInfo').onclick = () => vmRun('luainfo', { box: '#vmLuaReply', quiet: true });
$('#vmLuaVersion').onclick = () => vmRun('luaversion', { box: '#vmLuaReply', quiet: true });
$('#vmLuaLogSet').onclick = () => { const v = $('#vmLuaLog').value.trim(); if (!/^\d+$/.test(v)) return toast('Log level must be a whole number.', 'err'); vmRun(`lualog ${v}`, { box: '#vmLuaReply', ok: /Updated configuration pi_lua\.log_level/i }); };
$('#vmLuaErrSet').onclick = () => vmRun(`luaerr ${$('#vmLuaErr').value}`, { box: '#vmLuaReply', ok: /Updated configuration pi_lua\.err_class/i });

// ---------- Hub tools ----------
$('#vmInfoBtns').onclick = (e) => { const b = e.target.closest('[data-info]'); if (b) vmRun(b.dataset.info, { box: '#vmToolsReply', quiet: true }); };
$('#vmUserLimit').onclick = async () => {
  const v = await dialog({ title: 'Change user limit for a while', text: 'The hub moves its user limit to this number step by step over the time given, then keeps it until it is reloaded or restarted.', fields: [{ label: 'Most users', placeholder: 'e.g. 500' }, { label: 'Over how many minutes', value: '60' }], ok: 'Change' });
  if (!v) return;
  if (!/^\d+$/.test(v[0].trim()) || !/^[1-9]\d*$/.test(v[1].trim())) return toast('Both must be whole numbers.', 'err');
  vmRun(`userlimit ${v[0].trim()} ${v[1].trim()}`, { box: '#vmToolsReply', ok: /Updating max_users/i });
};
$('#vmHideMe').onclick = async () => {
  const v = await dialog({ title: 'Hide my kicks', text: 'Users of this class and below will not see your kicks.', fields: [{ label: 'Up to class', options: CLASSES.filter(([c]) => c >= 0).map(([c, l]) => [String(c), `${l} (${c})`]) }], ok: 'Hide' });
  if (v) vmRun(`hideme ${v[0]}`, { box: '#vmToolsReply', ok: /now hidden/i });
};
$('#vmCcBc').onclick = async () => {
  const v = await dialog({ title: 'Message by country', fields: [{ label: 'Countries, e.g. :US:GB:' }, { label: 'Message', multiline: true }], ok: 'Send' });
  if (!v) return;
  const cc = v[0].trim().toUpperCase(); if (!/^:?([A-Z]{2}:)+$|^[A-Z]{2}$/.test(cc)) return toast('Write countries as :US:GB:', 'err');
  if (!v[1].trim()) return toast('Type a message.', 'err');
  vmRun(`ccbroadcast ${cc} ${v[1].trim()}`, { box: '#vmToolsReply', ok: /Message delivered/i });
};
$('#vmUpdate').onclick = () => vmRun('update', { box: '#vmToolsReply', quiet: true });
$('#vmGeoip').onclick = async () => { if (await dialog({ title: 'Update GeoIP database?', text: 'The hub downloads the newest country and city database.', ok: 'Update' })) vmRun('geoipupdate', { box: '#vmToolsReply', quiet: true }); };
$('#vmQuit').onclick = async () => {
  if (!(await dialog({ title: 'Stop the hub?', text: 'The hub shuts down and everyone, including you, is disconnected. It does NOT start again by itself: it has to be started on the hub\'s PC.', ok: 'Stop hub', danger: true }))) return;
  vmRun('quit', { box: '#vmToolsReply', quiet: true });
};

// ---------- More actions for an online user (Users page) ----------
async function vmUserMore(nick) {
  const acts = [
    ['getip', 'Show IP'], ['gethost', 'Show host'], ['drop', 'Drop (disconnect, no ban)'], ['class', 'Change class for now'], ['protect', 'Protect from kicks for now'],
    ['hidekick', 'Hide their kicks'], ['unhidekick', 'Show their kicks again'], ['vipgag', 'Gag (VIP gag)'], ['vipungag', 'Ungag'], ['rights', 'User rights…'], ['find', 'Find users on the same IP'],
  ];
  const v = await dialog({ title: nick, fields: [{ label: 'Action', options: acts }], ok: 'Next' });
  if (!v) return;
  const a = v[0];
  if (a === 'rights') { go('vhrights'); $('#vmRtNick').value = nick; return; }
  if (a === 'find') { const r = await vmRun(`getip ${nick}`, { quiet: true }); const ip = r && r.match(/IP: (\d+\.\d+\.\d+\.\d+)/); if (!ip) return; go('vhwho'); $('#vmWhoType').value = 'ip'; $('#vmWhoVal').value = ip[1]; return $('#vmWhoGo').click(); }
  if (a === 'getip' || a === 'gethost') { const r = await vmRun(`${a} ${nick}`, { quiet: true }); if (r) dialog({ title: nick, text: r }); return; }
  if (a === 'drop' || a === 'vipgag') {
    const w = await dialog({ title: `${a === 'drop' ? 'Drop' : 'Gag'} ${nick}`, fields: [{ label: 'Reason', value: '' }], ok: a === 'drop' ? 'Drop' : 'Gag', danger: true });
    if (w) vmRun(`${a} ${nick} ${w[0].trim()}`.trim());
    return;
  }
  if (a === 'class' || a === 'protect') {
    const w = await dialog({ title: a === 'class' ? `Class for ${nick} until they leave` : `Protect ${nick} from kicks by`, fields: [{ label: a === 'class' ? 'New class' : 'This class and below', options: CLASSES.filter(([c]) => c >= 0 && c <= 5).map(([c, l]) => [String(c), `${l} (${c})`]) }], ok: 'Apply' });
    if (w) vmRun(`${a} ${nick} ${w[0]}`);
    return;
  }
  vmRun(`${a} ${nick}`);
}

// ---------- More for a registered user (Registered users page) ----------
// [field, label, label in !reginfo (null = not shown there), yes/no]
const VM_REGFIELDS = [
  ['note_op', 'Operator note', 'Operator note'], ['note_usr', 'User note', 'User note'], ['email', 'E-mail', null],
  ['auth_ip', 'Only allow login from this IP', 'Authorization IP'], ['alternate_ip', 'Alternate IP', 'Alternate IP'], ['fake_ip', 'IP shown to others', 'Fake IP'],
  ['hide_share', 'Hide their share', 'Hide share', true], ['hide_chat', 'Hide main chat from them', 'Hide chat', true], ['hide_kick', 'Hide their kicks', 'Hide kicks', true],
  ['hide_keys', 'Hide their operator key', 'Hide key', true], ['show_keys', 'Show operator key below operator class', 'Show key', true], ['hide_ctmmsg', 'Hide connection messages', 'Hide messages', true],
];
async function vmRegMore(nick) {
  const v = await dialog({ title: nick, fields: [{ label: 'Change', options: [['protect', 'Protect from kicks by a class'], ['hidekick', 'Hide their kicks from a class'], ...VM_REGFIELDS.map(([k, l]) => [k, l])] }], ok: 'Next' });
  if (!v) return;
  const k = v[0];
  if (k === 'protect' || k === 'hidekick') {
    const w = await dialog({ title: k === 'protect' ? `Protect ${nick} from kicks by` : `Hide ${nick}'s kicks from`, fields: [{ label: 'This class and below', options: CLASSES.filter(([c]) => c >= 0).map(([c, l]) => [String(c), `${l} (${c})`]) }], ok: 'Save' });
    if (w) vmRun(`reg${k} ${nick} ${w[0]}`);
    return;
  }
  const [, label, shown, yesno] = VM_REGFIELDS.find((x) => x[0] === k);
  let cur = '';
  if (shown) {
    try { const r = await hub.command(`reginfo ${nick}`); const m = r.match(new RegExp(`\\[\\*\\] ${shown}: (.*)`)); if (m && m[1].trim() !== 'Not set') cur = m[1].trim(); } catch (e) { /* shown empty */ }
  }
  const field = yesno ? { label, options: cur === 'Yes' ? [['1', 'Yes'], ['0', 'No']] : [['0', 'No'], ['1', 'Yes']] } : { label, value: cur };
  const w = await dialog({ title: `${label}: ${nick}`, fields: [field], ok: 'Save' });
  if (!w) return;
  const val = w[0].trim();
  if (!val || /[\r\n]/.test(val)) return toast('Type a value on one line.', 'err');
  if (await vmRun(`regset ${nick} ${k} ${val}`) && shown) {
    const r = await hub.command(`reginfo ${nick}`); const m = r.match(new RegExp(`\\[\\*\\] ${shown}: (.*)`));
    const now = m ? m[1].trim() : ''; const want = yesno ? (val === '1' ? 'Yes' : 'No') : val;
    if (now !== want) toast(`The hub did not change ${label.toLowerCase()} (it shows: ${now || 'nothing'}).`, 'err');
  }
}
$('#regTable').addEventListener('click', (e) => { const b = e.target.closest('[data-vr]'); if (b) vmRegMore(b.closest('tr').dataset.nick); });
