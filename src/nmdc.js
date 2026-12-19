// Minimal NMDC (Direct Connect) hub client for administering a Verlihub hub.
// Logs in like a normal DC client, keeps a user list, and lets the app send
// operator commands and wait for the hub's reply.

const net = require('net');
const tls = require('tls');
const { EventEmitter } = require('events');
const iconv = require('iconv-lite');
const { Pacer } = require('./uhub');
const ynhub = require('./ynhub');
const ptokax = require('./ptokax');

function lockToKey(lock) {
  const l = Buffer.from(lock, 'latin1');
  const n = l.length;
  const k = Buffer.alloc(n);
  for (let i = 1; i < n; i++) k[i] = l[i] ^ l[i - 1];
  k[0] = l[0] ^ l[n - 1] ^ l[n - 2] ^ 5;
  let out = '';
  for (let i = 0; i < n; i++) {
    const v = ((k[i] << 4) | (k[i] >> 4)) & 0xff;
    if ([0, 5, 36, 96, 124, 126].includes(v)) out += '/%DCN' + String(v).padStart(3, '0') + '%/';
    else out += String.fromCharCode(v);
  }
  return out;
}

const escapeText = (s) => s.replace(/\$/g, '&#36;').replace(/\|/g, '&#124;');
const unescapeText = (s) => s.replace(/&#36;/g, '$').replace(/&#124;/g, '|').replace(/&amp;/g, '&');

// Verlihub bans whoever is below operator for 30 minutes after more than 5 chat lines (or 5 PMs) in 10 seconds.
const VH_PACE_COUNT = 4;
const VH_PACE_MS = 12000;

class NmdcClient extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = Object.assign({ port: 411, encoding: 'utf8', tls: false, cmdPrefix: '!', hubSecurity: '' }, opts);
    this.users = new Map(); // nick -> { nick, desc, share, op }
    this.ops = new Set();
    this.hubSecurity = this.opts.hubSecurity || '';
    this.loggedIn = false;
    this.buf = Buffer.alloc(0);
    this.waiters = [];
    this.queue = Promise.resolve();
    this.chatPacer = new Pacer(VH_PACE_COUNT, VH_PACE_MS); this.pmPacer = new Pacer(VH_PACE_COUNT, VH_PACE_MS);
  }

  // pre: { sock, head, hello } = a socket already opened by the protocol detection, and what it received so far.
  connect(pre) {
    const { host, port } = this.opts;
    const onConnect = () => { this.emit('status', { state: 'connecting', text: 'Connected, logging in…' }); if (!pre || !pre.hello) this._hello(); };
    this.sock = pre ? pre.sock : this.opts.tls
      ? tls.connect({ host, port, rejectUnauthorized: false, ...(net.isIP(host) ? {} : { servername: host }) }, onConnect)
      : net.connect({ host, port }, onConnect);
    this.sock.setKeepAlive(true, 30000);
    this.sock.on('data', (d) => { this.lastRx = Date.now(); this._onData(d); });
    this.sock.on('error', (e) => this.emit('status', { state: 'error', text: e.message }));
    this.sock.on('close', () => {
      this.loggedIn = false;
      this.chatPacer.stop(); this.pmPacer.stop();
      clearInterval(this.pinger); clearTimeout(this.probeTimer);
      this.waiters.splice(0).forEach((w) => w.reject(new Error('Disconnected')));
      this.emit('status', { state: 'disconnected', text: 'Disconnected' });
      this.emit('closed', { stale: !!this.stale });
    });
    // Connection check: every minute ask the hub for its user list. The hub always answers this,
    // so if nothing at all comes back within 20 seconds the connection is treated as lost.
    this.lastRx = Date.now();
    this.pinger = setInterval(() => this._probe(), this.opts.checkEvery || 60000);
    if (pre) {
      onConnect();
      if (pre.head && pre.head.length) this._onData(pre.head);
      this.sock.resume();
    }
  }

  // YnHub says so in its first message. It uses one-byte text and limits how fast lines and user lists may be sent.
  _setYnHub() {
    this.isYnhub = true;
    if (this.opts.encoding === 'utf8') this.opts.encoding = 'windows-1252';
    this.pacer = new Pacer(ynhub.PACE_COUNT, ynhub.PACE_MS);
    this.once('closed', () => this.pacer.stop());
    if (!this.opts.checkEvery) { clearInterval(this.pinger); this.pinger = setInterval(() => this._probe(), 80000); }
  }

  _hello() {} // NMDC: the hub speaks first
  // Something the hub always answers. (PtokaX disconnects whoever keeps asking for the user list.)
  _askHub() { if (this.isPtokax) { this.pxProbe = true; this._sayNow(this.opts.cmdPrefix + 'myip'); } else this._raw('$GetNickList|'); }

  _probe() {
    if (!this.loggedIn || this.probeTimer) return;
    const sent = Date.now();
    this._askHub();
    this.probeTimer = setTimeout(() => {
      this.probeTimer = null;
      if (this.lastRx >= sent) return; // the hub answered
      this.stale = true;
      this.emit('status', { state: 'error', text: 'The hub stopped answering' });
      if (this.sock) this.sock.destroy();
    }, this.opts.answerWithin || 20000);
  }

  disconnect() { if (this.sock) this.sock.destroy(); }

  _raw(s) { if (this.sock && !this.sock.destroyed) this.sock.write(iconv.encode(s, this.opts.encoding)); }
  _dec(b) { return iconv.decode(b, this.opts.encoding); }

  _onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    let i;
    while ((i = this.buf.indexOf(0x7c)) !== -1) {
      const part = this.buf.subarray(0, i);
      if (/^\$Lock .* Pk=YnHub/s.test(part.toString('latin1'))) this._setYnHub();
      if (/^\$Lock .* Pk=PtokaX/s.test(part.toString('latin1'))) this.isPtokax = true;
      const msg = this.isYnhub && part.subarray(0, 6).toString() === '$Lock ' ? part.toString('latin1') : this._dec(part);
      this.buf = this.buf.subarray(i + 1);
      if (msg.length) this._handle(msg);
    }
  }

  _myInfo() {
    const n = this.opts.nick;
    return `$MyINFO $ALL ${n} Hub admin client<VHAdmin V:1.0,M:P,H:0/0/1,S:1>$ $LAN(T3)\x01$$0$|`;
  }

  _handle(msg) {
    if (msg[0] !== '$') {
      // Main chat: <nick> text
      const m = msg.match(/^<([^>]+)> ([\s\S]*)$/);
      if (m && this.isYnhub && !this.hubSecurity && !this.loggedIn && /YnHub version/.test(m[2])) this.hubSecurity = m[1]; // the hub's own bot
      if (m && this.isPtokax && !this.pxInfo && (this.pxInfo = ptokax.greeting(m[2])) && !this.hubSecurity) this.hubSecurity = m[1];
      if (m) this._chat(m[1], unescapeText(m[2]), false);
      else this._chat('', unescapeText(msg), false);
      return;
    }
    const sp = msg.indexOf(' ');
    const cmd = sp === -1 ? msg : msg.slice(0, sp);
    const arg = sp === -1 ? '' : msg.slice(sp + 1);
    switch (cmd) {
      case '$Lock': {
        const lock = arg.split(' Pk=')[0];
        let out = '';
        if (lock.startsWith('EXTENDEDPROTOCOL')) out += '$Supports NoGetINFO NoHello UserIP2 UserCommand TTHSearch|';
        if (this.isYnhub) { this._raw(out); this.sock.write(Buffer.from(`$Key ${lockToKey(lock)}|`, 'latin1')); out = ''; } else out += `$Key ${lockToKey(lock)}|`;
        this._raw(out + `$ValidateNick ${this.opts.nick}|`);
        break;
      }
      case '$HubName': this.emit('hubname', unescapeText(arg)); break;
      case '$GetPass': this._raw(`$MyPass ${this.opts.password || ''}|`); break;
      case '$BadPass': this.refused = true; this.emit('status', { state: 'error', text: 'Wrong password for this nick' }); break;
      case '$ValidateDenide': this.refused = true; this.emit('status', { state: 'error', text: 'Nick is taken or not allowed' }); break;
      case '$Hello':
        if (arg === this.opts.nick && !this.loggedIn) {
          this._raw('$Version 1,0091|$GetNickList|' + this._myInfo());
          this.loggedIn = true;
          this.emit('status', { state: 'online', text: this.opFirst ? 'Logged in as operator' : 'Logged in' });
        } else this._addUser(arg);
        break;
      case '$LogedIn':
        if (this.isYnhub && !this.loggedIn) { this.opFirst = true; break; } // YnHub says this before $Hello
        this.emit('status', { state: 'online', text: 'Logged in as operator' }); break;
      case '$MyINFO': {
        const m = arg.match(/^\$ALL (\S+) ([^$]*)\$.?\$([^$]*)\$([^$]*)\$(\d*)\$/);
        if (m) {
          const u = this._addUser(m[1]);
          u.desc = m[2]; u.conn = m[3]; u.share = Number(m[5] || 0);
          this._usersChanged();
        }
        break;
      }
      case '$NickList': arg.split('$$').filter(Boolean).forEach((n) => this._addUser(n)); this._usersChanged(); break;
      case '$OpList':
        // PtokaX names only the new operators when one comes in
        this.ops = new Set([...(this.isPtokax ? this.ops : []), ...arg.split('$$').filter(Boolean)]);
        this.ops.forEach((n) => this._addUser(n));
        this._usersChanged();
        break;
      case '$Quit': this.users.delete(arg); if (this.isPtokax) this.ops.delete(arg); this._usersChanged(); break;
      case '$UserIP': arg.split('$$').filter(Boolean).forEach((p) => { const [n, ip] = p.split(' '); if (this.users.has(n)) this.users.get(n).ip = ip; }); this._usersChanged(); break;
      case '$To:': {
        const m = arg.match(/^\S+ From: (\S+) \$<([^>]+)> ([\s\S]*)$/);
        if (m) this._chat(m[1], unescapeText(m[3]), true);
        break;
      }
      case '$ForceMove': this.refused = true; this.emit('status', { state: 'error', text: 'Hub redirected us to ' + arg }); break;
      case '$HubTopic': this.emit('topic', unescapeText(arg)); break;
      default: break; // $Search, $ConnectToMe, $Supports etc. are not needed for admin work
    }
  }

  _addUser(nick) {
    if (!this.users.has(nick)) this.users.set(nick, { nick, desc: '', share: 0 });
    return this.users.get(nick);
  }

  _usersChanged() {
    clearTimeout(this._ut);
    this._ut = setTimeout(() => {
      const list = [...this.users.values()].map((u) => ({ ...u, op: this.ops.has(u.nick) }));
      this.emit('users', list);
    }, 150);
  }

  // May this sender be the hub's own bot (its nick not known yet)?
  _maybeHubBot(sender) { return this.ops.has(sender) || !this.users.has(sender); }

  // noSender: hub text without a nick (ADC only); it can still answer a hub command.
  _chat(from, text, pm, noSender = false) {
    if (this.pxProbe && !this.pxMyIp && from && from === this.hubSecurity && /^[^\n]*: [\da-f]*[.:][\da-f.:]+$/i.test(text)) { this.pxProbe = false; return; } // the answer to the connection check
    if (/Protocol flood detected/.test(text)) this._flooded();
    this.emit('chat', { from, text: this.isYnhub ? ynhub.forChat(this, text) : text, pm, time: Date.now() });
    // Hand the message to whoever is waiting for a command reply
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      if (w.waiting) continue; // its command has not been sent yet
      if (noSender ? w.hubText && w.hubText(text) : w.accept(from, text, pm)) {
        this.waiters.splice(i, 1);
        clearTimeout(w.timer);
        if (!this.hubSecurity && !w.from) this.hubSecurity = from;
        w.resolve({ from, text, pm });
        return;
      }
    }
  }

  _paced(send) { if (this.isYnhub) this.pacer.run(send); else send(); }

  // Verlihub's flood limits leave operators alone, unless the hub's owner changed that (opts.slow: this hub banned us for it before).
  _limited() { return !this.isYnhub && !this.isPtokax && !this.isUhub && (!!this.opts.slow || !this.ops.has(this.opts.nick)); }
  _flooded() { if (!this.opts.slow) { this.opts.slow = true; this.emit('flooded'); } }
  // Runs `send` when the hub allows another line; `w` (who waits for the answer) starts its clock only then.
  _inTurn(pacer, w, send) {
    w.waiting = true;
    pacer.run(() => { w.waiting = false; send(); w.start(); });
  }

  say(text) { if (this._limited()) this.chatPacer.run(() => this._sayNow(text)); else this._paced(() => this._sayNow(text)); }
  _sayNow(text) { this._raw(`<${this.opts.nick}> ${escapeText(text.replace(/\r?\n/g, '\r\n'))}|`); }

  pm(nick, text) {
    const send = () => this._pmNow(nick, text);
    if (this._limited()) this.pmPacer.run(send); else this._paced(send);
  }
  _canPm() {} // ADC: throws if the nick is not here
  _pmNow(nick, text) {
    const n = this.opts.nick;
    this._raw(`$To: ${nick} From: ${n} $<${n}> ${escapeText(text.replace(/\r?\n/g, '\r\n'))}|`);
  }

  // Send a chat line and wait for the reply from the hub's security bot
  // (or from a given nick, used when triggering a doc to read its text).
  request(text, { from, timeout = 8000, accept: own, hubText, match, direct = false } = {}) {
    if (!hubText) hubText = match ? (t) => match.test(t || '') : () => true;
    const run = () => new Promise((resolve, reject) => {
      if (!this.loggedIn) return reject(new Error('Not connected'));
      const me = this.opts.nick;
      const accept = own || ((sender, t) => {
        if (!sender || sender === me || (match && !match.test(t || ''))) return false; // match: only a message that looks like the answer
        if (Array.isArray(from)) return from.includes(sender);
        if (from) return sender === from;
        if (this.hubSecurity) return sender === this.hubSecurity;
        return this._maybeHubBot(sender);
      });
      const w = { accept, hubText, resolve, reject, from };
      w.start = () => {
        w.timer = setTimeout(() => {
          this.waiters.splice(this.waiters.indexOf(w), 1);
          reject(new Error('The hub did not answer in time'));
        }, timeout);
      };
      this.waiters.push(w);
      if (this._limited()) this._inTurn(this.chatPacer, w, () => this._sayNow(text));
      else { w.start(); if (direct) this._sayNow(text); else this.say(text); }
    });
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  // Wait (without sending anything) for a later message from the hub bot whose text matches.
  waitMessage(match, timeout = 90000) {
    return new Promise((resolve, reject) => {
      const me = this.opts.nick;
      const w = { accept: (sender, text) => sender && sender !== me && (!this.hubSecurity || sender === this.hubSecurity) && match.test(text || ''), hubText: (text) => match.test(text || ''), resolve, reject, from: 'wait' };
      w.timer = setTimeout(() => { this.waiters.splice(this.waiters.indexOf(w), 1); reject(new Error('No result from the hub yet — check Chat & console later')); }, timeout);
      this.waiters.unshift(w);
    });
  }

  // Send a private message to a nick (e.g. the AI bot) and wait for its private reply whose text matches.
  // `from` lists other nicks the answer may come from (e.g. the bot's new nick right after renaming it).
  pmRequest(nick, text, { match, timeout = 15000, from = [] } = {}) {
    const senders = [nick, ...from];
    const run = () => new Promise((resolve, reject) => {
      if (!this.loggedIn) return reject(new Error('Not connected'));
      const w = { accept: (sender, t, pm) => pm && senders.includes(sender) && (!match || match.test(t || '')), resolve, reject, from: nick };
      w.start = () => {
        w.timer = setTimeout(() => {
          this.waiters.splice(this.waiters.indexOf(w), 1);
          reject(new Error(`${nick} did not answer`));
        }, timeout);
      };
      if (this._limited()) { this._canPm(nick); this._inTurn(this.pmPacer, w, () => this._pmNow(nick, text)); } else { this.pm(nick, text); w.start(); }
      this.waiters.push(w);
    });
    // Own queue: waiting for a slow (or silent) bot must never hold up hub commands.
    const q = this.pmQueue || Promise.resolve();
    const p = q.then(run, run);
    this.pmQueue = p.catch(() => {});
    return p;
  }

  command(cmdline, opts) { return this.isYnhub ? ynhub.command(this, cmdline) : this.isPtokax ? ptokax.command(this, cmdline) : this.request(this.opts.cmdPrefix + cmdline, opts); }
}

module.exports = { NmdcClient, lockToKey, escapeText, unescapeText };
