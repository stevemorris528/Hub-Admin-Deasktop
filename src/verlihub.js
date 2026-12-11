// Verlihub-specific commands and reply parsing, based on the Verlihub 1.x/2.x source.

const FLAGS = {
  EXECUTE: 1,   // removed in Verlihub
  PM: 2,        // send as private message
  LOGIN: 4,     // send automatically when a user logs in
  HELP: 8,      // show on +help
  DB: 16,       // text is stored in the database (def column), not a file
  VARS: 32,     // replace %[NICK] etc.
  TOALL: 64,    // send to everyone in class range
};

const WELCOME_TRIGGER = '+welcomepm';

// Rows look like: \t<cmd>\t[\t]<flags>\t<min> - <max>\t<timer>\t<sender>\t\t<def preview>
function parseTriggerList(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\t(\S+)\t+(-?\d+)\t(-?\d+) - (-?\d+)\t([^\t]*)\t([^\t]*)\t\t(.*)$/);
    if (!m) continue;
    out.push({
      command: m[1],
      flags: Number(m[2]),
      minClass: Number(m[3]),
      maxClass: Number(m[4]),
      timer: m[5],
      sender: /^not set$/i.test(m[6]) ? '' : m[6],
      preview: m[7],
    });
  }
  return out;
}

// "Trigger definition: <cmd>\r\n\r\n<def>\r\n"
function parseGetTrigger(text) {
  const t = text.replace(/\r\n/g, '\n');
  const i = t.indexOf('\n\n');
  if (i === -1) throw new Error(t.trim() || 'Unexpected reply');
  return t.slice(i + 2).replace(/\n$/, '');
}

// " [*] name = value"
function parseConfig(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*\[\*\]\s+(\S+) = ?(.*)$/);
    if (m) out.push({ name: m[1], value: m[2] });
  }
  return out;
}

// The text exactly as it will be stored on the hub.
// Verlihub cannot take " inside -d "...". Use a plain ' instead: curly quotes are not plain ASCII
// and some hub databases silently refuse to store them.
function storedText(text) {
  return text.replace(/\r?\n/g, '\r\n').replace(/"/g, "'");
}
function quoteDef(text) {
  return `"${storedText(text)}"`;
}
const sameText = (a, b) => a.replace(/\r\n/g, '\n').replace(/\s+$/, '') === b.replace(/\r\n/g, '\n').replace(/\s+$/, '');

// Build "!addtrigger"/"!modtrigger" arguments
function triggerArgs(t) {
  const parts = [t.command];
  if (t.text !== undefined) parts.push('-d ' + quoteDef(t.text));
  if (t.flags !== undefined) parts.push('-f ' + t.flags);
  if (t.sender !== undefined) parts.push('-n ' + (t.sender || ''));
  if (t.minClass !== undefined) parts.push('-c ' + t.minClass);
  if (t.maxClass !== undefined) parts.push('-C ' + t.maxClass);
  return parts.join(' ');
}

// Compare what we asked for with the trigger list the hub returns. Returns a problem text or ''.
function verifyTrigger(want, list) {
  const got = list.find((x) => x.command === want.command);
  if (!got) return 'it is not in the trigger list';
  if (want.flags !== undefined && got.flags !== want.flags) {
    const was = (got.flags & FLAGS.LOGIN) ? 'still sent on login' : 'not sent on login';
    return `options are ${got.flags} instead of ${want.flags} (${was})`;
  }
  if (want.minClass !== undefined && (got.minClass !== want.minClass || got.maxClass !== want.maxClass)) return 'class range did not change';
  if (want.sender !== undefined && got.sender !== want.sender) return 'sender did not change';
  if (want.text !== undefined) {
    // The hub shows the first 30 bytes; only compare plain ASCII text to avoid false alarms.
    const expect = quoteDef(want.text).slice(1, 21).replace(/[\r\n]/g, ' ');
    if (/^[\x20-\x7e]*$/.test(expect) && !got.preview.startsWith(expect.trimEnd())) return 'text did not change';
  }
  return '';
}

// Classes an account can have (Verlihub rejects 0 and 6-9 for registered users)
const REG_CLASSES = [10, 5, 4, 3, 2, 1, -1];

// "!reglist <class>" reply: "Found N registered users with class C:\r\n\r\n nick1\r\n nick2 [ON]\r\n"
function parseRegList(text) {
  const t = text.replace(/\r\n/g, '\n');
  const i = t.indexOf('\n\n');
  if (i === -1) return [];
  return t.slice(i + 2).split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = l.match(/^(\S+)(\s+\[.*\])?$/);
    return m ? { nick: m[1], online: !!m[2] } : null;
  }).filter(Boolean);
}

const REPLY_ERROR = /no rights|not found|invalid|missing|error|already|unable|not allowed|too short|too long|doesn.t exist|does not exist/i;

const isSuccess = (reply) => /success|added|modified|deleted/i.test(reply);

module.exports = { FLAGS, WELCOME_TRIGGER, parseTriggerList, parseGetTrigger, parseConfig, triggerArgs, quoteDef, storedText, sameText, isSuccess, verifyTrigger, REG_CLASSES, parseRegList, REPLY_ERROR };
