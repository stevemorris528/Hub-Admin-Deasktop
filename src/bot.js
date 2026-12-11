// How the app talks to the AI bot on the hub. Full description: BOT-PROTOCOL.md
//
// The app sends the bot a private message:   botctl <command> [arguments]
// The bot answers with one private message:   OK <command>            (or: ERR <command> <reason>)
//                                             name = value            (one line per value)
// Values are escaped so they fit on one line: backslash -> \\, new line -> \n, tab -> \t.

const PREFIX = 'botctl';

const escVal = (s) => String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t');
const unescVal = (s) => String(s).replace(/\\(\\|n|t)/g, (_m, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : '\\'));

// Parse the bot's answer to <cmd>. Returns { ok, error, values: {name: value}, order: [names], rows: [raw lines] }
function parseReply(text, cmd) {
  const lines = String(text).split(/\r?\n/);
  while (lines.length && !lines[0].trim()) lines.shift();
  const head = (lines.shift() || '').trim();
  const m = head.match(/^(OK|ERR)\s+(\S+)\s*([\s\S]*)$/);
  if (!m || (cmd && m[2] !== cmd)) return { ok: false, error: 'The bot gave an answer the app does not understand: ' + head.slice(0, 200), values: {}, order: [], rows: [] };
  if (m[1] === 'ERR') return { ok: false, error: m[3] || 'The bot refused', values: {}, order: [], rows: [] };
  const values = {}; const order = []; const rows = [];
  for (const raw of lines) {
    if (!raw.trim()) continue;
    // [\s\S]* not .*: a value may contain characters such as U+2028/U+2029 that "." does not match.
    const kv = raw.match(/^\s*([A-Za-z0-9_.-]+)\s=\s?([\s\S]*)$/);
    if (kv) { values[kv[1]] = unescVal(kv[2]); order.push(kv[1]); } else rows.push(raw);
  }
  return { ok: true, error: '', values, order, rows };
}

// One log line: time<TAB>nick<TAB>question<TAB>answer (each part escaped)
function parseLogRow(raw) {
  const p = raw.split('\t');
  if (p.length < 4) return null;
  return { time: unescVal(p[0]), nick: unescVal(p[1]), question: unescVal(p[2]), answer: unescVal(p.slice(3).join('\t')) };
}

// Hub info text: the hub limits a user's PM to 1,024 characters, so long text is sent in pieces
// ("set hub_info" then "set hub_info_add"). Pieces are cut from the plain text (never inside an
// escape) and sized by what they cost on the wire: escapes, NMDC entities and UTF-8 bytes.
const HUB_INFO_LIMIT = 20000;
const hubInfoText = (s) => String(s ?? '').replace(/\r\n?/g, '\n');
const hubInfoLength = (s) => [...hubInfoText(s)].length; // characters (code points), like the bot counts
const wireCost = (ch) => (ch === '\\' || ch === '\n' || ch === '\t' ? 2 : ch === '$' ? 5 : ch === '|' ? 6 : Buffer.byteLength(ch, 'utf8'));
function splitHubInfo(text, budget = 700) {
  const chars = [...hubInfoText(text)];
  const pieces = [];
  let i = 0;
  while (i < chars.length) {
    let end = i; let cost = 0;
    while (end < chars.length && cost + wireCost(chars[end]) <= budget) cost += wireCost(chars[end++]);
    // The bot joins pieces exactly, and a PM may lose trailing white space: never end a piece with it.
    if (end < chars.length) {
      let cut = end;
      while (cut > i + 1 && /\s/.test(chars[cut - 1])) cut--;
      if (/\s/.test(chars[cut - 1])) { // the whole piece is white space: carry on to the next other character
        cut = end; while (cut < chars.length && /\s/.test(chars[cut - 1])) cut++;
      }
      end = cut;
    }
    pieces.push(chars.slice(i, end).join(''));
    i = end;
  }
  return pieces;
}

const command = (cmd, ...args) => [PREFIX, cmd, ...args].join(' ');
const sameVal = (a, b) => String(a).replace(/\r\n/g, '\n').trim() === String(b).replace(/\r\n/g, '\n').trim();

module.exports = { PREFIX, escVal, unescVal, parseReply, parseLogRow, command, sameVal, HUB_INFO_LIMIT, hubInfoText, hubInfoLength, splitHubInfo };
