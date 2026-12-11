# AI bot control protocol (Verlihub Admin ⇄ bot script)

The **AI bot** page in Verlihub Admin controls the bot by private message (PM) over the app's normal hub login. The bot script on the hub must answer these PMs exactly as described here. Nothing else is needed: no web server, no extra port.

## Message format

- **App → bot:** one PM to the bot's nick: `botctl <command> [arguments]`
- **Bot → app:** one PM back to the same user. The first line is `OK <command>`, or `ERR <command> <reason in plain words>`. Any values follow on their own lines as `name = value`.
- **Escaping:** every value fits on one line. A backslash is sent as `\\`, a new line as `\n` and a tab as `\t`. The app escapes values it sends the same way, and the bot must unescape them.
- **Timing:** the app waits up to 15 seconds for an answer (60 seconds for `test`).
- **Silence:** the bot must ignore `botctl` PMs from anyone below Operator (class 3). It must not reply to them at all.
- Lines that don't start with `botctl` are normal chat for the bot and have nothing to do with this protocol.

## Rights — the bot checks the class itself

The bot checks the sender's class on the hub every time, because the app is not the only lock.

| Sender class | Allowed |
|---|---|
| Master (10) | everything |
| Operator to Admin (3–5) | `status` only |
| below 3 | nothing (no reply) |

Refuse anything else with `ERR <command> Only Master class can do this`.

## Commands

### `botctl status`
Allowed for class 3 and up.
```
OK status
running = yes                     yes / no
can_edit = yes                    yes if the sender is Master, otherwise no
enabled = yes                     the four main switches
welcome_on = yes
notice_on = no
tls_reminder_on = yes
docs_updated = 2026-11-29 14:02   last GitHub docs update, free text
spend_today = 0.42                money spent, any currency, plain numbers
spend_month = 6.10
spend_cap_day = 2.00              0 = no cap
spend_cap_month = 20.00
key = …1a2b                       last 4 characters of the API key, or: none
paused = monthly cap reached      why the bot turned itself off (empty if it didn't)
```
For a non-Master sender, the bot may leave out the spend lines and `key`. The app hides them anyway.

### `botctl get`
Master only. Returns **every** setting the bot has, as `name = value`, in any order. The app shows the settings below with proper controls. **Any other setting the bot returns automatically gets a text box under "Other settings"**, so new settings need no app update.

| Name | Type | Meaning |
|---|---|---|
| `enabled` | yes/no | Bot on or off |
| `welcome_on` | yes/no | Send the welcome message |
| `notice_on` | yes/no | Send the timed notice |
| `tls_reminder_on` | yes/no | Send the TLS reminder |
| `nick` | text | Bot nick on the hub |
| `description` | text | Bot description in the user list |
| `nmdcs_address` | text | Secure address used in messages, e.g. `nmdcs://hub.example.com:411` |
| `notice_interval` | minutes | How often the timed notice goes out |
| `tls_reminder_interval` | minutes | How often the TLS reminder goes out |
| `min_class` | number | Lowest class allowed to chat with the bot (-1, 0, 1, 2, 3, 4, 5, 10) |
| `cooldown` | seconds | Wait time per user between questions, 0 = none |
| `spend_cap_day` | number | Daily spend cap, 0 = no cap |
| `spend_cap_month` | number | Monthly spend cap, 0 = no cap |
| `log_size` | number | How many replies the log keeps |
| `personality` | long text | How the bot talks and behaves |
| `welcome_text` | long text | The welcome message |
| `notice_text` | long text | The timed notice |
| `tls_reminder_text` | long text | The TLS reminder |

Yes/no values are `yes` or `no`. **Never** include the API key in `get`.

### `botctl set <name> <value>`
Master only. Change one setting **and store it permanently**, so it survives a bot or hub restart. Apply it straight away, with no restart. The value is escaped and runs to the end of the line, and it may be empty.
```
OK set
<name> = <value as now stored>
```
The app compares the returned value with what it sent, then runs `get` to read it back. Anything that doesn't match is shown to the user as a red error. If a value is wrong or unknown, answer `ERR set <reason>`, for example `ERR set notice_interval must be a number of minutes`.

### `botctl setkey <key>`
Master only. Replace the API key. Store it in a file that only the bot's own system account can read. **Never** echo the key, log it, or include it in `get`.
```
OK setkey
key = …1a2b
```
The app only sends this when its hub connection is encrypted (`nmdcs://`, TLS). The bot should also refuse `setkey` from a user who isn't connected with TLS, if the hub can tell it that.

### `botctl log [count]`
Master only. The latest replies, newest first. Each line has 4 tab-separated parts, and each part is escaped:
```
OK log
2026-11-29 14:05<TAB>alice<TAB>how do I share?<TAB>Go to Settings > Sharing…
```

### `botctl test <message>`
Master only. Answer the message as the bot would, but send the answer only back to the requester, never to the hub.
```
OK test
reply = <escaped answer>
cost = 0.0012                     optional
```

## Quiz (added 30 Nov 2026)

All Master only. The reply's first line is `OK quiz <sub>` or `ERR quiz <reason>`.

| Command | Reply |
|---|---|
| `botctl quiz status` | `running`, and while running: `question`, `questions` (a number or `timed`), `started_by`, `auto`, `game_players` (a number or `not set`), `players`, `ends_in_seconds` (timed games only). Always: `next_auto_in_seconds` (a number or `off`), `bank_size`, `bank_downloading`, `scoreboard_players` |
| `botctl quiz start` | `OK quiz start` + status lines |
| `botctl quiz stop` | `OK quiz stop`, or `ERR quiz no quiz is running` |
| `botctl quiz scores` | one line per player: `nick<TAB>points<TAB>games<TAB>wins<TAB>beat_chaser` |
| `botctl quiz reset_scores` | `OK quiz reset_scores` |

Quiz settings go through `botctl get` / `botctl set`. Out-of-range values give `ERR set <name> must be from X to Y`.

| Setting | Range |
|---|---|
| `quiz_enabled`, `quiz_chaser`, `quiz_players_can_start`, `quiz_instant`, `quiz_anyone_can_stop` | yes/no |
| `quiz_auto_interval_minutes` | 0–1440 (0 = off) |
| `quiz_players` | 0–50 (0 = not set, 1 = one-player game) |
| `quiz_questions` | 1–200 |
| `quiz_duration_minutes` | 0–240 (0 = use quiz_questions) |
| `quiz_answer_seconds` | 5–300 |
| `quiz_gap_seconds` | 2–600 |
| `quiz_idle_stop` | 0–100 (0 = never stop) |
| `quiz_points_right`, `quiz_points_fastest` | 0–100 |
| `quiz_chaser_accuracy` | 0–100 % |
| `quiz_min_class` | -1–10 |
| `quiz_cooldown_minutes` | 0–1440 |
| `quiz_region` | 2 letters or empty |
| `quiz_bank_size` | 100–15000 |

`#hubdroid refresh` is sent to the bot by PM (Master only). The bot answers in JSON.

## Server stats in `botctl status` (added 30 Nov 2026)

Optional extra lines in the `botctl status` reply, for the dashboard's Hub CPU and Hub RAM tiles. Plain numbers only, no units:

| Line | Meaning |
|---|---|
| `hub_cpu` | CPU used by the Verlihub process, in % of one core, averaged over about the last minute (e.g. `1.4`) |
| `hub_ram` | Memory used by the Verlihub process (resident, RSS), in bytes |
| `sys_cpu` | CPU used by the whole server, in %, averaged over about the last minute |
| `sys_ram_used` | Server memory in use, in bytes (MemTotal minus MemAvailable) |
| `sys_ram_total` | Server memory in total, in bytes |

Sent to Operators and Masters alike. If a value can't be read, leave its line out.

## Hub info text (added 1 Dec 2026)

The bot answers hub questions only from the hub info file (`C:\Hub-Droid\info\hub-info.txt` on the hub PC). Master only.

- **Read:** `botctl get` includes `hub_info = <whole file, escaped>`. It includes the `#` note lines. The app always reads it fresh, because it can also be edited in Notepad.
- **Replace:** `botctl set hub_info <escaped text>` gives `OK set` + `hub_info = <whole file now>`.
- **Append:** `botctl set hub_info_add <escaped piece>` gives `OK set` + `hub_info_add = <piece>` + `hub_info_chars = <length of the whole file now>`. The piece is added exactly as sent.
- **Limit:** 20,000 characters, counted after CRLF becomes LF. Over the limit: `ERR set hub_info would be N characters; the limit is 20000.` Nothing is saved.
- **Long text:** the hub limits a user PM to 1,024 characters, so the app:
  1. Cuts the plain text into pieces of at most 700 wire bytes. Escapes, `&#36;`/`&#124;` entities and UTF-8 bytes all count.
  2. Never ends a piece with white space.
  3. Sends the first piece with `hub_info` and the rest with `hub_info_add`, waiting for each OK.
  4. Checks that the final `hub_info_chars` equals the length.
  5. Shows what `get` returns.
  If a piece fails, only part may be saved, and the app says to save again.
