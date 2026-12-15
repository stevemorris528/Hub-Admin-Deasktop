/* global hub, $, esc, toast, fail, dialog, uhRun */
// uHub "Hub settings": edits the hub's uhub.conf (and the plugins file and text files it names) on this PC,
// then sends !reload. The file picked is remembered per hub.

const ucKey = () => 'uhconf:' + ($('#connHub').dataset.addr || '');
let uc = null; // { file, values, options, plugins }
const ucEdits = new Map(); // name -> new value, or null to take the line out (back to default)

const UC_GROUPS = [
  ['Hub', /^(hub_|server_|max_users|registered_users_only|obsolete_clients|chat_|low_bandwidth|redirect_addr|show_banner|show_banner_sys_info|hub_address|register_)/],
  ['Limits', /^(limit_|max_|min_)/], ['Flood control', /^flood_/], ['TLS', /^tls_/], ['Files and plugins', /^(file_|plugin_)/], ['Messages', /^msg_/],
];
const ucGroup = (n) => (UC_GROUPS.find(([, re]) => re.test(n)) || ['Other'])[0];
const ucNow = (o) => (ucEdits.has(o.name) ? ucEdits.get(o.name) : uc.values[o.name]);

async function ucGo() {
  const f = localStorage.getItem(ucKey());
  if (!f) { $('#ucFile').value = ''; uc = null; ucRender(); return; }
  $('#ucFile').value = f; await ucLoad(f);
}
async function ucLoad(f) {
  try { uc = await hub.uconfRead(f); ucEdits.clear(); localStorage.setItem(ucKey(), uc.file); $('#ucFile').value = uc.file; } catch (e) { uc = null; fail(e); }
  ucRender();
}
$('#ucPick').onclick = async () => { const f = await hub.uconfPick(); if (f) ucLoad(f); };
$('#ucRefresh').onclick = () => { if ($('#ucFile').value) ucLoad($('#ucFile').value); };
$('#ucFilter').oninput = () => ucRender();
$('#ucOnlySet').onchange = () => ucRender();

function ucInput(o) {
  const v = ucNow(o); const set = v !== undefined && v !== null;
  const shown = set ? v : o.def;
  if (o.type === 'boolean') {
    const on = ['1', 'yes', 'true', 'on'].includes(String(shown).toLowerCase());
    return `<select data-k="${o.name}"><option value="1" ${on ? 'selected' : ''}>on</option><option value="0" ${on ? '' : 'selected'}>off</option></select>`;
  }
  if (o.type === 'int') return `<input type="number" step="1" data-k="${o.name}" value="${esc(shown)}"${o.min !== undefined ? ` min="${o.min}"` : ''}${o.max !== undefined ? ` max="${o.max}"` : ''}>`;
  return `<input data-k="${o.name}" value="${esc(shown)}">`;
}
function ucRender() {
  $('#ucSave').disabled = $('#ucSaveOnly').disabled = !uc || !ucEdits.size;
  $('#ucDirty').textContent = ucEdits.size ? `${ucEdits.size} not saved yet` : '';
  if (!uc) { $('#ucList').innerHTML = '<p class="muted">Pick the hub\'s uhub.conf to see its settings.</p>'; $('#ucPlugins').innerHTML = ''; $('#ucFiles').innerHTML = ''; $('#ucMsg').textContent = ''; return; }
  const f = $('#ucFilter').value.toLowerCase(); const only = $('#ucOnlySet').checked;
  const shown = uc.options.filter((o) => (!only || o.name in uc.values || ucEdits.has(o.name)) && (!f || `${o.name} ${o.short} ${o.desc} ${uc.values[o.name] || ''}`.toLowerCase().includes(f)));
  $('#ucMsg').textContent = `${shown.length} of ${uc.options.length} settings · ${Object.keys(uc.values).length} set in the file`;
  const groups = [...new Set(shown.map((o) => ucGroup(o.name)))];
  $('#ucList').innerHTML = groups.map((g) => `<h2>${esc(g)}</h2><table class="table"><tbody>${shown.filter((o) => ucGroup(o.name) === g).map((o) => {
    const inFile = ucEdits.has(o.name) ? ucEdits.get(o.name) !== null : o.name in uc.values;
    return `<tr data-name="${o.name}"><td><b>${esc(o.name)}</b>${ucEdits.has(o.name) ? ' <span class="on-badge">changed</span>' : ''}<div class="muted">${esc(o.short)}</div>${o.desc && o.desc !== o.short ? `<div class="muted small" title="${esc(o.desc)}">${esc(o.desc.slice(0, 160))}${o.desc.length > 160 ? '…' : ''}</div>` : ''}</td>
      <td>${ucInput(o)}<div class="muted small">${inFile ? 'set in the file' : 'default'}${o.def !== '' ? ` · default ${esc(o.def)}` : ''}</div></td>
      <td class="actions-cell">${inFile ? '<button class="ghost small" data-uc="default">Use default</button>' : ''}</td></tr>`;
  }).join('')}</tbody></table>`).join('') || '<p class="muted">No setting matches.</p>';
  ucRenderPlugins(); ucRenderFiles();
}
$('#ucList').addEventListener('change', (e) => {
  const k = e.target.dataset.k; if (!k) return;
  const o = uc.options.find((x) => x.name === k); let v = e.target.value;
  if (o.type === 'int' && !/^-?\d+$/.test(v.trim())) { toast('Type a whole number.', 'err'); return; }
  if (o.type !== 'int' && /[\r\n]/.test(v)) { toast('Line breaks can\'t be used here.', 'err'); return; }
  if (o.type === 'int') v = v.trim();
  if (v === (uc.values[k] ?? null)) ucEdits.delete(k); else ucEdits.set(k, v);
  ucRender();
});
$('#ucList').addEventListener('click', (e) => {
  if (e.target.dataset.uc !== 'default') return;
  const k = e.target.closest('tr').dataset.name;
  if (k in uc.values) ucEdits.set(k, null); else ucEdits.delete(k);
  ucRender();
});
async function ucSave(reload) {
  const changes = Object.fromEntries(ucEdits);
  try { uc = await hub.uconfSave(uc.file, changes); ucEdits.clear(); toast('uhub.conf saved', 'ok'); } catch (e) { fail(e); return; }
  ucRender();
  if (reload) await ucReload();
}
async function ucReload() { await uhRun('reload', 'The hub is reloading its settings'); }
$('#ucSave').onclick = () => ucSave(true);
$('#ucSaveOnly').onclick = () => ucSave(false);

// ---------- plugins ----------
function ucRenderPlugins() {
  const p = uc.plugins;
  if (!p) { $('#ucPlugins').innerHTML = '<p class="muted">This hub has no plugins file (file_plugins is empty), so uHub loads its built-in plugins when plugin_defaults is on. To choose plugins yourself, set file_plugins above to a file name, save, and add them here.</p>'; return; }
  $('#ucPlugins').innerHTML = `<p class="muted">${esc(p.file)}${p.missing ? ' — not there yet; it is made when you add a plugin.' : ''}</p>
    <table class="table" id="ucPl"><thead><tr><th>Plugin</th><th>Its settings</th><th></th></tr></thead><tbody>${p.lines.map((l, i) => `<tr data-i="${i}"><td><b>${esc(l.name)}</b></td><td class="muted">${esc(l.params)}</td>
    <td class="actions-cell"><button class="ghost small" data-pl="up" ${i ? '' : 'disabled'}>↑</button><button class="ghost small" data-pl="down" ${i < p.lines.length - 1 ? '' : 'disabled'}>↓</button><button class="ghost small" data-pl="edit">Edit</button><button class="small danger" data-pl="remove">Remove</button></td></tr>`).join('') || '<tr><td colspan="3" class="muted">No plugins in the file.</td></tr>'}</tbody></table>
    <div class="row"><button id="ucPlAdd">+ Add plugin</button></div>`;
}
const ucPlList = () => uc.plugins.lines.map((l) => ({ name: l.name, params: l.params }));
async function ucPlSave(list, label) {
  try { uc = await hub.uconfPlugins(uc.file, list); toast(label, 'ok'); } catch (e) { fail(e); return; }
  ucRender();
  if (await dialog({ title: 'Reload the hub now?', text: 'The plugins file was saved. The hub uses it after a reload.', ok: 'Reload hub' })) ucReload();
}
async function ucPlAsk(title, x = { name: '', params: '' }) {
  const r = await dialog({ title, text: 'Name: the plugin file, e.g. mod_welcome. Settings: what goes between the quotes, e.g. motd=C:\\uhub\\motd.txt rules=C:\\uhub\\rules.txt', fields: [{ label: 'Plugin', value: x.name }, { label: 'Settings', value: x.params }], ok: 'Save' });
  if (!r) return null;
  const name = r[0].trim(); const params = r[1].trim();
  if (!name || /\s/.test(name)) { toast('Type the plugin name, without spaces.', 'err'); return null; }
  if (/"/.test(params)) { toast('Plugin settings cannot contain ".', 'err'); return null; }
  return { name, params };
}
$('#ucPlugins').addEventListener('click', async (e) => {
  if (e.target.id === 'ucPlAdd') { const x = await ucPlAsk('Add plugin'); if (x) ucPlSave([...ucPlList(), x], `${x.name} added`); return; }
  const a = e.target.dataset.pl; if (!a) return;
  const i = Number(e.target.closest('tr').dataset.i); const list = ucPlList(); const cur = list[i];
  if (a === 'edit') { const x = await ucPlAsk(`Change ${cur.name}`, cur); if (x) { list[i] = x; ucPlSave(list, `${x.name} saved`); } }
  if (a === 'remove' && (await dialog({ title: `Remove ${cur.name}?`, text: 'It is taken out of the plugins file.', ok: 'Remove', danger: true }))) { list.splice(i, 1); ucPlSave(list, `${cur.name} removed`); }
  if (a === 'up' || a === 'down') { const j = a === 'up' ? i - 1 : i + 1; [list[i], list[j]] = [list[j], list[i]]; ucPlSave(list, `${cur.name} moved`); }
});

// ---------- text files the settings name (MOTD, rules, messages, users…) ----------
function ucRenderFiles() {
  const files = [];
  for (const o of uc.options) if (o.type === 'file' && uc.values[o.name] && !/^tls_/.test(o.name) && o.name !== 'file_plugins') files.push({ label: `${o.name} (${o.short})`, path: uc.values[o.name] });
  if (uc.plugins) for (const l of uc.plugins.lines) for (const f of l.files) if (!/\.(db|log)$/i.test(f.path)) files.push({ label: `${l.name}: ${f.key}`, path: f.path });
  $('#ucFiles').innerHTML = files.length ? `<table class="table" id="ucFl"><tbody>${files.map((f) => `<tr data-path="${esc(f.path)}"><td><b>${esc(f.label)}</b><div class="muted">${esc(f.path)}</div></td><td class="actions-cell"><button class="ghost small" data-fl="edit">Edit</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">The settings name no other text files.</p>';
}
$('#ucFiles').addEventListener('click', async (e) => {
  if (e.target.dataset.fl !== 'edit') return;
  const p = e.target.closest('tr').dataset.path;
  let r; try { r = await hub.uconfReadFile(uc.file, p); } catch (err) { return fail(err); }
  const v = await dialog({ title: `Edit ${r.file}`, fields: [{ label: 'Text', value: r.text.replace(/\r\n/g, '\n'), multiline: true }], ok: 'Save' });
  if (!v) return;
  try { await hub.uconfWriteFile(uc.file, r.file, /\r\n/.test(r.text) ? v[0].replace(/\r?\n/g, '\r\n') : v[0]); toast(`${r.file} saved`, 'ok'); } catch (err) { return fail(err); }
  if (await dialog({ title: 'Reload the hub now?', text: 'The file was saved. The hub reads it again after a reload.', ok: 'Reload hub' })) ucReload();
});
