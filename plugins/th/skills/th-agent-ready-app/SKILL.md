---
name: th-agent-ready-app
description: Tropical Hub rule that every internal app is born ready for agents, with an MCP server and a CLI over the same API, using a person's key and permissions, a single declaration per operation that produces the tool, the command, and the documentation, a fixed place where the agent looks up how to use each thing, and the obligation that every new feature goes into the MCP, the CLI, or both in the same piece of work, so they never fall behind the app. Use when creating an internal app, when creating or changing a feature of an internal app, when writing an MCP tool, a CLI command, or agent documentation, and when reviewing whether an internal app has become dependent on the screen.
---

# Agent-ready internal app

On the team, the heaviest user of an internal app is an agent working for a person. Everything that can only be done by clicking is work the agent does not do. So every internal app is born with two ways in besides the screen, and both grow along with it. A client app gets this only when the client asks.

## The two ways in

- **MCP:** for the agent that talks with the person (Claude, Codex, Grok, and whatever comes next). Tools to read and to act, each with a description that says when to use it, what it needs, and what it returns.
- **CLI:** the command is always named `th-<app name>` (for example `th-ops`), so that all in-house CLIs are found together and do not collide with other programs. It serves the terminal, scripts, and batches. It is also the path for what does not fit in a conversation: importing or exporting files, running in batch, chaining with other commands, running on a schedule.
- **Both talk to the same API and the same rules as the screen.** Neither has a shortcut to the database or rules of its own: permissions, validation, realtime, audit, and limits are the same, and an action taken by an agent appears live to whoever is watching.
- **They sign in on behalf of a person,** through that person's account (OAuth) or a key the person created in the app, and can do only what that person can. Never a system key with everything unlocked, never a browser cookie. Keys and connections are revoked on the screen, and what they did is recorded under the person's name.

## Any assistant, anywhere

- **Works with Claude, Codex, and Grok,** and with whatever assistant the team adopts later, wherever the person uses it: the web, the desktop app, or the vendor's own CLI. A surface that cannot connect shows up on the screen as unavailable, with the reason, and does not disappear.
- **Each vendor's steps come from its documentation,** checked at the time of writing and recorded with the link in the repository, never from memory: menu names, commands, and ways of signing in change from one version to the next. What could not be confirmed is left out or appears as "confira no app" (check in the app), never as a made-up menu name.
- **Two paths, each with its own audience and its own place on the screen:**
  - **`Apps conectados` (connected apps), for non-technical people:** the assistant in the browser or app (plugins, connectors) signs in with the person's account, through OAuth, with no key. Everything explained about plugins and connectors lives in this section, and the keys section teaches none of it.
  - **`Chaves` (keys), for people who set up MCP and CLI:** the app's CLI, the terminal, and each assistant's configuration file (Claude Code, Codex, Grok).
- **Connect with as few clicks as possible:** the connected apps section has one button per assistant, with its logo.
  - Where the vendor offers a link that opens the connector form already filled in, the button uses that link, with the connection name and that environment's address encoded in the URL. Today Claude offers one (`claude.ai/customize/connectors?modal=add-custom-connector&connectorName=…&connectorUrl=…`). The person only confirms in the assistant, links the account, and clicks `Permitir` (allow) in the app.
  - Where there is no such link, the button copies the address and opens the vendor's plugins page, showing two or three short steps.
  - On returning to the app, the connection already appears live in the list, with a notice that it was connected.
  - On localhost the button does not appear, because the assistant in the cloud cannot reach the person's machine.
- **A connection through the account** appears in the connected apps, is undone there, and drops immediately when the person is deactivated. The person chooses read only or read and write on the permission page.
- **The app knows each assistant's official client:** the exact addresses of the client document (CIMD) each vendor uses are kept in a list, verified by reading the document, so the app shows as verified and with the logo. A client document that lists a grant type the server does not offer is accepted, and that type is ignored. Dynamic registration (DCR) remains accepted, and an app that comes in through it shows as unverified.
- **A connection error is a page, never JSON:** when the authorization request cannot return to the assistant (unrecognized app, rejected return address), the person sees a branded page. It says, in simple words, that the connection did not work, why, and what to do. The technical code appears, at most, in one small line for support.

## Professional presentation

The MCP server is the app's face inside the assistant. It presents itself with the same care as the screen.

- **Complete identity:** the server sends a technical name, a readable title, version, short description, website, and icons, with every presentation field the protocol version offers, checked against the specification. An older client receives only what its version understands.
- **The brand icon, never redrawn:** it comes from the official files, square and legible at small size, in light and dark versions and in more than one size. It sits at a stable public address that gets past the test environment's access code. Where the assistant shows the domain's favicon instead of the server's icon, the favicon is also the brand's.
- **Test and live look different:** the title and name carry the environment, so nobody confuses the two connections in the assistant's list.
- **Each tool has a short title in Portuguese** and the correct behavior hints:
  - read-only on every read;
  - destructive on delete, archive, remove, and revoke;
  - idempotent where repeating with the same id is safe;
  - open world off when the tool acts only inside the app.

  The assistant uses these hints to decide when to ask the person for confirmation.
- **Everything comes from the same declaration** that produces the CLI command and the documentation. A test fails when a tool is missing a title or a hint.

## The key creation screen

The app is used by technical and non-technical people, so key creation asks and explains instead of assuming.

- **For which assistant:** the person checks one, two, or all three, with each vendor's logo.
- **For what:** MCP (talking with the assistant), CLI (terminal and scripts), or both. Each option has a simple line saying what it means, without jargon.
- **The choice guides, it does not lock:** the server does not know which program is calling it, so assistant and use are labels that assemble the instructions and the list. The help text says this in users' words.
- **On creation, the instructions match the choice:** one block per checked assistant, with only what uses the key: each assistant's terminal and configuration file, and the CLI login command when the CLI was chosen. Browser and app plugins and connectors do not appear here; one line points to the connected apps. Each command comes ready to copy, with that place's address, environment, and connection name. The secret goes only in the command that needs it, and that command writes it to the assistant's user-only configuration, so it works in any terminal and after a restart. Never use an environment variable or `export`: it applies only to the window where it was typed, and an assistant opened in another window gets a 401. A vendor with no header option in its add command gets a block that writes to its configuration file and can be run again without duplicating.
- **The list shows** for which assistants and for which use each key was created, live like everything else.

## The CLI installs from the server itself

Whoever creates the key almost never has the CLI, so the CLI instructions start with installation, before login.

- **One command copied from the screen:** one for macOS and Linux, another for Windows (PowerShell). Each downloads a script that the server delivers already containing its own public address. Each environment installs from itself, and the CLI always has the version of the server it talks to.
- **The server serves the CLI:** a single file, generated in the app build, that runs with Node or Bun. It sits at exact paths that get past the test environment's access code, because a terminal has no cookie and there is no app data there. Opening a whole prefix is ruled out.
- **The installer does not surprise:** it does not use sudo or touch anything outside the home folder. Without Node or Bun, it says what is missing, with the official link, and exits without installing anything. It downloads to a temporary location and swaps only at the end. If the folder is not on PATH, it shows the line to add. Running it again updates.
- **Version:** `--version` shows the server version. The CLI compares its own with the server's at most once a day and warns in one line, without blocking. An update command replaces the file on its own.
- **Copying the install command does not count as copying the key.**

## The record says where it came from

Whoever looks at a record needs to know whether a person made it on the screen or whether it came from an assistant, the CLI, or a routine, the way the CRM shows the source of each change.

- **Origin recorded with the action:** every creation and every change stores, next to the author, how it arrived and who acted.
  - **Channel:** the screen, MCP, or the CLI.
  - **Credential:** a key or an app connected through the account, with its name.
  - **Who acted:** a person, Claude, Codex, Grok, or unknown.
  - **Author:** remains the person who owns the key. The origin complements the author, never replaces it.
- **The CLI requires saying who is running it:** every command that changes data takes a mandatory flag saying who is running it: a person, Claude, Codex, or Grok. The CLI knows which commands change data from the tools' effect hints. Without the flag, it refuses before calling the server and shows the corrected command. No environment variable waives the flag: each command declares who runs it. The CLI sends it in the call's `_meta`, and the help and the agent documentation teach the flag.
- **In MCP, who acted comes from the connection:** whoever speaks MCP is always an assistant, and the program identifies itself in `initialize` (`clientInfo`). That name is translated into the assistant family, and anything unrecognized stays unknown, shown as received. The tools get no extra argument. What comes in `_meta` counts only when the connecting client is the CLI itself.
- **On the screen, next to the author:** the record's detail and history show the channel and who acted, in users' language and with the assistant's logo when it is known. What was done through the screen, the common path, carries no mark at all, to avoid clutter.
- **What the program says about itself is a label, not proof:** the name the client sends on connection can be anything. The screen does not treat that name as verified. What is certain (the key or connected app, and the person) comes from the server.
- **Filterable and live:** the origin goes into the live event, like the rest of the record, and can filter lists and reports. That is how you find what an assistant did on a given day, to review or undo it.
- **No user data:** the origin stores channel and program names, never typed text or the key.

## Test and live are never confused

- **Each environment has its own key,** created in it: the test key does not open live. The assistant has one MCP connection for each, with different names.
- **The server says where it is,** without a new variable when it can be derived (test sits behind an access code, live does not): in the MCP server name, in the first line of the instructions (on test, that the data is not real and that what is done there does not reach live), and in the response the CLI reads.
- **The CLI has one profile per environment** (`--env`), and live is never the default: every command against live requires an explicit choice, by flag or variable. The help header says where the command is going, and the CLI refuses when the profile says one environment and the server answers another.

## One declaration, three outputs

- **Each operation is declared once,** with name, description, input and output through the app's contract (`th-bun-monorepo`), and the permission it requires. That declaration produces the MCP tool, the CLI command (with flags, `--help`, and JSON output), and the agent documentation. A tool and a command written by hand, side by side, drift apart over time.
- **Declared exceptions:** what only makes sense in one of the two (local files and batch in the CLI; a response formatted for conversation in MCP) is marked as such in the declaration, with the reason in one line.
- **Machine-readable output:** the CLI responds in JSON when asked, with a nonzero exit code and the contract's error code on failure. MCP returns the error with the field and the code, never generic text.

## Where the agent learns to use it

- **One fixed place:** the documentation generated from the declaration lives in the repository (for example `docs/agents.md` or `llms.txt`) and is also served by the app itself, for an agent without the repository. Each command's `--help` and each tool's description say the same thing.
- **The app's help articles** (when they exist) are also available through MCP, so the agent can explain things to the person using the screen's names.
- **The project's `AGENTS.md`** says how to install the CLI, how to create the key, and where this documentation is.

## Every new feature goes in during the same piece of work

- **The rule goes in the project's `AGENTS.md`:** a new feature, or a change to what an existing one does, updates the declaration in the same commit. The implementer decides whether it goes to MCP, to the CLI, or to both, and when it stays out of one of them, says why in the declaration.
- **A parity test** walks the declarations and fails when an operation that changes data has no tool or command, or when the generated documentation is out of date. This way the app does not grow while leaving agents behind.
- In review, a new feature with no entry in MCP or the CLI is **must-fix**.

## Done when

- An agent from any of the assistants, with only one person's access and the documentation, does through MCP and the CLI the everyday tasks the screen does, and the result appears live on another person's screen.
- Without the permission, the agent gets the same refusal the screen would get.
- Deleting an operation's entry from the declaration makes the parity test fail.
