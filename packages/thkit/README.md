<div align="center">

# thkit

**Pick the kits your app needs from a table in the terminal. They come installed, with the guides for your coding agent.**

[![npm version](https://img.shields.io/npm/v/thkit?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/thkit)
[![license: MIT](https://img.shields.io/npm/l/thkit?style=flat-square&color=blue)](https://www.npmjs.com/package/thkit)

</div>

```bash
bunx thkit
```

Run it inside your project. Choose with the arrows and the space bar, or with the mouse, and press Enter.

- **It reads your project first.** Kits you already have are marked, and the ones you choose are added with your package manager: Bun, pnpm, Yarn or npm.
- **It knows what goes together.** Choose `kit-mail` and `kit-queue` comes along, because your code imports both.
- **It shows before it asks.** Next to the table: what each kit takes care of, what it needs and how the code looks.
- **It teaches your coding agent.** Each kit carries its own guide, copied to `.claude/skills` and `.agents/skills`. Press `g` to leave them out.

## Without the screen

For scripts, CI and coding agents:

```bash
bunx thkit add queue mail          # install without asking
bunx thkit add queue --dry-run     # only show the command
bunx thkit list                    # every kit, and what this project has
bunx thkit list --json
```

`queue`, `kit-queue` and `@tropicalhub/kit-queue` are the same kit.

| Option           | What it does                                   |
| ---------------- | ---------------------------------------------- |
| `--no-guides`    | Does not copy the guides for coding agents     |
| `--dry-run`      | With `add`: shows the command and runs nothing |
| `--simple`       | Plain questions instead of the full screen     |
| `--no-animation` | The full screen, with nothing moving           |

Exit codes: 0 ok, 1 not installed, 2 wrong usage.

## Where it runs

The full screen is built with [OpenTUI](https://opentui.com) and runs on Bun 1.3.14 or later. Started with `npx`, it hands itself over to Bun when Bun is installed. Without Bun, or with `NO_COLOR` set, the same choice is made with plain questions, on Node 20.17 or later.
