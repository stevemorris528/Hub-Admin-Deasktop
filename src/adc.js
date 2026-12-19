// ADC (and ADCS) hub client for administering a hub. Same functions and events as NmdcClient,
// so the rest of the app works the same on both kinds of hub. Modelled on the Android app's admin panel.

const crypto = require('crypto');
const { NmdcClient } = require('./nmdc');
const uhub = require('./uhub');
const { tiger, b32enc, b32dec } = require('./tiger');

const BS = String.fromCharCode(92); // backslash
const esc = (s) => String(s).split(BS).join(BS + BS).split(' ').join(BS + 's').split('\n').join(BS + 'n');
function unesc(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== BS) { out += s[i]; continue; }
    const c = s[++i];
    out += c === 's' ? ' ' : c === 'n' ? '\n' : c === undefined ? '' : c;
  }
  return out;
}
const newPid = () => b32enc(crypto.randomBytes(24));
const named = (params, code) => { const p = params.find((x) => x.startsWith(code)); return p === undefined ? undefined : p.slice(2); };

const STATUS = { 11: 'Hub is full', 12: 'Hub is disabled', 21: 'Nick is invalid', 22: 'Nick is already taken', 23: 'Wrong password for this nick',
  24: 'Already connected to this hub', 25: 'Access denied', 26: 'Only registered users can log in', 27: 'The hub refused our ID', 31: 'Permanently banned',
  32: 'Temporarily banned', 43: 'The hub needs more user info', 45: 'The hub needs a feature this app does not have' };
const RETRY_OK = ['11', '12', '24']; // login refusals worth trying again later

class AdcClient extends NmdcClient {
  constructor(opts) {
    super({ ...opts, encoding: 'utf8' });
    this.sids = new Map(); // SID -> { NI, DE, SS, CT, I4 … }
    this.bots = new Set();
    this.sid = '';
    this.hubName = '';
    this.isUhub = false; // known from the hub's own details, sent before we log in
    this.pacer = new uhub.Pacer();
  }

  _hello() { this._raw('HSUP ADBASE ADTIGR\n'); }
  // The hub sends every INF back to everyone, us included. uHub only sends back what changed, so there the free slots go 0, 1, 0 …
  _askHub() {
    this.ask = !this.ask;
    this._raw(`BINF ${this.sid} ${this.isUhub ? 'FS' + (this.ask ? 0 : 1) : 'SL1'}\n`);
  }
  _maybeHubBot(sender) { return this.bots.has(sender) || super._maybeHubBot(sender); }

  _onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    let i;
    while ((i = this.buf.indexOf(0x0a)) !== -1) {
      const line = this._dec(this.buf.subarray(0, i)).replace(/\r$/, '');
      this.buf = this.buf.subarray(i + 1);
      if (line) this._handle(line);
    }
  }

  _refuse(text, final) {
    if (final) this.refused = true;
    this.emit('status', { state: 'error', text });
  }

  _handle(line) {
    const part = line.split(' ');
    const cmd = part[0];
    const type = cmd[0];
    let n = 1; let from = '';
    if ('BDEF'.includes(type)) from = part[n++] || '';
    if (type === 'D' || type === 'E') n++; // the receiver
    if (type === 'F') n++; // the feature list
    const p = part.slice(n).map(unesc);
    switch (cmd) {
      case 'ISID': this.sid = p[0] || ''; this._sendInf(); break;
      case 'IINF': {
        const ni = named(p, 'NI'); const de = named(p, 'DE');
        if (/^uhub$/i.test(named(p, 'AP') || '') || /^uhub\b/i.test(named(p, 'VE') || '')) this.isUhub = true;
        if (ni) { this.hubName = ni; this.emit('hubname', ni); }
        if (de !== undefined) this.emit('topic', de);
        break;
      }
      case 'IGPA':
        if (!this.opts.password) { this._refuse('This nick is registered on the hub: enter its password', true); this.disconnect(); break; }
        this._raw('HPAS ' + b32enc(tiger(Buffer.concat([Buffer.from(this.opts.password, 'utf8'), b32dec(p[0])]))) + '\n');
        break;
      case 'ISTA': this._status(p); break;
      case 'IQUI': this._quit(p); break;
      case 'BINF': this._inf(from, p); break;
      case 'BMSG': this._chat(this._nick(from), (named(p.slice(1), 'ME') === '1' ? '* ' : '') + (p[0] || ''), false); break;
      case 'IMSG': {
        // Hub text. "<nick> text" comes from a hub bot that isn't in the user list; anything else has no sender.
        const m = (p[0] || '').match(/^<([^>\s]+)> ([\s\S]*)$/);
        if (m) this._chat(m[1], m[2], false); else this._chat('', p[0] || '', false, true);
        break;
      }
      case 'EMSG': case 'DMSG':
        if (from === this.sid) break; // the hub's copy of our own PM
        this._chat(this._nick(from), p[0] || '', named(p.slice(1), 'PM') !== undefined);
        break;
      default: break; // searches, transfers and menus are not needed for admin work
    }
  }

  _status(p) {
    const code = p[0] || '';
    if (!/^[0-9]{3}$/.test(code) || code[0] !== '2') return;
    const what = STATUS[Number(code.slice(1))];
    const text = what ? what + (p[1] && p[1] !== what ? ` (${p[1]})` : '') : p[1] || 'The hub refused the connection';
    this.failed = text;
    if (/Protocol flood detected/.test(text)) this._flooded();
    this._refuse(text, !this.loggedIn && !RETRY_OK.includes(code.slice(1)));
    if (this.loggedIn) this.disconnect();
  }

  _quit(p) {
    if (p[0] !== this.sid) {
      const u = this.sids.get(p[0]);
      this.sids.delete(p[0]);
      if (u) this._forget(u.NI);
      return;
    }
    const rest = p.slice(1);
    const tl = Number(named(rest, 'TL')); const rd = named(rest, 'RD'); const why = named(rest, 'MS');
    if (tl > 0) this.retryAfter = tl;
    const final = !!rd || tl === -1;
    if (rd) this._refuse('Hub redirected us to ' + rd, true);
    else if (!this.failed || final) this._refuse('Disconnected by the hub' + (why ? ': ' + why : ''), final);
    this.disconnect();
  }

  _forget(nick) {
    if (!nick) return;
    this.users.delete(nick); this.ops.delete(nick); this.bots.delete(nick);
    this._usersChanged();
  }

  _nick(sid) { return (this.sids.get(sid) || {}).NI || ''; }

  _sendInf() {
    const id = b32enc(tiger(b32dec(this.opts.pid)));
    this._raw(`BINF ${this.sid} ID${id} PD${this.opts.pid} NI${esc(this.opts.nick)} DEHub\\sadmin\\sclient SS0 SF0 SL1 FS1 HN0 HR0 HO1 VEVHAdmin\\s1.0\n`);
  }

  // A user's details, or a change to some of them.
  _inf(sid, p) {
    const u = this.sids.get(sid) || {};
    const old = u.NI;
    for (const x of p) { const k = x.slice(0, 2); if (x.length > 2) u[k] = x.slice(2); else delete u[k]; }
    this.sids.set(sid, u);
    if (!u.NI) return;
    if (old && old !== u.NI) this._forget(old);
    const ct = Number(u.CT || 0);
    if (!(ct & 32)) { // 32 = the hub itself
      const w = this._addUser(u.NI);
      w.desc = u.DE || ''; w.share = Number(u.SS || 0);
      if (u.I4) w.ip = u.I4;
      if (ct & 28) this.ops.add(u.NI); else this.ops.delete(u.NI);
      if (ct & 1) this.bots.add(u.NI); else this.bots.delete(u.NI);
      this._usersChanged();
    }
    if (sid === this.sid && !this.loggedIn) { // our own details come last: we're in
      this.loggedIn = true;
      this.opts.nick = u.NI;
      this.emit('status', { state: 'online', text: ct & 28 ? 'Logged in as operator' : 'Logged in' });
    }
  }

  // Chat and PMs. uHub drops lines that come too fast, so there they wait their turn.
  _chatLine(s) { if (this.isUhub) this.pacer.run(() => this._raw(s)); else this._raw(s); }

  disconnect() { this.pacer.stop(); super.disconnect(); }

  command(line, opts) { return this.isUhub ? uhub.command(this, line, opts) : super.command(line, opts); }

  say(text) { if (this._limited()) this.chatPacer.run(() => this._sayNow(text)); else this._sayNow(text); }
  _sayNow(text) { this._chatLine(`BMSG ${this.sid} ${esc(text.replace(/\r\n/g, '\n'))}\n`); }

  pm(nick, text) {
    this._canPm(nick);
    if (this._limited()) this.pmPacer.run(() => this._pmNow(nick, text)); else this._pmNow(nick, text);
  }
  _canPm(nick) { if (![...this.sids.values()].some((u) => u.NI === nick)) throw new Error(`${nick} is not in the hub's user list`); }
  _pmNow(nick, text) {
    const sid = [...this.sids].find(([, u]) => u.NI === nick);
    if (!sid) return; // left while the message waited its turn
    this._chatLine(`EMSG ${this.sid} ${sid[0]} ${esc(text.replace(/\r\n/g, '\n'))} PM${this.sid}\n`);
  }
}

module.exports = { AdcClient, newPid, esc, unesc };
