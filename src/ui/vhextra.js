/* global hub, $, $$, esc, state, toast, fail, dialog */
// Verlihub pages: Scripts (Lua plugin), Script settings (!gv / !set [file]) and Redirects (!lstredirect and so on).

const vxNone = (cols, text) => `<tr><td colspan="${cols}" class="muted">${esc(text)}</td></tr>`;
const vxRights = (r) => /no rights to do this|unknown command/i.test(r) ? r.trim() : null;

function vxGo(page) {
  if (page === 'vhscripts') vxLoadScripts();
  if (page === 'vhscriptcfg') vxLoadCfg();
  if (page === 'vhredir') vxLoadRedirs();
}

// ---------- Scripts ----------
// !luafiles lists the .lua files in the scripts folder; !lualist lists the scripts running now, with full path and memory.
async function vxLoadScripts() {
  const tb = $('#vxScripts tbody');
  tb.innerHTML = vxNone(4, 'Loading from the hub…'); $('#vxScriptsMsg').textContent = '';
  try {
    const list = await hub.command('lualist');
    const no = vxRights(list); if (no || !/Loaded Lua scripts/i.test(list)) throw new Error(no || list.trim() || 'The hub did not list its scripts.');
    const files = await hub.command('luafiles');
    const dirM = files.match(/Lua scripts found in: (.+)/i);
    const dir = dirM ? dirM[1].trim() : '';
    const running = [...list.split(/Loaded Lua scripts:?/i)[1].matchAll(/^\t(\d+)\t([^\t\r\n]+)\t+([^\t\r\n]*)$/gm)].map(([, , path, mem]) => ({ path: path.trim(), mem: mem.trim() }));
    const rows = new Map();
    if (dirM) for (const [, , name] of files.split(/Lua scripts found in:/i)[1].matchAll(/^\t(\d+)\t([^\t\r\n]+\.lua)\s*$/gm)) rows.set(dir + name.trim(), { name: name.trim(), path: dir + name.trim(), on: false, mem: '' });
    for (const r of running) rows.set(r.path, { name: r.path.startsWith(dir) && dir ? r.path.slice(dir.length) : r.path, path: r.path, on: true, mem: r.mem });
    const all = [...rows.values()].sort((a, b) => (b.on - a.on) || a.name.localeCompare(b.name));
    $('#vxScriptsMsg').textContent = dir ? `Scripts folder: ${dir}` : '';
    tb.innerHTML = all.map((s) => `<tr data-path="${esc(s.path)}"><td><b>${esc(s.name)}</b></td><td>${s.on ? '<span class="on-badge">● running</span>' : '<span class="muted">stopped</span>'}</td><td class="muted">${esc(s.mem)}</td><td class="actions-cell">${s.on
      ? '<button class="ghost small" data-s="luareload">Restart</button><button class="small danger" data-s="luaunload">Stop</button>'
      : '<button class="ghost small" data-s="luaload">Start</button>'}</td></tr>`).join('') || vxNone(4, 'The hub has no Lua scripts.');
  } catch (e) { tb.innerHTML = vxNone(4, 'Could not read the scripts.'); fail(e); }
}
async function vxScriptDo(cmd, path) {
  const name = path.split('/').pop();
  if (cmd === 'luaunload' && !(await dialog({ title: `Stop ${name}?`, text: 'The script stops at once. If it is a bot, the bot leaves the hub. The hub starts every script in its scripts folder again when the hub itself restarts.', ok: 'Stop script', danger: true }))) return;
  try {
    const r = (await hub.command(`${cmd} ${path}`)).trim();
    const ok = cmd === 'luaunload' ? /Script stopped/i.test(r) : /Script is now loaded/i.test(r);
    $('#dashReply').textContent = r;
    if (!ok) throw new Error(r || 'The hub did not answer.');
    toast(r, 'ok');
  } catch (e) { fail(e); }
  vxLoadScripts();
}
$('#vxScriptsRefresh').onclick = () => vxLoadScripts();
$('#vxScripts').onclick = (e) => { const c = e.target.dataset.s; if (c) vxScriptDo(c, e.target.closest('tr').dataset.path); };
$('#vxScriptStart').onclick = () => {
  const n = $('#vxScript').value.trim();
  if (!n || /\s/.test(n)) return toast('Type the script file name, without spaces.', 'err');
  vxScriptDo('luaload', n).then(() => { $('#vxScript').value = ''; });
};
$('#vxScript').onkeydown = (e) => { if (e.key === 'Enter') $('#vxScriptStart').click(); };

// ---------- Script settings ----------
// !gv * lists every saved setting as " [*] file.name = value". The hub's own settings (file "config") are on Hub settings.
const vxSplit = (full) => { const i = full.lastIndexOf('.'); return i > 0 ? [full.slice(0, i), full.slice(i + 1)] : [null, full]; };
async function vxHubConfigName() {
  const r = await hub.command('gc');
  const m = r.match(/Configuration(?: file)?: (\S+)/i);
  return m ? m[1] : 'config';
}
async function vxReadCfg(mask) {
  const r = await hub.command('gv ' + mask);
  const no = vxRights(r); if (no) throw new Error(no);
  if (/didn't return any results/i.test(r)) return [];
  if (!/Configuration filter results/i.test(r)) throw new Error(r.trim() || 'The hub did not answer.');
  return [...r.matchAll(/^\s*\[\*\]\s+(\S+) = ?(.*)$/gm)].map(([, full, value]) => { const [file, name] = vxSplit(full); return { file, name, value: value.replace(/\r$/, '') }; }).filter((x) => x.file);
}
async function vxLoadCfg() {
  $('#vxCfg').innerHTML = '<p class="muted">Loading from the hub…</p>'; $('#vxCfgMsg').textContent = '';
  try {
    const conf = await vxHubConfigName();
    state.vxCfg = (await vxReadCfg('*')).filter((x) => x.file !== conf);
    vxRenderCfg();
  } catch (e) { state.vxCfg = null; $('#vxCfg').innerHTML = '<p class="muted">Could not read the settings.</p>'; fail(e); }
}
function vxRenderCfg() {
  if (!state.vxCfg) return;
  const f = $('#vxCfgFilter').value.trim().toLowerCase();
  const list = state.vxCfg.filter((x) => !f || `${x.file}.${x.name} ${x.value}`.toLowerCase().includes(f));
  const files = [...new Set(list.map((x) => x.file))].sort();
  $('#vxCfg').innerHTML = files.map((file) => `<h2>${esc(file)}</h2><table class="table"><tbody>${list.filter((x) => x.file === file).sort((a, b) => a.name.localeCompare(b.name)).map((x) =>
    `<tr data-file="${esc(x.file)}" data-name="${esc(x.name)}"><td class="name">${esc(x.name)}</td><td><input value="${esc(x.value)}"></td><td class="actions-cell"><button class="small">Set</button></td></tr>`).join('')}</tbody></table>`).join('')
    || `<p class="muted">${state.vxCfg.length ? 'Nothing matches that search.' : 'No script or plugin has saved any settings on this hub.'}</p>`;
}
$('#vxCfgFilter').oninput = vxRenderCfg;
$('#vxCfgRefresh').onclick = () => vxLoadCfg();
$('#vxCfg').addEventListener('click', async (e) => {
  if (e.target.tagName !== 'BUTTON') return;
  const tr = e.target.closest('tr'); const { file, name } = tr.dataset; const value = $('input', tr).value;
  if (/[\r\n]/.test(value)) return toast('A setting must be one line.', 'err');
  e.target.disabled = true; e.target.textContent = 'Saving…';
  try {
    const r = (await hub.command(`set [${file}] ${name} ${value}`)).trim();
    const now = (await vxReadCfg(`${file}.${name}`)).find((x) => x.file === file && x.name === name);
    if (!/^Updated configuration/i.test(r) || !now || now.value.trim() !== value.trim()) throw new Error(`The hub did not change ${file}.${name}.\nHub replied: ${r.slice(0, 300)}`);
    toast(r, 'ok');
  } catch (err) { fail(err); }
  vxLoadCfg();
});
$('#vxCfg').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') $('button', e.target.closest('tr')).click(); });

// ---------- Redirects ----------
const VX_FLAGS = [[1, 'Banned or kicked', 'ban'], [2, 'Hub is full', 'full'], [4, 'Share too small or too big', 'share'], [8, 'Wrong or missing tag', 'tag'],
  [16, 'Wrong password', 'pass'], [32, 'Invalid key', 'key'], [64, 'Hub is busy', 'busy'], [128, 'Reconnecting too fast', 'reconn'],
  [256, 'Bad or taken nick', 'nick'], [512, 'Clone (same share from another user)', 'clone'], [1024, 'Same user connecting twice', 'self']];
const VX_SECURE = { 2: 'Any', 1: 'Encrypted only', 0: 'Not encrypted only' };
$('#vxRdFlags').innerHTML = VX_FLAGS.map(([v, l]) => `<label class="check"><input type="checkbox" value="${v}"> ${esc(l)}</label>`).join('');

// One row of !lstredirect: Hits, Start, Stop, URL, On/Off, types=flag, Country/Any, Any/Yes/No, "N GB".
function vxParseRedirs(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const p = line.split('\t').map((x) => x.trim()).filter(Boolean);
    if (p.length < 9 || !/^\d+$/.test(p[0]) || !/^\d\d:\d\d$/.test(p[1])) continue;
    const flag = Number((p[5].match(/=(\d+)$/) || [])[1] || 0);
    out.push({ hits: Number(p[0]), start: parseInt(p[1], 10), stop: parseInt(p[2], 10), addr: p[3], on: !/^off$/i.test(p[4]), flag,
      country: /^any$/i.test(p[6]) ? '' : p[6], secure: /^yes$/i.test(p[7]) ? 1 : /^no$/i.test(p[7]) ? 0 : 2, share: parseInt(p[8], 10) || 0 });
  }
  return out;
}
const vxWhen = (flag) => (flag ? VX_FLAGS.filter(([v]) => flag & v).map(([, l]) => l).join(', ') : 'Any reason');
async function vxLoadRedirs() {
  const tb = $('#vxRedirs tbody');
  tb.innerHTML = vxNone(9, 'Loading from the hub…'); $('#vxRdMsg').textContent = '';
  vxLoadTls();
  try {
    const r = await hub.command('lstredirect');
    const no = vxRights(r); if (no || !/Hits/.test(r)) throw new Error(no || r.trim() || 'The hub did not list its redirects.');
    state.vxRedirs = vxParseRedirs(r);
    tb.innerHTML = state.vxRedirs.map((d, i) => `<tr data-i="${i}"><td><b>${esc(d.addr)}</b></td><td>${esc(vxWhen(d.flag))}</td>
      <td>${d.start === d.stop ? 'All day' : `${String(d.start).padStart(2, '0')}:00–${String(d.stop).padStart(2, '0')}:59`}</td><td>${esc(d.country || 'All')}</td>
      <td>${esc(VX_SECURE[d.secure])}</td><td>${d.share ? d.share + ' GB' : 'Any'}</td><td class="muted">${d.hits}</td>
      <td>${d.on ? '<span class="on-badge">● on</span>' : '<span class="muted">off</span>'}</td>
      <td class="actions-cell"><button class="ghost small" data-r="edit">Edit</button><button class="ghost small" data-r="toggle">${d.on ? 'Turn off' : 'Turn on'}</button><button class="small danger" data-r="del">Delete</button></td></tr>`).join('')
      || vxNone(9, 'No redirects yet. Add one above.');
  } catch (e) { state.vxRedirs = []; tb.innerHTML = vxNone(9, 'Could not read the redirects.'); fail(e); }
}
async function vxLoadTls() {
  try {
    state.config = await hub.config();
    const c = state.config.find((x) => x.name === 'not_tls_redirect');
    $('#vxTlsCard').classList.toggle('hidden', !c);
    if (c) $('#vxTlsRedir').value = c.value;
  } catch { $('#vxTlsCard').classList.add('hidden'); }
}
$('#vxTlsSet').onclick = async () => {
  const v = $('#vxTlsRedir').value.trim();
  if (/\s/.test(v)) return toast('Enter the address without spaces.', 'err');
  try { toast(await hub.set('not_tls_redirect', v), 'ok'); } catch (e) { fail(e); }
  vxLoadTls();
};

function vxFormRead() {
  const addr = $('#vxRdAddr').value.trim();
  const int = (id, lo, hi, what) => { const v = $(id).value.trim(); const n = Number(v === '' ? 0 : v); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(what); return n; };
  if (!addr || /[\s|$]/.test(addr)) throw new Error('Enter the address to send them to, without spaces.');
  const start = int('#vxRdStart', 0, 23, 'From hour must be a whole number from 0 to 23.');
  const stop = int('#vxRdStop', 0, 23, 'To hour must be a whole number from 0 to 23.');
  if (start > stop) throw new Error('From hour must be lower than To hour. Make them the same for all day.');
  const share = int('#vxRdShare', 0, 2147483647, 'Minimum share must be a whole number of GB, 0 or more.');
  const country = $('#vxRdCountry').value.trim().toUpperCase();
  if (!/^[A-Z:]*$/.test(country)) throw new Error('Countries are two-letter codes between colons, e.g. :US:GB:');
  const flag = $$('#vxRdFlags input:checked').reduce((s, el) => s + Number(el.value), 0);
  return { addr, start, stop, share, country, flag, secure: Number($('#vxRdSecure').value), on: $('#vxRdOn').checked };
}
// Every value is sent, so a change always replaces the whole redirect. An empty country is sent last as "-c" on its own.
const vxRdArgs = (d) => `${d.addr} -f ${d.flag} -a ${d.start} -z ${d.stop} -s ${d.secure} -g ${d.share} -e ${d.on ? 1 : 0} -c${d.country ? ' ' + d.country : ''}`;
function vxFormFill(d) {
  state.vxEdit = d || null;
  $('#vxRdAddr').value = d ? d.addr : ''; $('#vxRdAddr').disabled = !!d;
  $('#vxRdStart').value = d ? d.start : 0; $('#vxRdStop').value = d ? d.stop : 0; $('#vxRdShare').value = d ? d.share : 0;
  $('#vxRdCountry').value = d ? d.country : ''; $('#vxRdSecure').value = String(d ? d.secure : 2); $('#vxRdOn').checked = d ? d.on : true;
  $$('#vxRdFlags input').forEach((el) => { el.checked = !!d && !!(d.flag & Number(el.value)); });
  $('#vxRdTitle').textContent = d ? `Change redirect to ${d.addr}` : 'Add redirect';
  $('#vxRdSave').textContent = d ? 'Save changes' : 'Add redirect';
  $('#vxRdCancel').classList.toggle('hidden', !d);
}
async function vxRdSend(cmd, d, okText) {
  const r = (await hub.command(`${cmd}redirect ${cmd === 'del' ? d.addr : vxRdArgs(d)}`)).trim();
  $('#dashReply').textContent = r;
  if (!/^Item successfully/i.test(r)) throw new Error(r || 'The hub did not answer.');
  toast(okText, 'ok');
}
$('#vxRdSave').onclick = async () => {
  let d; try { d = vxFormRead(); } catch (e) { return toast(e.message, 'err'); }
  const editing = !!state.vxEdit;
  try {
    await vxRdSend(editing ? 'mod' : 'add', d, editing ? `Redirect to ${d.addr} changed` : `Redirect to ${d.addr} added`);
    vxFormFill(null);
  } catch (e) { fail(e); }
  vxLoadRedirs();
};
$('#vxRdCancel').onclick = () => vxFormFill(null);
$('#vxRdRefresh').onclick = () => vxLoadRedirs();
$('#vxRedirs').onclick = async (e) => {
  const what = e.target.dataset.r; if (!what) return;
  const d = state.vxRedirs[Number(e.target.closest('tr').dataset.i)];
  if (what === 'edit') { vxFormFill(d); $('#vxRdTitle').scrollIntoView({ block: 'center' }); return; }
  try {
    if (what === 'toggle') await vxRdSend('mod', { ...d, on: !d.on }, `Redirect to ${d.addr} turned ${d.on ? 'off' : 'on'}`);
    if (what === 'del') {
      if (!(await dialog({ title: 'Delete this redirect?', text: `The hub stops sending people to ${d.addr}.`, ok: 'Delete', danger: true }))) return;
      await vxRdSend('del', d, `Redirect to ${d.addr} deleted`);
      if (state.vxEdit && state.vxEdit.addr === d.addr) vxFormFill(null);
    }
  } catch (err) { fail(err); }
  vxLoadRedirs();
};
