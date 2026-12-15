/* global hub, $, $$, esc, state, toast, fail, dialog, PX_SET_DOC, PX_PERM_DOC */
// PtokaX pages through hubadmin.lua: Hub settings, Redirects, Hublists, MOTD, Profiles, and script order.
// The script sends text on one line: "\\" for a backslash and "\n" for a line break.

const pmNone = (cols, text) => `<tr><td colspan="${cols}" class="muted">${esc(text)}</td></tr>`;
const pmDec = (s) => s.replace(/\\(.)/g, (m, c) => (c === 'n' ? '\n' : c === '\\' ? '\\' : m));
const pmEnc = (s) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n');
async function pmAdmin(line, okToast) {
  try { const r = await hub.pxAdmin(line); if (okToast) toast(okToast, 'ok'); return r; } catch (e) { fail(e); return null; }
}

// ---------- settings (shared by Hub settings, Redirects, Hublists, MOTD) ----------
// "Hub settings:" then "B|N|S|S*\t<name>\t<value>" (S* = a password: value never sent)
state.pxSet = null;
async function pmLoadSettings() {
  const r = await pmAdmin('!hasettings'); if (r === null) return null;
  const map = new Map();
  for (const l of r.split(/\r?\n/).slice(1)) {
    const m = l.match(/^(B|N|S\*?)\t([^\t]+)\t(.*)$/); if (!m) continue;
    map.set(m[2], { kind: m[1][0], secret: m[1] === 'S*', name: m[2], value: m[1][0] === 'S' ? pmDec(m[3]) : m[3] });
  }
  state.pxSet = map; return map;
}
// Change one setting, then show what the hub really has now ("Hub admin: Name = value").
async function pmSet(name, value) {
  const s = state.pxSet.get(name);
  const v = s.kind === 'S' ? pmEnc(String(value)) : String(value);
  const r = await pmAdmin(`!haset ${s.kind} ${name} ${v}`.trimEnd()); if (r === null) return false;
  const m = r.match(/^Hub admin: \S+ = (.*)$/);
  if (m) {
    const now = s.kind === 'S' ? pmDec(m[1]) : m[1];
    s.value = now;
    if (now !== String(value).replace(/\r\n/g, '\n') && !(s.kind === 'S' && now === String(value).replace(/\n/g, '\r\n'))) { toast(`The hub saved ${name} as: ${now || '(empty)'}`, 'err'); return true; }
  }
  toast(`${name} saved`, 'ok'); return true;
}

// ---------- Hub settings page ----------
const PM_KIND = { B: 'On / off', N: 'Numbers', S: 'Texts' };
async function pmLoadSetPage() {
  $('#pxSet').innerHTML = '<p class="muted">Loading from the hub…</p>';
  if (!(await pmLoadSettings())) { $('#pxSet').innerHTML = '<p class="muted">Could not read the settings.</p>'; return; }
  pmRenderSet();
}
function pmInput(s) {
  if (s.kind === 'B') return `<input type="checkbox" ${s.value === '1' ? 'checked' : ''}>`;
  if (s.kind === 'N') return `<input type="number" step="1" value="${esc(s.value)}">`;
  if (s.secret) return '<input type="password" placeholder="hidden – type a new one to change it">';
  return s.value.includes('\n') || s.value.length > 80 ? `<textarea rows="3">${esc(s.value)}</textarea>` : `<input value="${esc(s.value)}">`;
}
function pmRenderSet() {
  if (!state.pxSet) return;
  const f = $('#pxSetFilter').value.toLowerCase(); const all = [...state.pxSet.values()];
  const shown = all.filter((s) => !f || s.name.toLowerCase().includes(f) || (PX_SET_DOC[s.name] || '').toLowerCase().includes(f) || (!s.secret && s.value.toLowerCase().includes(f)));
  $('#pxSetMsg').textContent = `${shown.length} of ${all.length} settings`;
  $('#pxSet').innerHTML = ['B', 'N', 'S'].map((k) => {
    const rows = shown.filter((s) => s.kind === k); if (!rows.length) return '';
    return `<h2>${PM_KIND[k]}</h2><table class="table"><tbody>${rows.map((s) => `<tr data-name="${esc(s.name)}"><td><b>${esc(s.name)}</b><div class="muted">${esc(PX_SET_DOC[s.name] || '')}</div></td><td>${pmInput(s)}</td><td class="actions-cell"><button class="small">Save</button></td></tr>`).join('')}</tbody></table>`;
  }).join('') || '<p class="muted">No setting matches.</p>';
}
$('#pxSetFilter').oninput = pmRenderSet;
$('#pxSetRefresh').onclick = pmLoadSetPage;
$('#pxSet').addEventListener('click', async (e) => {
  if (e.target.tagName !== 'BUTTON') return;
  const tr = e.target.closest('tr'); const s = state.pxSet.get(tr.dataset.name); const el = $('input, textarea', tr);
  let v = s.kind === 'B' ? (el.checked ? '1' : '0') : el.value;
  if (s.kind === 'N' && !/^-?\d+$/.test(v.trim())) return toast('Type a whole number.', 'err');
  if (s.kind === 'N') v = v.trim();
  if (s.secret && !v) return toast('Type the new password first.', 'err');
  if (s.kind === 'S' && v.includes('|')) return toast('PtokaX texts cannot contain |.', 'err');
  e.target.disabled = true; await pmSet(s.name, v); e.target.disabled = false;
  if (s.secret) el.value = ''; else pmRenderSet();
});

// ---------- Redirects ----------
// [reason, on/off setting, address setting]
const PM_REDIRS = [
  ['Everybody who connects', 'RedirectAll', 'MainRedirectAddress'], ['Hub is full', 'RedirectWhenHubFull', 'MainRedirectAddress'],
  ['Not registered (registered-only hub)', 'RegOnlyRedir', 'RegOnlyRedirAddress'], ['Share too small or too big', 'ShareLimitRedir', 'ShareLimitRedirAddress'],
  ['Too few or too many slots', 'SlotLimitRedir', 'SlotLimitRedirAddress'], ['Hubs/slots ratio', 'HubSlotRatioRedir', 'HubSlotRatioRedirAddress'],
  ['In too many hubs', 'MaxHubsLimitRedir', 'MaxHubsLimitRedirAddress'], ['Nick too short or too long', 'NickLimitRedir', 'NickLimitRedirAddress'],
  ['Temporarily banned', 'TempBanRedir', 'TempBanRedirAddress'], ['Permanently banned', 'PermBanRedir', 'PermBanRedirAddress'],
  ['No client tag', 'NoTagOption', 'NoTagRedirAddress'],
];
async function pmLoadRedirs() {
  const tb = $('#pxRd tbody'); tb.innerHTML = pmNone(4, 'Loading from the hub…');
  if (!(await pmLoadSettings())) { tb.innerHTML = pmNone(4, 'Could not read the settings.'); return; }
  const S = state.pxSet; const main = S.get('MainRedirectAddress');
  tb.innerHTML = (main ? `<tr data-addr="MainRedirectAddress"><td><b>Main redirect address</b><div class="muted">Used when a reason below has no address of its own</div></td><td></td><td><input value="${esc(main.value)}"></td><td class="actions-cell"><button class="small" data-rd="save">Save</button></td></tr>` : '')
    + PM_REDIRS.filter(([, on, addr]) => S.has(on) && S.has(addr)).map(([label, on, addr]) => {
      const tag = on === 'NoTagOption'; const isOn = tag ? S.get(on).value === '2' : S.get(on).value === '1';
      const own = addr !== 'MainRedirectAddress';
      return `<tr data-on="${on}" data-addr="${addr}"><td>${esc(label)}${tag ? '<div class="muted">Off = what the No tag option says (accept or reject)</div>' : ''}</td><td><label class="check"><input type="checkbox" ${isOn ? 'checked' : ''}> on</label></td>
        <td>${own ? `<input value="${esc(S.get(addr).value)}" placeholder="empty = main address">` : '<span class="muted">main address</span>'}</td><td class="actions-cell"><button class="small" data-rd="save">Save</button></td></tr>`;
    }).join('');
}
$('#pxRdRefresh').onclick = pmLoadRedirs;
$('#pxRd').addEventListener('click', async (e) => {
  if (!e.target.dataset.rd) return;
  const tr = e.target.closest('tr'); const on = tr.dataset.on; const addr = tr.dataset.addr; const S = state.pxSet;
  const box = $('input:not([type="checkbox"])', tr); const chk = $('input[type="checkbox"]', tr);
  if (box && /[\s|]/.test(box.value.trim())) return toast('An address cannot have spaces or |.', 'err');
  e.target.disabled = true;
  if (box && box.value.trim() !== S.get(addr).value) await pmSet(addr, box.value.trim());
  if (on) {
    const want = on === 'NoTagOption' ? (chk.checked ? '2' : (S.get(on).value === '2' ? '1' : S.get(on).value)) : (chk.checked ? '1' : '0');
    if (want !== S.get(on).value) {
      if (on === 'NoTagOption' && !chk.checked && !(await dialog({ title: 'Users with no client tag', text: 'Instead of redirecting them, should the hub reject them or let them in?', fields: [{ label: 'Then', options: [['1', 'Reject them'], ['0', 'Let them in']] }], ok: 'Save' }).then((v) => v && pmSet(on, v[0])))) { e.target.disabled = false; return pmLoadRedirs(); }
      if (on !== 'NoTagOption' || chk.checked) await pmSet(on, want);
    }
  }
  e.target.disabled = false; pmLoadRedirs();
});

// ---------- Hublists ----------
// HublistRegisterAddresses: addresses separated by ";". Turned-off addresses are kept by the app, per hub.
const pmHlOffKey = () => 'pxhloff:' + ($('#connHub').dataset.addr || '');
const pmHlOff = () => { try { return JSON.parse(localStorage.getItem(pmHlOffKey())) || []; } catch { return []; } };
const pmHlSetOff = (l) => localStorage.setItem(pmHlOffKey(), JSON.stringify([...new Set(l)]));
const pmHosts = () => (state.pxSet.get('HublistRegisterAddresses').value || '').split(';').map((x) => x.trim()).filter(Boolean);
async function pmLoadHl() {
  const tb = $('#pxHl tbody'); tb.innerHTML = pmNone(3, 'Loading from the hub…');
  if (!(await pmLoadSettings()) || !state.pxSet.has('HublistRegisterAddresses')) { tb.innerHTML = pmNone(3, 'Could not read the settings.'); return; }
  pmRenderHl();
}
function pmRenderHl() {
  const on = pmHosts(); const off = pmHlOff().filter((x) => !on.some((y) => y.toLowerCase() === x.toLowerCase()));
  $('#pxHlAuto').checked = (state.pxSet.get('AutoReg') || {}).value === '1';
  $('#pxHl tbody').innerHTML = [...on.map((h) => [h, true]), ...off.map((h) => [h, false])].map(([h, o]) => `<tr data-host="${esc(h)}" data-on="${o ? 1 : 0}"><td class="name${o ? '' : ' muted'}">${esc(h)}</td>
    <td>${o ? '<span class="on-badge">● on</span>' : '<span class="muted">off</span>'}</td>
    <td class="actions-cell"><button class="ghost small" data-h="edit">Edit</button><button class="ghost small" data-h="toggle">${o ? 'Turn off' : 'Turn on'}</button><button class="small danger" data-h="remove">Remove</button></td></tr>`).join('') || pmNone(3, 'No hublist addresses. Add one below.');
}
const pmHlSave = async (list, label) => { const ok = await pmSet('HublistRegisterAddresses', list.join(';')); if (ok) toast(label, 'ok'); pmRenderHl(); return ok; };
function pmHlClean(raw, except) {
  const v = String(raw || '').trim();
  if (!v) return null;
  if (/[\s;|]/.test(v)) { toast('An address cannot have spaces, ; or |.', 'err'); return null; }
  if ([...pmHosts(), ...pmHlOff()].some((x) => x.toLowerCase() === v.toLowerCase() && x.toLowerCase() !== (except || '').toLowerCase())) { toast(`${v} is already in the list.`, 'err'); return null; }
  return v;
}
$('#pxHlAuto').onchange = () => pmSet('AutoReg', $('#pxHlAuto').checked ? '1' : '0');
$('#pxHlRefresh').onclick = pmLoadHl;
$('#pxHlAdd').onclick = async () => { if (!state.pxSet) return; const v = pmHlClean($('#pxHlNew').value); if (v && (await pmHlSave([...pmHosts(), v], `${v} added`))) $('#pxHlNew').value = ''; };
$('#pxHlNew').onkeydown = (e) => { if (e.key === 'Enter') $('#pxHlAdd').click(); };
$('#pxHl').onclick = async (e) => {
  const b = e.target.closest('[data-h]'); if (!b) return;
  const tr = b.closest('tr'); const host = tr.dataset.host; const on = tr.dataset.on === '1';
  if (b.dataset.h === 'remove') {
    if (!(await dialog({ title: `Remove ${host}?`, text: on ? 'The hub will stop registering on this hublist.' : 'It is taken off the list for good.', ok: 'Remove', danger: true }))) return;
    if (on) pmHlSave(pmHosts().filter((x) => x !== host), `${host} removed`); else { pmHlSetOff(pmHlOff().filter((x) => x !== host)); pmRenderHl(); }
  } else if (b.dataset.h === 'toggle') {
    if (on) { pmHlSetOff([...pmHlOff(), host]); if (!(await pmHlSave(pmHosts().filter((x) => x !== host), `${host} turned off`))) pmHlSetOff(pmHlOff().filter((x) => x !== host)); } else if (await pmHlSave([...pmHosts(), host], `${host} turned on`)) { pmHlSetOff(pmHlOff().filter((x) => x !== host)); pmRenderHl(); }
  } else {
    const r = await dialog({ title: `Change ${host}`, fields: [{ label: 'Hublist address', value: host }], ok: 'Save' }); if (!r) return;
    const v = pmHlClean(r[0], host); if (!v || v === host) return;
    if (on) pmHlSave(pmHosts().map((x) => (x === host ? v : x)), `${host} changed to ${v}`); else { pmHlSetOff(pmHlOff().map((x) => (x === host ? v : x))); pmRenderHl(); }
  }
};

// ---------- MOTD ----------
async function pmLoadMotd() {
  $('#pxMotdMsg').textContent = 'Loading…';
  const [r, set] = [await pmAdmin('!hamotd'), await pmLoadSettings()];
  if (r === null || !set) { $('#pxMotdMsg').textContent = ''; return; }
  $('#pxMotd').value = pmDec(r.replace(/^Hub MOTD:\r?\n?/, '')).replace(/\r\n/g, '\n');
  $('#pxMotdOff').checked = (set.get('DisableMotd') || {}).value === '1'; $('#pxMotdPm').checked = (set.get('SendMotdAsPm') || {}).value === '1';
  $('#pxMotdMsg').textContent = '';
}
$('#pxMotdRefresh').onclick = pmLoadMotd;
$('#pxMotdOff').onchange = () => pmSet('DisableMotd', $('#pxMotdOff').checked ? '1' : '0');
$('#pxMotdPm').onchange = () => pmSet('SendMotdAsPm', $('#pxMotdPm').checked ? '1' : '0');
$('#pxMotdSave').onclick = async () => {
  const t = $('#pxMotd').value;
  if (t.includes('|')) return toast('The MOTD cannot contain |.', 'err');
  if ((await pmAdmin(`!hasetmotd ${pmEnc(t)}`, 'MOTD saved')) !== null) pmLoadMotd();
};

// ---------- Profiles ----------
// "Hub profiles:", "K\t<perm1,perm2,…>", then "P\t<number>\t<name>\t<0/1 per permission>"
state.pxProf = null;
async function pmLoadProfiles() {
  const tb = $('#pxProfs tbody'); tb.innerHTML = pmNone(3, 'Loading from the hub…');
  const r = await pmAdmin('!haprofiles'); if (r === null) { tb.innerHTML = pmNone(3, 'Could not read the profiles.'); return; }
  const lines = r.split(/\r?\n/); const keys = ((lines.find((l) => l.startsWith('K\t')) || '').slice(2)).split(',').filter(Boolean);
  const profs = lines.filter((l) => l.startsWith('P\t')).map((l) => { const [, n, name, bits] = l.split('\t'); return { n: Number(n), name, perms: Object.fromEntries(keys.map((k, i) => [k, (bits || '')[i] === '1'])) }; });
  const keep = $('#pxPermProfile').value;
  state.pxProf = { keys, profs };
  tb.innerHTML = profs.map((p, i) => `<tr data-n="${p.n}"><td class="muted">${p.n}</td><td><b>${esc(p.name)}</b></td><td class="actions-cell">
    <button class="ghost small" data-pf="up" ${i === 0 ? 'disabled' : ''}>↑</button><button class="ghost small" data-pf="down" ${i === profs.length - 1 ? 'disabled' : ''}>↓</button>
    <button class="ghost small" data-pf="perms">Permissions</button><button class="small danger" data-pf="del">Delete</button></td></tr>`).join('') || pmNone(3, 'No profiles.');
  $('#pxPermProfile').innerHTML = profs.map((p) => `<option value="${p.n}">${esc(p.name)}</option>`).join('');
  if (profs.some((p) => String(p.n) === keep)) $('#pxPermProfile').value = keep;
  pmRenderPerms();
}
function pmRenderPerms() {
  if (!state.pxProf) return;
  const p = state.pxProf.profs.find((x) => String(x.n) === $('#pxPermProfile').value); if (!p) { $('#pxPerms').innerHTML = ''; return; }
  const f = $('#pxPermFilter').value.toLowerCase();
  $('#pxPermTitle').textContent = `Permissions of ${p.name}`;
  $('#pxPerms').innerHTML = state.pxProf.keys.filter((k) => !f || k.toLowerCase().includes(f) || (PX_PERM_DOC[k] || '').toLowerCase().includes(f))
    .map((k) => `<label class="check"><input type="checkbox" data-perm="${esc(k)}" ${p.perms[k] ? 'checked' : ''}> ${esc(PX_PERM_DOC[k] || k)} <span class="muted">(${esc(k)})</span></label>`).join('') || '<p class="muted">No permission matches.</p>';
}
$('#pxPermProfile').onchange = pmRenderPerms;
$('#pxPermFilter').oninput = pmRenderPerms;
$('#pxPerms').addEventListener('change', async (e) => {
  const k = e.target.dataset.perm; if (!k) return;
  const n = $('#pxPermProfile').value; const on = e.target.checked;
  if ((await pmAdmin(`!haprofperm ${n} ${k} ${on ? 1 : 0}`, `${PX_PERM_DOC[k] || k}: ${on ? 'allowed' : 'not allowed'}`)) === null) e.target.checked = !on;
  else state.pxProf.profs.find((x) => String(x.n) === n).perms[k] = on;
});
$('#pxProfRefresh').onclick = pmLoadProfiles;
$('#pxProfAdd').onclick = async () => {
  const v = $('#pxProfNew').value.trim();
  if (!v || /[\s$|]/.test(v)) return toast('Type a profile name without spaces, $ or |.', 'err');
  if ((await pmAdmin(`!haprofadd ${v}`, `Profile ${v} added`)) !== null) { $('#pxProfNew').value = ''; pmLoadProfiles(); }
};
$('#pxProfs').onclick = async (e) => {
  const b = e.target.closest('[data-pf]'); if (!b) return;
  const n = b.closest('tr').dataset.n; const p = state.pxProf.profs.find((x) => String(x.n) === n); const a = b.dataset.pf;
  if (a === 'perms') { $('#pxPermProfile').value = n; pmRenderPerms(); return $('#pxPermTitle').scrollIntoView(); }
  if (a === 'del' && !(await dialog({ title: `Delete profile ${p.name}?`, text: 'The hub refuses if any account still has this profile.', ok: 'Delete', danger: true }))) return;
  const cmd = { up: 'haprofup', down: 'haprofdown', del: 'haprofdel' }[a];
  if ((await pmAdmin(`!${cmd} ${n}`, a === 'del' ? `Profile ${p.name} deleted` : `${p.name} moved`)) !== null) pmLoadProfiles();
};

// ---------- pages ----------
function pmGo(page) {
  const load = { pxset: pmLoadSetPage, pxredir: pmLoadRedirs, pxhl: pmLoadHl, pxmotd: pmLoadMotd, pxprof: pmLoadProfiles }[page];
  if (load) load();
}
