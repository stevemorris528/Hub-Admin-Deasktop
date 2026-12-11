// Hub commands on a uHub hub. uHub answers with hub text that has no sender, "*** command: …",
// and drops chat lines sent too fast (default: no more than 2 in about 6 seconds).

const COMMANDS = new Set(['broadcast', 'getip', 'help', 'ban', 'unban', 'kick', 'loglevel', 'redirect', 'log', 'myip', 'reload', 'shutdown',
  'stats', 'uptime', 'version', 'whoip', 'topic', 'resettopic', 'showtopic', 'history', 'historycleanup', 'useradd', 'userdel', 'usermod', 'userpass', 'userlist']);
const PACE_COUNT = 2;
const PACE_MS = 6500;
const TIMEOUT = 25000; // a command may first wait its turn

const isReply = (word) => (t) => t.startsWith(`*** ${word}:`) || /^\*\*\* (Syntax error|Missing argument)/.test(t);

// Send one command and wait for its own answer (other chat is never taken for it).
async function command(c, line, { timeout = TIMEOUT } = {}) {
  const word = line.trim().split(/\s+/)[0].toLowerCase();
  const opts = { accept: () => false, hubText: COMMANDS.has(word) ? isReply(word) : () => true, timeout };
  return word === 'log' ? log(c, line, opts) : c.request('!' + line.trim(), opts);
}

// !log answers with a count, then one message per entry ("* time …"), then (after a search) the number shown.
async function log(c, line, opts) {
  const search = /^log\s+\S/i.test(line.trim());
  const lines = [];
  let want = Infinity; let last = Date.now();
  const on = (m) => {
    if (m.from || m.pm) return;
    if (m.text.startsWith('* ')) { lines.push(m.text.slice(2)); last = Date.now(); } else if (/^\*\*\* log: \d+ entries shown/.test(m.text)) want = lines.length;
  };
  c.on('chat', on);
  try {
    const r = await c.request('!' + line.trim(), opts);
    const n = r.text.match(/Logged entries: (\d+)/);
    if (!n) return r;
    if (!search) want = Number(n[1]);
    last = Date.now();
    while (lines.length < want && Date.now() - last < 2000) await new Promise((res) => setTimeout(res, 50));
    return { ...r, text: [r.text, ...lines].join('\n') };
  } finally { c.removeListener('chat', on); }
}

// Runs `send` now, or as soon as uHub will accept another chat line.
class Pacer {
  constructor(count = PACE_COUNT, ms = PACE_MS) { this.count = count; this.ms = ms; this.sent = []; this.queue = []; }
  run(send) { this.queue.push(send); this._next(); }
  stop() { clearTimeout(this.timer); this.timer = null; this.queue = []; }
  _next() {
    if (this.timer) return;
    while (this.queue.length) {
      const now = Date.now();
      this.sent = this.sent.filter((t) => now - t < this.ms);
      if (this.sent.length >= this.count) {
        this.timer = setTimeout(() => { this.timer = null; this._next(); }, this.ms - (now - this.sent[0]) + 20);
        return;
      }
      this.sent.push(now);
      this.queue.shift()();
    }
  }
}

module.exports = { command, Pacer, COMMANDS };
