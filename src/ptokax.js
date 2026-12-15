// Hub commands on a PtokaX hub (NMDC). Answers come from the hub's own bot, which also tells operators what other operators do
// ("*** X has been banned by Y …"). A command PtokaX cannot read (unknown, or a part missing) is shown to everybody as ordinary
// main chat, so such a line is never sent from here. Asking for the user list twice in two minutes disconnects you.

// command: the fewest parts it needs after its name
const COMMANDS = {
  help: 0, passwd: 1, ban: 1, banip: 1, fullban: 1, fullbanip: 1, nickban: 1, tempban: 2, tempbanip: 2, fulltempban: 2, fulltempbanip: 2, nicktempban: 2,
  unban: 1, permunban: 1, tempunban: 1, getbans: 0, getpermbans: 0, gettempbans: 0, clrpermbans: 0, clrtempbans: 0,
  rangeban: 2, fullrangeban: 2, rangetempban: 3, fullrangetempban: 3, rangeunban: 2, rangepermunban: 2, rangetempunban: 2,
  getrangebans: 0, getrangepermbans: 0, getrangetempbans: 0, clrrangepermbans: 0, clrrangetempbans: 0,
  checknickban: 1, checkipban: 1, checkrangeban: 2, drop: 1, getinfo: 1, getipinfo: 1, op: 1, gag: 1, ungag: 1,
  restart: 0, startscript: 1, stopscript: 1, restartscript: 1, restartscripts: 0, getscripts: 0, reloadtxt: 0,
  reguser: 2, addreguser: 3, delreguser: 1, topic: 1, massmsg: 1, opmassmsg: 1, me: 1, myip: 0,
};
const HELP = /^\s*[^\w\s]([a-z]+)\b.* - /gm; // "	!ban <nick> <reason> - …"
const MINE = /^\*\*\* (?:Error|Topic|Mass|Your?\b|Sorry|Syntax|No |Nick |User |IP |Range \S+ is not)/;

// Is this the hub telling operators what somebody else did?
function byOther(t, me) {
  if (!t.startsWith('*** ') || MINE.test(t)) return false;
  const by = t.match(/\bby (\S+?)[.:,]?(?=\s|$)/);
  if (by) return by[1] !== me;
  const who = t.match(/^\*\*\* (\S+) (?:has |removed |successfully |registered |sets |started |stopped |restarted |reload)/);
  return !!who && who[1] !== me;
}

// The hub ignores commands until it has let you in completely, which its first message shows.
async function ready(c) {
  for (let i = 0; i < 50 && !c.pxInfo; i++) await new Promise((r) => setTimeout(r, 100));
  if (!c.pxReady) { await new Promise((r) => setTimeout(r, 500)); c.pxReady = true; }
}

// What the hub says it lets you use. Asked once for each login.
function allowed(c) {
  if (!c.pxHelp) {
    c.pxHelp = ready(c).then(() => send(c, 'help')).then((r) => new Set([...r.text.matchAll(HELP)].map((m) => m[1])));
    c.pxHelp.catch(() => { c.pxHelp = null; });
  }
  return c.pxHelp;
}

async function send(c, line) {
  const text = c.opts.cmdPrefix + line;
  const word = line.split(/\s+/)[0].toLowerCase();
  const me = c.opts.nick;
  const list = /^(?:get|check|help)/.test(word);
  let shown = false;
  const accept = (sender, t, pm) => {
    if (sender === me) { shown = !pm && t.trim() === text.trim(); return shown; }
    if (c.hubSecurity ? sender !== c.hubSecurity : !sender || !c._maybeHubBot(sender)) return word === 'me' && !sender;
    if (word === 'help') return t.search(HELP) >= 0;
    if (word === 'me') return false;
    return !byOther(t, me) && !(list && t.startsWith('*** ') && !MINE.test(t));
  };
  if (word === 'myip') c.pxMyIp = true;
  try {
    const r = await c.request(text, { accept, hubText: () => false });
    if (shown) throw new Error('The hub does not know that command, so it was shown in main chat.');
    return r;
  } catch (e) {
    if (word === 'restart' && /Disconnected/.test(e.message)) return { from: c.hubSecurity, text: 'The hub is restarting.', pm: false };
    throw e;
  } finally { if (word === 'myip') c.pxMyIp = false; }
}

async function command(c, line) {
  line = line.trim().replace(/^[!+]/, '');
  const [word, ...rest] = line.split(/\s+/);
  const w = word.toLowerCase();
  if (w in COMMANDS && w !== 'help') {
    if (rest.length < COMMANDS[w]) throw new Error(`"${w}" needs more than that. It was not sent.`);
    const ok = await allowed(c);
    if (!ok.has(w)) throw new Error(`Your account on this hub may not use "${w}". It was not sent.`);
  }
  return send(c, line);
}

// Kick, disconnect and redirect are not chat commands on PtokaX.
async function act(c, what, nick, addr = '', msg = '') {
  const bad = /[\s$|]/;
  if (!nick || bad.test(nick)) throw new Error('That nick cannot be used.');
  let raw;
  if (what === 'kick') raw = `$Kick ${nick}|`;
  else if (what === 'close') raw = `$Close ${nick}|`;
  else if (what === 'redirect') {
    if (!addr || bad.test(addr)) throw new Error('Enter the hub address, without spaces.');
    raw = `$OpForceMove $Who:${nick}$Where:${addr}$Msg:${msg.replace(/\$/g, '&#36;').replace(/\|/g, '&#124;')}|`;
  } else throw new Error('Unknown action');
  const n = nick.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const answer = c.waitMessage(new RegExp(`^(?:\\*\\*\\* )?(?:You (?:are not|can)|Error|.*(?:^|\\s)${n}(?:\\s|$))`), 4000);
  c._raw(raw);
  return answer.then((r) => r.text, (e) => { if (/Disconnected/.test(e.message)) throw e; return ''; });
}

// The hub's accounts, from the script hubadmin.lua on the hub. Asked by PM, so that a hub without the script shows it to nobody.
async function accounts(c) {
  await ready(c);
  let r;
  try { r = await c.pmRequest(c.hubSecurity || 'PtokaX', '!accounts', { match: /^(?:Hub accounts \(\d+\)|You are not allowed)/, timeout: 6000 }); } catch (e) {
    if (/did not answer/.test(e.message)) return null; // no script
    throw e;
  }
  if (!/^Hub accounts/.test(r.text)) throw new Error(r.text.trim());
  return r.text.split(/\r?\n/).slice(1).map((l) => l.split('\t')).filter((x) => x.length === 2).map(([nick, profile]) => ({ nick, profile: profile.trim() }));
}

// Change one account, also through hubadmin.lua. what: profile, pass or rename.
async function editAccount(c, what, nick, value) {
  value = String(value).trim();
  if (!['profile', 'pass', 'rename'].includes(what) || !nick || /[\s$|<>]/.test(nick) || !value || /[$|\r\n]/.test(value) || (what !== 'profile' && /\s/.test(value))) throw new Error('That cannot be used. Nothing was changed.');
  await ready(c);
  let r;
  try { r = await c.pmRequest(c.hubSecurity || 'PtokaX', `!acc${what} ${nick} ${value}`, { match: /^Hub account(?: error)?: /, timeout: 6000 }); } catch (e) {
    if (/did not answer/.test(e.message)) throw new Error('The hub did not answer. Its script hubadmin.lua may be old: put the new one on the hub and restart it on the Scripts page.');
    throw e;
  }
  const text = r.text.trim().replace(/^Hub account(?: error)?: /, '');
  if (/^Hub account error/.test(r.text)) throw new Error(text);
  return text;
}

// The hub's first message: "This hub is running PtokaX DC Hub 0.5.3.0 (UpTime: 0 days, 0 hours, 3 minutes / Users: 4)"
function greeting(text) {
  const m = text.match(/PtokaX DC Hub (\S+) \(\D*(\d+)\D+(\d+)\D+(\d+)/);
  return m && { version: m[1], started: Date.now() - ((Number(m[2]) * 24 + Number(m[3])) * 60 + Number(m[4])) * 60000 };
}

// Settings, MOTD, profiles and script order, through hubadmin.lua (commands starting !ha). Returns the answer text.
async function admin(c, line) {
  if (!/^!ha[a-z]+( |$)/.test(line) || /[\r\n]/.test(line)) throw new Error('That cannot be used. Nothing was changed.');
  await ready(c);
  let r;
  try { r = await c.pmRequest(c.hubSecurity || 'PtokaX', line, { match: /^Hub (?:settings:|MOTD:|profiles:|admin(?: error)?: )/, timeout: 8000 }); } catch (e) {
    if (/did not answer/.test(e.message)) throw new Error('The hub did not answer. Put the newest hubadmin.lua in the PtokaX scripts folder and start (or restart) it on the Scripts page.');
    throw e;
  }
  if (/^Hub admin error: /.test(r.text)) throw new Error(r.text.replace(/^Hub admin error: /, '').trim());
  return r.text;
}

module.exports = { command, act, accounts, editAccount, admin, allowed, greeting, byOther, COMMANDS };
