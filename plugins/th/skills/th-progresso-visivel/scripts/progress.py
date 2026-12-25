#!/usr/bin/env python3
"""Shows how a long task is going, one line at a time, so it reads well in a panel or in a log.

Runs the command and shows it (one task in the panel, with the exit code of the command):
    progress.py --total 7290 --unit quadros --count 'ls frames | wc -l' --log render.log -- ./render.sh
    progress.py --total 320 --unit testes --match '^(ok|fail)' --log tests.log -- ./tests.sh
    progress.py --log build.log -- ./build.sh

Follows something that is already running:
    progress.py --total 7290 --unit quadros --count 'ls frames | wc -l' --pid 12345
"""
import argparse
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
from collections import deque

WIDTH = 30
RATE_WINDOW_SECONDS = 120
STALLED_AFTER_SECONDS = 60
TAIL_LINES = 20
CONTROL = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|[\x00-\x08\x0b-\x1f\x7f]")


def parse_arguments():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--total", type=float, help="how many there are in the end")
    parser.add_argument("--unit", default="itens", help="what is counted, in the plural, as the person reads it")
    parser.add_argument("--count", help="shell command that prints how many are done")
    parser.add_argument("--match", help="regular expression: each line of the log with it is one done")
    parser.add_argument("--step", help="regular expression: the last line of the log with it is the step shown beside the count")
    parser.add_argument("--log", help="where the output of the command goes")
    parser.add_argument("--pid", type=int, help="process to follow, when it is already running")
    parser.add_argument("--every", type=float, default=10, help="seconds between lines")
    parser.add_argument("command", nargs=argparse.REMAINDER, help="after --, the command to run")
    arguments = parser.parse_args()
    if arguments.command[:1] == ["--"]:
        arguments.command = arguments.command[1:]
    if arguments.total is not None and arguments.total <= 0:
        parser.error("--total has to be more than zero")
    if arguments.total and not (arguments.count or arguments.match):
        parser.error("--total needs --count or --match, or there is nothing to compare with it")
    if arguments.match and not (arguments.command or arguments.log):
        parser.error("--match needs a --log to read")
    if not arguments.command and not (arguments.pid or arguments.total):
        parser.error("give a command after --, a --pid, or a --total to reach")
    return arguments


def duration(seconds):
    seconds = max(0, round(seconds))
    if seconds < 60:
        return f"{seconds} s"
    if seconds < 3600:
        return f"{round(seconds / 60)} min"
    hours, minutes = divmod(round(seconds / 60), 60)
    return f"{hours}h{minutes:02d}"


def number(value):
    return f"{int(value):,}".replace(",", ".")


def lines_of(path):
    try:
        with open(path, errors="replace") as log:
            return [CONTROL.sub("", line.split("\r")[-1]).strip() for line in log.read().replace("\r\n", "\n").split("\n")]
    except OSError:
        return []


def counted(arguments):
    """How many are done, or None when it cannot be told now."""
    if arguments.count:
        try:
            answer = subprocess.run(arguments.count, shell=True, capture_output=True, text=True, timeout=30).stdout.split()
            return float(answer[0])
        except (subprocess.TimeoutExpired, IndexError, ValueError):
            return None
    if arguments.match:
        return float(sum(1 for line in lines_of(arguments.log) if re.search(arguments.match, line)))
    return None


def is_alive(pid):
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


class Progress:
    def __init__(self, arguments):
        self.arguments = arguments
        self.began = time.monotonic()
        self.seen = deque()
        self.best = 0
        self.grew_at = self.began

    def measure(self):
        done, now = counted(self.arguments), time.monotonic()
        if done is not None and done > self.best:
            # What was there before the first look is not the pace of this run.
            self.best, self.grew_at = done, now
        self.seen.append((now, self.best))
        while len(self.seen) > 2 and now - self.seen[0][0] > RATE_WINDOW_SECONDS:
            self.seen.popleft()

    def time_left(self):
        (first_at, first), (last_at, last) = self.seen[0], self.seen[-1]
        still = last_at - self.grew_at
        if still >= max(STALLED_AFTER_SECONDS, 3 * self.arguments.every):
            return f"sem avanço há {duration(still)}"
        # The start is never the pace: the first looks would promise hours or seconds.
        if last <= first or last_at - self.began < 3 * self.arguments.every:
            return "calculando o tempo"
        return f"falta cerca de {duration((self.arguments.total - last) * (last_at - first_at) / (last - first))}"

    def line(self):
        arguments, running = self.arguments, duration(time.monotonic() - self.began)
        measured = bool(arguments.count or arguments.match)
        if arguments.total:
            share = min(1, self.best / arguments.total)
            filled = int(share * WIDTH)
            left = self.time_left() if share < 1 else "terminando"
            # Thin, because full blocks of one line touch those of the next and the panel shows a white rectangle.
            bar = "━" * filled + "╌" * (WIDTH - filled)
            return f"{bar} {int(share * 100):3d}%  {number(self.best)} de {number(arguments.total)} {arguments.unit}, {left}"
        if measured:
            return f"{number(self.best)} {arguments.unit}, rodando há {running}"
        last = next((line for line in reversed(lines_of(arguments.log)) if line), "") if arguments.log else ""
        return f"rodando há {running}" + (f": {last[:120]}" if last else "")

    def step(self):
        if not (self.arguments.step and self.arguments.log):
            return ""
        last = next((line for line in reversed(lines_of(self.arguments.log)) if re.search(self.arguments.step, line)), "")
        return f" ({last[:80]})" if last else ""

    def show(self):
        self.measure()
        print(f"{time.strftime('%H:%M:%S')}  {self.line()}{self.step()}", flush=True)

    def is_complete(self):
        return bool(self.arguments.total) and self.best >= self.arguments.total


def run(arguments):
    if not arguments.log:
        arguments.log = tempfile.NamedTemporaryFile(prefix="progress-", suffix=".log", delete=False).name
    print(f"{time.strftime('%H:%M:%S')}  começou, registro completo em {os.path.abspath(arguments.log)}", flush=True)
    with open(arguments.log, "w") as log:
        try:
            child = subprocess.Popen(arguments.command, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
        except OSError as error:
            print(f"não começou: {error}", flush=True)
            return 127
    signal.signal(signal.SIGTERM, lambda *_: child.terminate())
    signal.signal(signal.SIGINT, lambda *_: child.terminate())
    progress = Progress(arguments)
    while child.poll() is None:
        progress.show()
        try:
            child.wait(arguments.every)
        except subprocess.TimeoutExpired:
            pass
    took = duration(time.monotonic() - progress.began)
    if child.returncode == 0:
        print(f"{time.strftime('%H:%M:%S')}  pronto em {took}", flush=True)
        return 0
    if child.returncode in (-signal.SIGTERM, -signal.SIGINT):
        print(f"{time.strftime('%H:%M:%S')}  encerrada depois de {took}", flush=True)
        return 128 - child.returncode
    print(f"{time.strftime('%H:%M:%S')}  falhou depois de {took}, código {child.returncode}. Fim do registro:", flush=True)
    print("\n".join([line for line in lines_of(arguments.log) if line][-TAIL_LINES:]), flush=True)
    return child.returncode if child.returncode > 0 else 128 - child.returncode


def follow(arguments):
    progress = Progress(arguments)
    while True:
        # Looked at before measuring: what it did just before ending still counts.
        is_over = arguments.pid is not None and not is_alive(arguments.pid)
        progress.show()
        if is_over or (arguments.pid is None and progress.is_complete()):
            break
        time.sleep(arguments.every)
    if arguments.total and not progress.is_complete():
        print(f"{time.strftime('%H:%M:%S')}  o processo terminou antes de completar", flush=True)
        return 1
    print(f"{time.strftime('%H:%M:%S')}  o processo terminou", flush=True)
    return 0


if __name__ == "__main__":
    given = parse_arguments()
    sys.exit(run(given) if given.command else follow(given))
