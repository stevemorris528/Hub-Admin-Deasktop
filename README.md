# Hub Admin

A Windows app for running Direct Connect hubs. It logs in to your hub with your operator account, the same way a DC++ client does, so it works from any PC.

It works out what software the hub runs and shows only the pages that fit it:

| Hub | What you can manage |
|---|---|
| **Verlihub** | MOTD and docs, welcome PM, users, registered users, bans, user rights, finding users, connection types, client rules, hublists, redirects, scripts and their settings, plugins, hub tools, hub settings |
| **uHub** | Users, registered users, hub settings (the app must be able to open the hub's `uhub.conf` file) |
| **YnHub** | Users, accounts and their allowed IPs, bans, text commands, hub settings |
| **PtokaX** | Users, accounts, bans, scripts and their order, hub settings, redirects, hublists, MOTD, profiles |

Every hub also has a dashboard, an AI bot page, main chat, private messages and a command console. You can have several hubs open at once, each in its own tab.

Saved passwords are encrypted with your Windows account.

## Install

1. Download the zip from **Releases**, on the right of this page.
2. Extract it to a folder.
3. Run **Hub Admin.exe**.

You need an account on the hub with operator rights. What you can change depends on that account's level.

## PtokaX script

For the accounts, hub settings, redirects, hublists, MOTD and profiles pages, and to change the script order, a PtokaX hub needs a small script called `hubadmin.lua`. It has its own repository: **ptokax-hubadmin**.

## AI bot

The AI bot page controls a bot script running on the hub. [BOT-PROTOCOL.md](BOT-PROTOCOL.md) describes the messages that script must answer.

## Run from the source code

You need Node.js. Double-click `start.bat`, or run:

    npm install
    npm start
