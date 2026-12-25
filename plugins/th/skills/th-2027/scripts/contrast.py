#!/usr/bin/env python3
"""Contrast of the pairs an app uses, in both themes, read from a tokens file.

usage: contrast.py <tokens.scss> [text-token:surface-token[:minimum] ...]
Without pairs it checks the ones every app has. Exits 1 when a pair is under its minimum.
"""
import re
import sys

SURFACES = ["color-page", "color-surface", "color-raised"]
TEXTS = ["color-text-strong", "color-text", "color-text-muted", "color-success", "color-warning", "color-danger", "color-info"]
SHAPES = ["color-control-line", "color-focus", "color-success-fill", "color-warning-fill", "color-danger-fill", "color-info-fill"]


def read(path):
    text = re.sub(r"//.*", "", open(path, encoding="utf-8").read())
    found = {}
    for name, value in re.findall(r"--([\w-]+):\s*([^;]+);", text):
        colors = re.findall(r"#[0-9a-fA-F]{3,6}\b", value)
        pair = re.fullmatch(r"light-dark\((#\w+),\s*(#\w+)\)", value.strip())
        if name in found:
            continue
        if pair:
            found[name] = pair.groups()
        elif len(colors) == 1 and value.strip() == colors[0]:
            found[name] = (colors[0], colors[0])
        elif name == "gradient-action":
            found[name] = tuple(colors)
    return found


def luminance(color):
    digits = color.lstrip("#")
    digits = "".join(c * 2 for c in digits) if len(digits) == 3 else digits
    parts = [int(digits[i : i + 2], 16) / 255 for i in (0, 2, 4)]
    r, g, b = (p / 12.92 if p <= 0.04045 else ((p + 0.055) / 1.055) ** 2.4 for p in parts)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def ratio(first, second):
    high, low = sorted((luminance(first), luminance(second)), reverse=True)
    return (high + 0.05) / (low + 0.05)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    tokens = read(sys.argv[1])
    asked = [p.split(":") for p in sys.argv[2:]]
    pairs = [(p[0], p[1], float(p[2]) if len(p) > 2 else 4.5) for p in asked] or [
        *((ink, surface, 4.5) for ink in TEXTS for surface in SURFACES),
        *((shape, surface, 3.0) for shape in SHAPES for surface in SURFACES),
    ]
    failed = 0
    for ink, surface, minimum in pairs:
        missing = [name for name in (ink, surface) if name not in tokens]
        if missing:
            print(f"FAIL {ink} on {surface}: no plain color for {', '.join(missing)}")
            failed += 1
            continue
        for theme, a, b in zip(("light", "dark"), tokens[ink], tokens[surface]):
            value = ratio(a, b)
            if value < minimum:
                failed += 1
            print(f"{'ok  ' if value >= minimum else 'FAIL'} {theme:5} {ink} on {surface}: {value:.2f} (min {minimum})")
    if not asked and "gradient-action" in tokens:
        for stop in tokens["gradient-action"]:
            value = ratio(stop, "#ffffff")
            failed += value < 4.5
            print(f"{'ok  ' if value >= 4.5 else 'FAIL'} white on the action gradient at {stop}: {value:.2f}")
    print("all pass" if not failed else f"{failed} under the minimum")
    sys.exit(1 if failed else 0)


main()
