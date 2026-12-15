// Hub commands on a YnHub hub (NMDC). Commands start with "§" (byte A7, so the text must be in a one-byte encoding) and
// are answered by the hub's own bot. The hub first repeats the command ("<bot> [command] §…"), then answers.
// It warns, then kicks, operators who send more than a few chat lines in 10 seconds, commands included.

const PREFIX = '\xa7';
const PACE_COUNT = 3;
const PACE_MS = 10500;
const ANSWER_MS = 25000; // the hub itself pauses for some seconds when it bans somebody who is online
const ECHO_MS = 6000; // how long the first command waits to see whether the hub repeats commands
const QUIET_MS = 2500; // for commands that may have no answer
const QUIET = new Set(['say', 'pmprofile', 'mc', 'pm', 'opm', 'redirectall', 'lock']);
const LISTS_PASSWORDS = new Set(['usershowreg', 'usr']);
const flat = (s) => s.replace(/\s+/g, ' ').trim(); // line ends may come back changed
const ECHO = /^\[[^\]\r\n]*\] \xa7/;
// Commands whose answer has a known shape: only that is taken for the answer, whichever nick the hub sends it from.
const ANSWER = { hubinfo: /Hub Information|Core Information|Userlimit: /, help: /These commands are available to you/ };

// "§cmd", "!cmd" and "cmd" are the same; "+cmd" (the hub's user commands) is sent as it is.
const lineFor = (line) => { const l = line.trim(); return l.startsWith('+') ? l : PREFIX + l.replace(/^[\xa7!$]/, ''); };

// Passwords are hidden wherever the hub's chat is shown.
const DOTS = '••••••';
function maskSecrets(text) {
  return text
    .replace(/(\xa7(?:addreg|ar|useraddreg|uar|usersetpass) \S+ )\S+/gi, '$1' + DOTS)
    .replace(/(\xa7(?:changereg|cr) \S+ \S+ )\S+/gi, '$1' + DOTS)
    .replace(/(with password )\S+( @)/g, '$1' + DOTS + '$2')
    .replace(/(with a new password: ).+/g, '$1' + DOTS)
    .replace(/([Pp]assword of \S+ (?:has been updated to|is):? ).+/g, '$1' + DOTS)
    .replace(/(supply the password )\S+/g, '$1' + DOTS)
    .replace(/^(\xa6 +Pass: ).*$/gm, '$1' + DOTS);
}

// Send one command and wait for the hub bot's answer.
async function command(c, line) {
  const text = lineFor(line);
  const word = text.slice(1).split(/\s+/)[0].toLowerCase();
  const quiet = text[0] === PREFIX && QUIET.has(word);
  const run = async () => {
    await new Promise((go, no) => {
      const gone = () => no(new Error('Disconnected'));
      c.once('closed', gone);
      c.pacer.run(() => { c.removeListener('closed', gone); go(); });
    });
    // The hub may still be greeting you when the first command (help) is sent: a greeting is not its answer.
    const first = word === 'help' && c.echoes === undefined;
    let echoed = text[0] !== PREFIX || !(c.echoes || first); // this hub repeats commands: only what comes after that is the answer
    const bot = c.hubSecurity;
    const accept = (sender, t, pm) => {
      if (sender === c.opts.nick) return false;
      if (ANSWER[word] && !sender) return ANSWER[word].test(t); // some hubs send it as plain hub text, with no nick
      if (!sender) return false;
      if (ECHO.test(t)) { if ((!bot || sender === bot) && flat(t).includes(flat(text))) { c.echoes = true; echoed = true; } return false; }
      if (ANSWER[word]) { // a known shape is the answer, whoever sends it; the help list also shows who the hub's bot really is
        if (!ANSWER[word].test(t)) return false;
        if (word === 'help') c.hubSecurity = sender;
        return true;
      }
      if (bot && sender !== bot) return false;
      if (pm && /^SpamWarning \d/.test(t)) return true;
      return echoed || pm;
    };
    if (LISTS_PASSWORDS.has(word)) c.hideList = true;
    try {
      const r = await c.request(text, { accept, hubText: () => false, timeout: quiet ? QUIET_MS : first ? ECHO_MS : ANSWER_MS, direct: true });
      if (r.pm && /^SpamWarning \d/.test(r.text)) throw new Error('The hub says too many messages were sent at once. Wait a few seconds and try again.');
      return r;
    } catch (e) {
      if (first && !echoed && /did not answer/.test(e.message)) { c.echoes = false; c.hideList = false; return run(); }
      if (quiet && /did not answer/.test(e.message)) return { from: bot, text: '', pm: false };
      throw e;
    } finally { c.hideList = false; }
  };
  const p = (c.ynQueue || Promise.resolve()).then(run, run);
  c.ynQueue = p.catch(() => {});
  return p;
}

// What the chat window may show of a message.
const forChat = (c, text) => { const t = maskSecrets(text); return c.hideList ? t.replace(/^(\xa6 {1,2}\S+\t+ ?).*$/gm, '$1' + DOTS) : t; };

module.exports = { command, forChat, maskSecrets, PREFIX, PACE_COUNT, PACE_MS };
