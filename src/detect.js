// Finds out what kind of hub is at an address: NMDC or ADC, encrypted (TLS) or plain.
// Encrypted is tried first; plain is tried only if the hub's port turns out not to speak TLS.
// Before that, listen on a plain connection without sending anything: YnHub takes an encrypted greeting for junk and bans
// the address for a while, so if YnHub is what answers, no encrypted try is made.
// An NMDC hub speaks first ("$Lock …"). An ADC hub waits for us ("HSUP …") and then answers ("ISUP …").

const net = require('net');
const tls = require('tls');

const HELLO = 'HSUP ADBASE ADTIGR\n';
const ms = (name, dflt) => Number(process.env[name]) || dflt;

function detect({ host, port, tlsOnly }) {
  let cur = null; let cancelled = false; let abort = () => {};

  // -> { proto, sock, head, hello } ; rejects with e.noTls when TLS itself is what failed
  const attempt = (secure) => new Promise((resolve, reject) => {
    let head = Buffer.alloc(0); let tcp = false; let ready = false; let hello = false; let timer;
    const sock = secure
      ? tls.connect({ host, port, rejectUnauthorized: false, ...(net.isIP(host) ? {} : { servername: host }) })
      : net.connect({ host, port });
    cur = sock;
    const end = (fn, v) => {
      clearTimeout(timer);
      sock.removeAllListeners('data'); sock.removeListener('error', onError); sock.removeListener('close', onClose);
      fn(v);
    };
    const fail = (text, noTls) => { sock.on('error', () => {}); sock.destroy(); end(reject, Object.assign(new Error(text), { noTls })); };
    const onError = (e) => fail(e.message, secure && tcp && !ready);
    const onClose = () => fail(ready ? 'The hub closed the connection' : 'Could not connect to the hub', secure && tcp && !ready);
    abort = () => fail('Cancelled');
    sock.on('error', onError); sock.on('close', onClose);
    sock.once('connect', () => {
      tcp = true;
      if (secure) { clearTimeout(timer); timer = setTimeout(() => fail('No encrypted connection', true), ms('VHADMIN_TLS_MS', 6000)); } else opened();
    });
    if (secure) sock.once('secureConnect', opened);
    timer = setTimeout(() => fail('The hub did not answer'), 15000);
    function opened() {
      ready = true; clearTimeout(timer);
      sock.on('data', (d) => {
        head = Buffer.concat([head, d]);
        const first = head[0];
        if (hello && (first === 0x0a || first === 0x0d)) { head = head.subarray(1); if (!head.length) return; }
        const nmdc = head[0] !== 0x49; // 'I' = ADC
        sock.pause();
        if (nmdc && hello) { // a slow NMDC hub: it got our ADC greeting, so start again with a clean connection
          sock.on('error', () => {}); sock.destroy();
          return end(resolve, { proto: 'nmdc' });
        }
        end(resolve, { proto: nmdc ? 'nmdc' : 'adc', sock, head, hello });
      });
      timer = setTimeout(() => {
        hello = true; sock.write(HELLO);
        timer = setTimeout(() => fail('This does not look like an NMDC or ADC hub'), 10000);
      }, ms('VHADMIN_LOCK_MS', 3000));
    }
  });

  // -> { proto, sock, head, hello } when YnHub or PtokaX greets us, else null. (PtokaX has no TLS, and limits how often you may connect.)
  const peek = () => new Promise((resolve) => {
    let head = Buffer.alloc(0); let timer;
    const sock = net.connect({ host, port });
    cur = sock;
    const end = (v) => { clearTimeout(timer); sock.removeAllListeners(); if (!v) { sock.on('error', () => {}); sock.destroy(); } resolve(v); };
    abort = () => end(null);
    sock.on('error', () => end(null)); sock.on('close', () => end(null));
    sock.on('connect', () => { clearTimeout(timer); timer = setTimeout(() => end(null), ms('VHADMIN_PEEK_MS', 1500)); });
    timer = setTimeout(() => end(null), 15000);
    sock.on('data', (d) => {
      head = Buffer.concat([head, d]);
      if (head.indexOf(0x7c) === -1 && head.length < 1024) return;
      if (!/^\$Lock [^|]* Pk=(?:YnHub|PtokaX)/.test(head.toString('latin1'))) return end(null);
      sock.pause();
      end({ proto: 'nmdc', sock, head, hello: false });
    });
  });

  const run = async () => {
    const yn = tlsOnly ? null : await peek();
    if (cancelled) { if (yn) yn.sock.destroy(); throw new Error('Cancelled'); }
    if (yn) return { ...yn, tls: false };
    try { return { ...(await attempt(true)), tls: true }; } catch (e) {
      if (cancelled || !e.noTls) throw e;
      if (tlsOnly) throw new Error('This hub does not accept an encrypted connection on that port');
    }
    return { ...(await attempt(false)), tls: false };
  };
  return { done: run(), cancel: () => { cancelled = true; abort(); } };
}

module.exports = { detect };
