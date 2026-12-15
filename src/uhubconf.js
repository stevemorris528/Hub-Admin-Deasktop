// uHub keeps its settings only in files on the PC it runs on: uhub.conf (key = value), the plugins file it names
// (lines "plugin <name> "<params>""), and the text files those plugins name (MOTD, rules…). Hub Admin edits them
// there; the hub picks them up on !reload. Only uhub.conf itself and files it (or its plugins file) names can be
// read or written here.
const fs = require('fs');
const path = require('path');
const OPTIONS = require('./uhubopts.json');

// One value as uHub reads it: comment off (a # not escaped), escapes \\ \# \" undone, outer quotes off.
function readValue(raw) {
  let out = ''; let bs = false;
  for (const ch of raw) {
    if (bs) { out += ch; bs = false; } else if (ch === '\\') bs = true; else if (ch === '#') break; else out += ch;
  }
  out = out.trim();
  if (out.length >= 2 && ((out[0] === '"' && out.endsWith('"')) || (out[0] === "'" && out.endsWith("'")))) out = out.slice(1, -1);
  return out;
}
const writeValue = (v) => '"' + String(v).replace(/\\/g, '\\\\').replace(/#/g, '\\#').replace(/"/g, '\\"') + '"';

function parse(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=(.*)$/);
    if (m) values[m[1]] = readValue(m[2]);
  }
  return values;
}

function check(confPath) {
  if (typeof confPath !== 'string' || !path.isAbsolute(confPath) || !/\.conf$/i.test(confPath)) throw new Error('Pick the hub\'s uhub.conf file.');
  if (!fs.existsSync(confPath)) throw new Error(`${confPath} was not found.`);
  return path.resolve(confPath);
}

function read(confPath) {
  const file = check(confPath);
  const text = fs.readFileSync(file, 'utf8');
  return { file, values: parse(text), options: OPTIONS, plugins: plugins(file, parse(text)) };
}

// Change settings. changes: { key: value | null } (null = take the line out, so uHub uses its default).
// Lines are changed where they are; comments and everything else stay as they were.
function save(confPath, changes) {
  const file = check(confPath);
  const known = new Map(OPTIONS.map((o) => [o.name, o]));
  for (const [k, v] of Object.entries(changes || {})) {
    const o = known.get(k); if (!o) throw new Error(`uHub has no setting called ${k}.`);
    if (v === null) continue;
    if (/[\r\n]/.test(String(v))) throw new Error(`${k}: line breaks can't be used.`);
    if (o.type === 'boolean' && !['0', '1'].includes(String(v))) throw new Error(`${k}: use on or off.`);
    if (o.type === 'int') {
      if (!/^-?\d+$/.test(String(v))) throw new Error(`${k}: type a whole number.`);
      if ((o.min !== undefined && Number(v) < Number(o.min)) || (o.max !== undefined && Number(v) > Number(o.max))) throw new Error(`${k}: must be from ${o.min ?? '…'} to ${o.max ?? '…'}.`);
    }
  }
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const left = { ...changes };
  const out = [];
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=/);
    if (m && m[1] in left) {
      const v = left[m[1]]; delete left[m[1]];
      if (v !== null) out.push(`${m[1]} = ${known.get(m[1]).type === 'boolean' || known.get(m[1]).type === 'int' ? v : writeValue(v)}`);
      continue;
    }
    if (m && m[1] in changes) continue; // a second line for the same key: the one above now decides
    out.push(line);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  for (const [k, v] of Object.entries(left)) if (v !== null) out.push(`${k} = ${known.get(k).type === 'boolean' || known.get(k).type === 'int' ? v : writeValue(v)}`);
  write(file, out.join('\r\n') + '\r\n');
  return read(file);
}

function write(file, text) {
  const tmp = file + '.hubadmin-tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

// The plugins file named by file_plugins: its lines and the files each plugin names (file=… motd=… rules=…).
const nearConf = (confFile, p) => (path.isAbsolute(p) ? path.resolve(p) : path.resolve(path.dirname(confFile), p));
function plugins(confFile, values) {
  if (!values.file_plugins) return null;
  const file = nearConf(confFile, values.file_plugins);
  if (!fs.existsSync(file)) return { file, missing: true, lines: [] };
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l, i) => {
    const m = l.match(/^\s*plugin\s+(\S+)\s*(?:"(.*)")?\s*$/);
    if (!m) return null;
    const files = [...(m[2] || '').matchAll(/(\w+)=(\S+)/g)].filter(([, , v]) => /[\\/]|\.(txt|conf|db|log|lua|js)$/i.test(v)).map(([, k, v]) => ({ key: k, path: nearConf(confFile, v) }));
    return { line: i, name: m[1], params: m[2] || '', files };
  }).filter(Boolean);
  return { file, lines };
}

// A file the hub's settings name: uhub.conf's file_* settings, or a plugin parameter.
function allowed(confPath, target) {
  const file = check(confPath); const values = parse(fs.readFileSync(file, 'utf8'));
  const t = path.resolve(String(target || ''));
  const ok = OPTIONS.filter((o) => o.type === 'file' && values[o.name]).map((o) => nearConf(file, values[o.name]));
  const p = plugins(file, values); if (p) { ok.push(p.file); for (const l of p.lines) for (const f of l.files) ok.push(f.path); }
  if (!ok.some((x) => x.toLowerCase() === t.toLowerCase())) throw new Error('Hub Admin only opens files the hub\'s settings name.');
  if (/\.(db|exe|dll|so|pem|key|crt)$/i.test(t)) throw new Error('That file is not text.');
  return t;
}
function readFile(confPath, target) { const t = allowed(confPath, target); return { file: t, text: fs.existsSync(t) ? fs.readFileSync(t, 'utf8') : '' }; }
function writeFile(confPath, target, text) { const t = allowed(confPath, target); write(t, String(text)); return readFile(confPath, t); }

// Change the plugins file: lines = [{ name, params }] in order. Other lines (comments, plugin_dir…) stay at the top.
function savePlugins(confPath, list) {
  const file = check(confPath); const p = plugins(file, parse(fs.readFileSync(file, 'utf8')));
  if (!p) throw new Error('This hub has no plugins file (file_plugins is empty).');
  for (const x of list) {
    if (!/^[\w./\\:-]+$/.test(x.name || '')) throw new Error(`"${x.name}" is not a plugin name.`);
    if (/["\r\n]/.test(x.params || '')) throw new Error('Plugin settings cannot contain " or line breaks.');
  }
  const keep = (p.missing ? [] : fs.readFileSync(p.file, 'utf8').split(/\r?\n/)).filter((l) => !/^\s*plugin\s/.test(l));
  while (keep.length && keep[keep.length - 1] === '') keep.pop();
  write(p.file, [...keep, ...list.map((x) => `plugin ${x.name}${x.params ? ` "${x.params}"` : ''}`)].join('\r\n') + '\r\n');
  return read(file);
}

module.exports = { read, save, readFile, writeFile, savePlugins, readValue, writeValue };
