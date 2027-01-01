---
name: th-infra-aws
description: >-
  Tropical Hub rules for AWS and EC2 servers and for any client VPN, which is always opened with TH Tunnel: get in through SSM without asking for access, machines and logs, safety limits, instance audit, VPN watchdog, disk-guard, DLM backup, ntfy and Slack alerts with emoji, SSM gotchas, and long scripts with visible progress. Use when investigating or changing a server, VPN, disk, deploy, or pm2, when anything has to reach a client's network (database, SAP, API, remote desktop), or when running a backfill or batch job. Also triggers on requests in Portuguese such as "olha o servidor", "a VPN caiu", "precisa da VPN do cliente", "o banco só abre pela VPN", "o disco encheu", "roda o backfill".
---

## AWS servers: agents get in through SSM, without asking for access

Never say "I don't have access to the server", "send me the ssh", or "run `pm2 logs` there": get in and look.

- **How to get in:** if the AWS MCP is configured in this environment (Claude: the `run_script` tool of the `aws-mcp` server, load the tool if it is deferred; Codex/Grok: the `aws-mcp` server in `config.toml`), use it. If not, use the `aws` CLI (same calls: `aws ec2 describe-instances`, `aws ssm send-command`, `aws ssm get-command-invocation`, always with `--region`). Get in through SSM, never through ssh. Machine list: `ec2 DescribeInstances` in **`sa-east-1`** (the clients' servers are there; `us-east-1` has only old machines). Command on the server: `ssm SendCommand` (`AWS-RunShellScript`, the machine's region) and then `GetCommandInvocation` (wait for `Status` to leave `InProgress`); pass a short `Comment` saying what the command does.
- **Machines with an SSM profile:** check the profile in `DescribeInstances`. If a machine has no SSM profile, SSM refuses: say so and ask the user to run the workaround command, not "I don't have access".
- **What to do there:** read logs, `pm2 status`/`jlist`, `free -m`, `df -h`, `ss -ltnp`, check deploy and nginx files, query processes, reproduce a problem, and also change what the task requires (fix a file, restart a process, clean up disk) when the user told you to solve it or the fix is the request. Diagnosis is free and needs no permission; for anything that **writes to or takes down** a client or production server, say in one line what you are going to run and why beforehand, then report before and after.
- **Limits (always apply):** never print a secret (`.env`, tokens, keys; when reading config, filter the line and cut the value with `sed`); no `rm -rf` outside a log/temporary folder that you created, no `kill -9` on a process you have not identified, no deleting a database or volume; before restarting anything of a client's, check who is using it. Huge command output: filter on the server (`grep`, `tail`, `sort | uniq -c`) instead of bringing everything back.
- **Show what you did:** when reporting, say which machine, which commands, and what each one returned, and the time in Brasília (the server is in UTC: convert, UTC-3 rule in the global instructions). Logs without timestamps: say that a line cannot be tied to a moment and propose recording timestamps.
- **Access failure:** if AWS refuses (expired credential, `AccessDenied`, instance without the SSM agent), give the exact error and which step failed, and leave the command ready for the user to run with `! `; only then does the question go back to the user. Assuming you have no access without trying is an error (see "Verify on your own before asking" in `th-ticket-investigation`).

## Client VPN: always TH Tunnel

Whenever something has to go through a client's VPN, on a server or on someone's computer, it goes through **TH Tunnel** (`TropicalHubTech/th-tunnel`). No new `openfortivpn`, FortiClient, OpenVPN service or hand-made reconnection script, and no watchdog of its own: TH Tunnel reconnects, tests the destination and sends the alerts.

- **On a server** (`th-tunnel` command and service, FortiGate and OpenVPN): install the package and run `sudo th-tunnel add <name> ... --check <database address>:<port>`. Always give `--check`: an open tunnel does not prove that the database answers. Turn the alerts on (`sudo th-tunnel alerts ntfy` or `slack`, then `alerts test`).
- **On a computer** (desktop app, FortiGate only): register the client in the app.
- **A server that still uses another program:** propose the change, and do it with `sudo th-tunnel migrate`, which goes back by itself when the new VPN does not work. Before it, look for code that depends on the old interface (`ppp0`, `tun0`) or service, and turn off the jobs that restart the old VPN. It drops the connections in use for a few seconds: on a production server, say so first and agree on the moment.
- **In code,** the state comes from `/run/th-tunnel/status.json` or `th-tunnel status --json`, never from the name of an interface.
- **Before diagnosing a VPN:** `th-tunnel status` and `th-tunnel logs`.
- **A case TH Tunnel does not cover** (another protocol, a system without a package, login with a code on a server): say what is missing and add it to TH Tunnel. A different program only with the person's agreement.
- `docs/server.md` in that repository has the commands, the requirements and the way back. Passwords go in through stdin, never as an argument or in the chat.

## Infra and DevOps: EC2 servers

**Instance audit (read-only, in this order, before changing anything):**
1. **AWS:** `DescribeInstances` (type, `MetadataOptions`: IMDSv2 `required`), `DescribeInstanceCreditSpecifications` (T3 in `unlimited` charges for extra credit: check `CPUSurplusCreditsCharged` and `CPUCreditBalance` in CloudWatch), `DescribeVolumes` (type, size, encryption), `DescribeSnapshots` and `dlm GetLifecyclePolicies` (**backup**), `DescribeAddresses` (an Elastic IP on a stopped instance costs money).
2. **Server (SSM, read-only):** `df -hT` and `df -i`, `du -xh --max-depth=1 /`, `journalctl --disk-usage`, `free -m`, `systemctl list-timers`, `pm2 status`, `ss -tn` for open connections, `/var/run/reboot-required`, `apt list --upgradable`, `unattended-upgrades` active.
3. **Before deleting, understand who already cleans up:** the deploy already keeps only a few releases per app and pm2 already caps each log (e.g. ~5 MB). A disk "full" of legitimate content is not solved by deleting; it is solved with a safety net and, if needed, by growing the volume.

**Standards that apply to any server of ours:**
- **An "active" service is not a healthy service.** A client VPN already has this inside TH Tunnel. Any other connectivity service (tunnel, proxy) has a **watchdog** that measures what matters (does the interface exist? does the destination port answer through the tunnel?), not just `systemctl is-active`. Model: 30 s timer, 3 consecutive failures, a 3 min lock between restarts, and at most 4 per hour so the account does not get blocked at the client's firewall.
- **Only restart what is already unusable.** Never a "preventive" restart of a healthy service that orders pass through: a slow database query looks idle (empty queues, no traffic) and would be cut off. Without preventive restarts, a leak stays contained because the watchdog restarts at the first sign of failure.
- **Open file limit of a long-running service:** `LimitNOFILE=65536` in a drop-in (`/etc/systemd/system/<service>.service.d/limits.conf`). On an already running process, apply it without restarting with `prlimit --pid <pid> --nofile=65536:65536`.
- **Disk safety net:** a daily timer in the early hours: below 75% it only logs; from 75% it does a safe cleanup (`apt-get clean`, `journalctl --vacuum-time=14d`, files in `/tmp` older than 7 days, rotated `.gz` logs older than 30 days, npm cache and `~/.cache` older than 30 days); from 88% it prunes old releases (keeps the 2 newest, **never** the one a process uses through its `cwd` nor the one `current` points to). Past that, it logs an ALERT for a human to look at. Journal cap at 200 MB (`/etc/systemd/journald.conf.d/limit.conf`).
- **EBS backup is not optional:** DLM policy, daily snapshot at 04:00 UTC (01:00 Brasília), keep 7, targeted by the tag `Backup=daily-7` on the volume. The first snapshot only exists after the first window: check the next day (`DescribeSnapshots`), do not declare "backup working" before that.
- **A failure alert goes to the phone, it does not just sit in the log:** TH Tunnel does it for the VPNs; for anything else, a service that reads the journal of the service and of its watchdog, classifies into password, certificate, network, lack of resources, automatic restart, watchdog gave up, other, and sends "voltou" (it is back) on recovery. Channels: **ntfy** (secret topic in config, generic text only, no client name or log excerpt, because the server is public) and **Slack** (webhook in a config file with mode 600, detail and machine name only here). **Every alert carries an emoji in the title, on both channels:** 🚨 watchdog gave up, 🔄 automatic restart, 🔐 login or password, 📜 certificate, 📡 no connection, 📂 lack of resources, ⚠️ other error, ✅ recovered, 🧪 test. The emoji is written into the title (not as ntfy `tags`, which would duplicate it); in a new alert from another service, follow the same idea with one emoji per category. The same notice repeats only every 30 min, with a count. Classify as an error only `ERROR`/`WARN` lines (the line `INFO: Authenticated` would match "authenticat" and raise a false password alarm). Test with simulated lines via `--stdin` and `TEST=1` (notices go out marked `[TESTE]`). Limit: it does not warn if the server itself or its internet goes down (that requires an outside alarm, CloudWatch). A secret (webhook) the user pastes in the chat stays in the session history and in the SSM `SendCommand` parameters: warn them and offer to regenerate it.
- **Every maintenance script is born with `DRY_RUN`, thresholds by environment variable, and `logger -t <name>`** (log in `journalctl -t <name>`). Test three things before turning on the timer: a healthy case stays silent, a failure case decides correctly, the anti-loop lock holds. Test the restart branch with a toy service (`systemd-run --unit=test.service sleep 3600`, variable `UNIT=`), never by taking down the real service.
- **Writing to a server:** install with `base64` through SSM (avoids quoting problems), `bash -n` before running, `daemon-reload`, and only then `enable --now` on the timer. Afterward, check that VPN, pm2 (`restarts=0`), and database connections are still intact.
- **Pending items that depend on a window and a decision (do not do them on your own):** rebooting the machine (new kernel installed but running the old one, months of uptime), changing the instance type (a T3 with ~3% average CPU looks oversized, but RAM rules: measure `free -m` first), encrypting the EBS volume (requires a new volume), an Elastic IP stuck on a stopped instance.

**SSM and `run_script` gotchas:**
- `SendCommand` accepts a `Comment` of **at most 100 characters**; in `dlm`, `Description` also rejects commas and `=`.
- `GetCommandInvocation` right after sending may return `InProgress`: wait (`asyncio.sleep`) or find the command with `ListCommandInvocations` filtered by `InvokedAfter` (UTC) and `Comment`. Without a filter, `MaxResults=1` may return an old command.
- `grep -c` with no match exits with code 1 and SSM marks it `Failed` even with correct output: use `|| true`.
- SSM works with the VPN down, because the agent goes out over the internet; you can use it in exactly that case.

## Deploy

Every version release follows `th-zero-downtime-deploy`: nobody goes offline, and anyone with the screen open is told about the new version.

## Long scripts (backfill, migration, sync, batch)

- Colors and emojis in moderation (✅ ❌ ⚠️ 🔄; `chalk` in Node, `rich` in Python).
- Progress that works **without an interactive terminal** (an animated bar does not print to a file or panel): at least one log line per step (`[12 of 30] 🔄 day YYYY-MM-DD, 729 activities`), with time, count, percentage, and estimate; a bar only if `process.stdout.isTTY`.
- End with a colored summary (read, written, skipped, errors); dry run by default and `--apply` to write.
- When running, the user needs to **see** progress in the task panel without asking: follow `th-visible-progress`. Never `nohup ... > file &`, never silent.
