---
name: th-visible-progress
description: Tropical Hub rule for every background task to show whoever is waiting something useful while it runs - bar with percentage, how much is done, how much is left and the time remaining when it can be measured; the current step and elapsed time when it cannot. A single task that does the work and shows it, with the ready-made script (progress.py). ALWAYS use before putting any command in the background (build, test suite, deploy, download, copy, backup, migration, batch, video or file generation, waiting for a service), when writing a long script, when briefing a subagent that will run one, and when asked how much is left, the percentage, "como estamos" (where are we) or whether it froze ("travou").
---

# Background tasks show their progress

Whoever opens the task panel wants to know three things: is it moving, how much is left, and did it go wrong. An empty panel answers "I don't know" to all three. The panel only shows what the command writes to its own output; it calculates nothing.

## Before running

1. **Will it take more than about 30 seconds?** If not, run it directly, without a bar.
2. **Can it be measured?** Look for a known total and a cheap count of what is done (table below). Found them: bar, percentage and time remaining.
3. **Cannot?** Current step and elapsed time. Never make up a percentage, and never divide the time by an estimate: a bar that reaches 90% and sits there misleads more than having none.
4. **A single task.** The same command does the work and shows it. A separate task just to watch leaves two in the panel, and the person does not know which one can be stopped.
5. **Task name** in Brazilian Portuguese, saying what it delivers, so it can be recognized in the list.

## What to measure

| Task | Done | Total |
|---|---|---|
| Tests | result lines in the log | tests listed before running |
| Video or image | frames or files in the output folder | duration times frames per second |
| Download, copy, backup | size of the destination | size of the source |
| Batch, migration, import | records written, read from the log or a light query | count taken before starting |
| Build, deploy, install | completed steps, if the command writes them | number of steps; if not fixed, show only the current step |
| Waiting for an external service | not measured | current state and how long it has been waiting |

**Count the smallest thing that moves.** Frame, not segment; record, not batch; test, not file. A count that only rises when a large part finishes leaves the bar stopped for minutes and looks frozen, and the time remaining comes out wrong, because the parts have different sizes. A long setup before the first item writes its own step.

The count runs every few seconds: it has to be light and read-only, never a heavy query on the client's database or ERP.

## How to run

The script `scripts/progress.py` in this skill (Python 3, nothing to install) runs the command, keeps the whole output in a log and writes one line at a time. The exit code is the command's, so the completion notification stays correct; on failure, it shows the end of the log.

```bash
# With its own count
python3 <skill folder>/scripts/progress.py --total 7290 --unit frames --count 'ls output | wc -l' --log render.log -- ./render.sh

# Counting log lines
python3 <skill folder>/scripts/progress.py --total 320 --unit tests --match '^(ok|not ok)' --log tests.log -- <test command>

# No total: elapsed time and the command's last line
python3 <skill folder>/scripts/progress.py --log build.log -- <build command>
```

**Work in several steps** is a single task, not one per step: put the commands together in a script, add up the total of all of them and have each step write its name when it starts. `--step '^[0-9]+ of [0-9]+:'` shows the current step next to the percentage, and the bar does not restart from zero halfway.

`--every` changes the interval (10 seconds by default; use 30 or 60 for things that take hours). A command with `&&`, `|` or a variable goes inside `bash -c '...'`.

**Already running without a bar?** Do not restart. Open the tracker with `--pid <number>` in place of the command and tell the person there are two: the one that does the work, which must not be stopped, and the one that only shows. The second ends on its own when the first finishes.

**A long script of our own:** it writes the progress itself, one line per step, with time, count and estimate. Then `progress.py` is not needed.

## For the line to show up

- **No `> file` in the task command.** The output disappears from the panel. The full log goes in `--log`.
- **One new line per update.** A bar that redraws on the same line turns into garbage in a panel and in a file.
- **No `| tail` or `| grep` at the end:** they hold everything until it finishes. If you need to filter, `grep --line-buffered`. Unbuffered Python: `python3 -u`.
- **Thin line in the bar.** Full blocks, stacked line by line, turn into a white rectangle.
- **Nothing sensitive:** the panel and the log show no key, password or client data.

## While it runs

- Prove it started before saying it is running (`th-session-hygiene`), and check the first line: it shows that the count works.
- Tell the person, in one line, the name of the task where they can see the progress and the **measured** estimate, not a guess.
- **The person never needs to ask.** The panel gets a new line at every interval, even when the count does not move, because the new timestamp proves the task is alive. A long step with nothing written is a defect: fix it before moving on.
- Report in the conversation, without waiting to be asked, when the step ends, when something fails and when the estimate changes significantly. Between one report and the next, the panel is what informs: do not read it in a loop, because that spends context and the completion notification arrives on its own.
- A pause in the count is not always a defect (change of step, closing a file). The script warns "no progress for"; find the reason before saying it froze or stopping the task.
- The bar covers only that task. If there is still a check or a publication after it, say so along with the percentage.
- A subagent that runs a long task gets this rule in its briefing.

## It is done when

The person opens the task and, without asking anything, knows how much is done and how much is left, or which step it is on and for how long. At the end, the last line says that it finished or what failed.
