# Shellder

[![Build](https://github.com/Phantom1003/Shellder/actions/workflows/build.yml/badge.svg)](https://github.com/Phantom1003/Shellder/actions/workflows/build.yml)

**Shellder keeps your SSH connections warm.** It is a small menu bar app for
macOS and Linux that holds `ssh -M -N` master connections open in the
background, so every later `ssh`, `scp`, `rsync` or VS Code Remote session
reuses the socket and connects instantly, with no password, passphrase or
one-time code to type.

When a master has to be (re)established, Shellder answers the prompts itself
from your keychain, including TOTP codes, and only shows a dialog for things
it cannot answer, such as an unknown host key.

<img src="docs/images/en/front-main.png" width="720" alt="The Host Settings window: the host list with a status dot per host, and the selected host's page with its connection, tools, stored credentials and effective ssh configuration">

<img src="docs/images/en/front-console.png" width="720" alt="A Console window: the hosts on the left with one host's card open on its recent directories, a shell on the host in the middle, and the Status panel with its load, CPU, memory, GPUs and disks on the right">

## Why

Servers behind a jump host, a VPN that drops every few hours, a login that
needs a password *and* a 2FA code: every hop costs a prompt, and ControlMaster
only helps while a master is alive. Shellder keeps the master alive for you,
reconnects it with back-off when the link drops, and puts every host's
connection and lock in the menu bar.

## Features

- Your `~/.ssh/config` is the only configuration. Shellder lists every
  `Host` block (following `Include`), resolves it with `ssh -G` and never
  writes to the file.
- One button connects a host: the master stays up as long as the
  connection lasts, or until you disconnect it. A failed login ends the
  attempt instead of hammering the server.
- A lock per host. A locked host is reconnected with back-off when the
  link drops and comes back when Shellder starts. Disconnecting it, or a
  failed attempt, clears the lock.
- A per-host keep-alive mode for servers that reject session-less
  connections.
- A Console for the work. A task holds what it takes, on any hosts:
  shells, tmux sessions and file previews, in tabs and splits, all back
  after a restart. The hosts are listed on the left, each with a card
  of its load and its recent directories; on the right is what the host is
  doing: load, CPU, memory, GPUs, disks, network, the busiest processes, its
  tmux sessions, containers and ports. A terminal goes through the master
  when it is up and on a login of its own otherwise, with the prompts
  answered for you either way.
- A file browser per host. The host's directory tree next to your own:
  drag a file from one side to the other and it is copied, with the
  progress underneath; a copy that stopped halfway goes on from where it
  was. Click a column to sort by name, date modified or size. A host
  without a master is read and written through a single login that stays
  open.
- Secrets in the keychain, in a single item, so the keychain asks for
  permission at most once (the login keychain on macOS, the Secret Service
  on Linux).
- Prompts answered for you. Every ssh Shellder starts gets its own
  pseudo-terminal, and passwords, key passphrases and TOTP codes are typed
  into it for you. Unknown host keys are shown with their fingerprint for
  you to accept.
- Starts at login, can run in the background. Closing the window quits by
  default; switch "Run in background" on and it keeps the connections alive
  instead, with the menu bar icon to bring it back.
- The same binary is also a CLI. It can list hosts, lock them, show status
  and store secrets from a terminal. Nothing in it reads a secret back out.

## Quick start

Requires macOS 13 or later, or a Linux desktop with webkit2gtk 4.1.
`build.sh` installs whatever else is missing: Rust, the Tauri CLI and, on
Linux, the development packages the build needs (apt, dnf, pacman or
zypper). `./build.sh --deps` does only that.

```bash
git clone https://github.com/Phantom1003/Shellder.git
cd Shellder
./build.sh --install   # macOS: builds build/Shellder.app, copies it to ~/Applications and launches it
./build.sh             # Linux: build/*.deb and build/*.AppImage
```

Prebuilt bundles for every commit are attached to the
[CI runs](https://github.com/Phantom1003/Shellder/actions/workflows/build.yml),
and tagged versions are published under
[Releases](https://github.com/Phantom1003/Shellder/releases).

Then click the + next to a host for a shell on it. The first time, Shellder
asks for the password and offers to save it in the keychain. Lock the host
and it reconnects on its own from then on.

```bash
shellder hosts               # Host entries and their ControlPath
shellder lock myserver       # keep this host connected
shellder status              # UP/down per locked host
shellder add-secret myserver password
```

## Documentation

The full manual, covering connecting and locking, keep-alive modes, how prompts
are answered and matched to hosts, code signing and keychain behaviour, and
isolated testing, is in [docs/manual.md](docs/manual.md).

## Credits

The silhouettes that mark the tasks are from
[game-icons.net](https://game-icons.net), made by Lorc, Delapouite and Caro
Asercion, under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
