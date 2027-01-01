## CI: measured shards, fast runner, and real cost

Each job pays for its own setup (image, checkout, install, build). Multiplying shards can lower wall-clock time and raise billed minutes; switching runners can lower both. The rule is the same: measure before and after, looking at wall-clock time and billed minutes, never just one of them.

### Shards and duration

- **On the standard GitHub runner (2 vCPU), stay at 2 shards.** Go to 3 only with an extreme and proven need (numbers from the last run). Never 4 or more on that runner: each job's repeated setup takes ~1.5 to 2 min and drives billed minutes up even when wall-clock time drops.
- **More shards only with the math and the evidence.** On a runner with more CPU, very short jobs, and idle workers, 4, 6, or more shards can be better. Before changing the matrix, add up `jobs × ceil(job duration in minutes)` and convert to the runner's credit; show the user the math. If the effective billed amount goes up without approval, stop and ask.
- **Measured reference case (same set of ~120 E2E specs, in an order-system repo):**
  - GitHub 2 vCPU, 2 shards × 2 batches: **9m23s** wall-clock and **17 min** billed by GitHub per full run.
  - 6 shards on GitHub 2 vCPU: **4m22s** wall-clock, but **20 min** billed (up 3 min). Not worth the cost.
  - 6 shards + 4 workers on Blacksmith 4 vCPU: **2m05s** wall-clock and **~8 min of 4 vCPU** per full run (5 of the 6 jobs under 1 min). Over 30 days, ~970 min of 4 vCPU, within the free credit. It is the best of both.
  - Variation between runs of the same CI is large (E2E ranged from ~343s to ~443s in consecutive runs). Repeat or report a range; do not sell an exact number from a single run as guaranteed.
- **Reducing the time of EACH shard matters too.** Replace `waitForTimeout` with a wait for a signal (response, `expect.poll`, screen state), merge specs that boot the same flow, cut long timeouts in absence tests, share setup, remove unnecessary reloads and `goto` calls and mocks with multi-second delays. Each E2E shard should stay well under 10 min on GitHub (reference: ~5 min) and near 1 min on a 4 vCPU runner when possible.
- **Partition by duration, not by order.** The versioned shard script takes `shard` and `count` and distributes specs by duration using a timings file in the repo, falling back to the median of the known ones; do not cut by alphabetical order or into manual slices. Update the timings when new specs appear and test the script itself (balance and coverage).
- **A new test is born fast:** no fixed sleep, one spec per flow (several tests in the same file reuse the boot), ready data from fixtures, no waits of tens of seconds. A new spec that takes more than ~20 s on its own needs a justification.
- **Measure before and after** (time per spec and per job, from the CI log) and deliver the table. Do not replace a wait with a signal without proving that the test still fails when the rule breaks.
- **Prune before optimizing.** First the audit that deletes what protects no rule (`references/pruning-tests.md`), then merge specs and replace waits with signals.
- **One change at a time to measure.** Put shards, browser cache, and runner switch in different PRs/branches, so each gain has its own number. Then measure the whole set on the real base, rebasing the following ones after each merge (they all touch the workflow and its test).
- **Replacing sleep with a signal can reveal an app bug.** A fixed wait can mask a debounce or a real race. When removing a wait, reproduce the failure before and after (`--repeat-each` and `taskset -c 0,1`); if it shows up, find the cause in the app, do not put the wait back. For app time, use `page.clock` (install before `goto`, advance with `runFor`).
- **A cache tied to the SHA never hits across commits.** A cache key with `github.sha` is always a miss on a new push; do not count on it to save between runs. A browser cache keyed by Playwright version and OS (lockfile/version) hits across commits; a build cache by source hash only helps if the relevant files do not change (and check that the artifact does not go stale by mistake). A `.next` artifact shared between shards has already been measured and is not worth it: the upload eats the gain.

### Actions cost

- **The official price is the source, not memory.** On the current GitHub-hosted Linux 2 vCPU, US$0.006/min (check the official docs before calculating; prices change). What the plan includes is a **money amount**, not a fixed minute quota: GitHub Free and Free for organizations US$12/month (~2,000 Linux min), Pro/Team US$18 (~3,000 min), Enterprise US$300 (~50,000 min). Check the org's plan before saying "3,000 free min".
- **Each GitHub job rounds up to whole minutes** (3 min 01 s becomes 4): many short jobs cost more than one long job; count billed minutes, not wall-clock time.
- **30 days is measured with real numbers.** Use `gh run list` + `/repos/<owner>/<repo>/actions/runs/<id>/jobs` (sum of `ceil(duration)` per job, ignoring cancelled/skipped runs) or the org usage API; confirm the period and separate by workflow. If you project a change from one full run, scale only by the billed fraction that actually runs that part (`total_30d / (full_run_minutes × runs)`), because drafts, docs, and releases skip E2E; label it as a projection, "a confirmar" (to be confirmed).
- **CI cost recipe:** before optimizing, measure and find the culprit; then, in this order:
  1. **Prune** before optimizing tests.
  2. **A single job** for static checks + unit suite (no "gate" job and no job per check).
  3. **Vitest with `isolate: false` and `--maxWorkers=2`**, leaving in an isolated project only the files that use module mocks, `stubEnv`, a fake clock, or their own process. There is no `--repeat`; prove it with a loop and `taskset -c 0,1`.
  4. **A faster/cheaper runner** before multiplying jobs (see Blacksmith below): 4 vCPU usually shortens the job by more than the higher minute price and creates no new jobs.
  5. **Tree proof:** the PR's CI writes a status with the hash of the tested tree; the `master` job compares it with the merge tree and skips the whole suite when they are equal (any doubt runs everything). Deploy reads the CI conclusion of the same commit.
  6. **Filters:** `paths-ignore` for prose-only PRs, slow deploy-script tests only when the diff touches a script/package/config, deploy on PRs only with a path filter, no CI on a push to a branch that already has a PR.
  7. **E2E (the largest cost in order-system repositories) has another owner:** do not touch it without coordinating with whoever is already pruning specs.
- **Improvement report:** compare wall-clock and billed minutes per full run and per month, in hours and in dollars, with before/after and risk. Separate the effect of each change (shard, cache, runner). If the billed amount goes up, say so clearly instead of showing only wall-clock time.
- **Traps:** a test that leaves a folder in `/tmp` fills the disk (clean up after itself, by literal directory, never `rm` with a glob); `--exclude` does not work with Vitest projects (use an environment variable in the config); after restructuring a workflow, run the test that reads the workflow itself (`ci-workflow.test.ts`); a monthly estimate is a projection, say "a confirmar" (to be confirmed). Repo with `homolog` (staging): the PR goes to `homolog`; promoting to `master` is the user's decision. GitHub Free has no API for the spending limit: tell them to set it in Manage budgets.

### Blacksmith and other runners

- **What it is, in one sentence:** a service that runs GitHub Actions jobs on newer, cheaper dedicated VMs; the workflow is still Actions, only `runs-on` changes. For the team, it is the default drop-in option when CI goes over the included minutes or the 2 vCPU runner gets slow.
- **List price, Linux x64 / min:** 2 vCPU US$0.004; 4 vCPU US$0.008; 8 vCPU US$0.016; 16 vCPU US$0.032; 32 vCPU US$0.064. ARM costs ~0.625× (2 vCPU US$0.0025; 4 US$0.005; 8 US$0.01); Windows 2×; macOS ~20×. Against GitHub 2 vCPU at US$0.006/min: Blacksmith's 2 vCPU is cheaper; the 4 vCPU costs ~33% more per minute, but has 2× the CPU and faster hardware, so it only pays off if the job gets shorter by more than that premium (in the measured case, an E2E job of ~2m went to 47–82s and the monthly total dropped).
- **Free credit:** 3,000 min of x64 2 vCPU per month per organization (worth US$12 at list price). It is consumed in proportion to vCPU: 4 vCPU uses 2 credit minutes per minute (1,500 free min), 8 vCPU uses 4 (750 min), ARM 0.625, Windows 2, macOS 20. Flex scheduling (queue) costs 40% less and consumes credit at the same rate; time waiting in the queue is not charged. Check actual consumption with `blacksmith usage --since 30d --breakdown-by runner_type,repo --format table` and the SKUs/labels with `blacksmith runners catalog`.
- **Which size to use:** 4 vCPU is the starting point for PR CI. 8 vCPU rarely pays off: the price per minute doubles and setup (checkout, `npm ci`, build, `next start`, Playwright startup) stays the same, so jobs do not shrink in the same proportion; only test 8 vCPU if measurement shows that most jobs cross into a lower billing bracket (e.g. from 2 min to under 1 min) and the net cost still drops. 2 vCPU works for light jobs or when the only goal is to cut cost.
- **Safe activation (opt-in by variable):**
  1. Install the provider's app in the organization and check the online runners with `gh api orgs/<org>/actions/runners`. The label includes the runner's actual Ubuntu; the docs may show one version and the org may have another (e.g. `...-ubuntu-2604` instead of `...-ubuntu-2404`), so copy the label of the runner that exists, not the one in the example.
  2. Give the workflow a fallback: `runs-on: ${{ vars.CI_RUNNER || 'ubuntu-latest' }}` and `E2E_WORKERS: ${{ vars.CI_E2E_WORKERS || '2' }}`. With no variable defined, nothing changes and the PR validates on regular GitHub; once the app is installed, set `CI_RUNNER=blacksmith-4vcpu-ubuntu-<version>` and `CI_E2E_WORKERS=4` (`gh variable set`). Rollback is removing the variable.
  3. Run the PR on the new runner and check the log: the job has to land on the right label. Measure time per job and billed minutes; the provider's first run does not inherit GitHub's cache (see below).
  4. Migrate PR CI first, where the cost and the waiting are. Preview/deploy stay on the old runner until there is a measured gain; if needed, use a separate variable for them.
- **E2E_WORKERS together with runner size:** 2 remains the safe default on 2 vCPU; 4 on 4 vCPU with specs already isolated per session and few specs per shard (each browser gets few tests, which also avoids Chromium exhaustion). On 2 vCPU, 3 workers gains only ~12% and risks RAM. On 8 vCPU, increase only if spare RAM and CPU are proven in the proof run.
- **Browser cache:** GitHub's cache does not carry over to the new provider; the first run downloads Chromium again (~5–8 s per job). Store `~/.cache/ms-playwright` with a key by OS + Playwright version (read `node_modules/@playwright/test/package.json` in the job itself) and only run `npx playwright install --only-shell chromium` when the cache misses (`if: steps.<id>.outputs.cache-hit != 'true'`). With 6 shards this saves ~30 s per run again; the `restore` on a hit takes ~2 s.
- **Other providers:** compare price per minute, vCPU, credits, OS/architecture, and billing model before switching; prefer one that is drop-in through `runs-on` and allows activation by variable, so you can validate and roll back without editing the workflow.

### When the fast runner exposes a test that passed on the slow one

- **A deterministic failure on a new runner is not a flake.** Before blaming the runner or touching the test, reproduce it and read the network/action trace. Run the full E2E suite in the PR that switches runners.
- **A short cache/deduplication hides a reread:** a spec that counts HTTP requests to prove that returning to the tab rereads the data can pass on the slow runner and fail on the fast one if the event arrives within the TTL of an in-memory app cache (e.g. 1 s). On the fast one the query "revalidates" by resolving from the cache, without HTTP, and the counter does not go up. Investigate TTL/memoization/inflight in the client and have the test clear the cache through the app, advance the clock/expire the TTL explicitly (using the app's constant, not a loose number without a comment), or assert the final state; do not bring back a long sleep or retry, and do not depend on the runner being slow.
- **Debounce and async effects:** wait for the real signal (state, resolved query, indicator that disappeared); an indicator that may never even appear when things are fast is not a reliable signal.
- **Race in a script/process test:** when the test triggers a drain/stop in the background, protect the state with a lock/idempotence and wait for the final result; raising a timeout from 5 s to 30 s only masks slowness, it does not solve the race.
- **Fixed the cause?** Leave the explanation in the commit/PR and run the full suite green; do not add a retry to make the test pass.

### Parallel branches, promotion, and the workflow contract

- **Test and CI improvements apply to both lines (e.g. homolog and master).** Compare the spec lists (`git ls-tree -r --name-only <branch> | grep spec`) and port the prunings and test fixes needed for the static/unit/build gate to pass too.
- **Do not confuse lagging CI with a lagging product.** The production line may be behind product fixes made in staging; do not drag a product rule over just to silence E2E there. If the production E2E suite fails because of a known lag and the repo's flow skips E2E on `release/*` branches, use the promotion flow and validate what you can (static, unit, build), recording that E2E was skipped; a regular PR/hotfix on the production line that fails E2E because of this lag must be reported to the user before any workaround.
- **Porting CI to production:** take only the workflow, the contract test, and the minimal test fix that the static/unit gate requires; do not take app code. Run build/unit on the real base of the production line.
- **Workflow contract:** when changing shards, runner, cache, `needs`, or filters, update the test that reads the workflow (`ci-workflow.test.ts` or equivalent) in the same PR and run it; it is the guard against configuration regressions. Concurrent CI PRs conflict in the same file/test: stack them in order, rebase the following ones after each merge, and rerun the checks.
- **Time and spec counts only from the PR's real base.** Never quote CI time from another branch as an estimate; say which branch it was measured on.

### Anatomy of the time and what has already been ruled out

- Each job pays for setup beyond the tests: ~1.5 to 2 min on GitHub 2 vCPU (image, checkout, `npm ci`, cache) and ~20 to 40 s on Blacksmith 4 vCPU with a warm cache, including `npm ci` and the E2E build.
- Already measured with no worthwhile gain: 2 parallel batches in the same job (~16%, CPU-bound), an E2E build shared between shards (the `.next` upload eats the gain), more workers with a global-state mock (see below). Turning trace off in the normal run yields ~20% (run normally without trace; rerun only the failed spec with trace). What remains is usually a legitimately long flow or a proof of absence.
- On the 4 vCPU runner, static-checks with lint/typecheck/unit dropped to ~30 s and each E2E shard took 47–82 s; that is where 6 shards stop being waste and become a gain.

### Checklist for a new repo or a CI review

- **Gates:** a single static + unit job (formatting, lint, types, tests, build when applicable) and E2E in a separate job that starts only after it; no "gate" job and no job per check.
- **Triggers:** CI on PR and on push to the main line, without duplicating when a PR already exists; `paths-ignore` for prose and changes that do not touch code/config.
- **E2E:** only critical flows, specs without global state from the first one, partitioning by duration, shard count set by the cost math (2 on the standard runner; more only with a faster runner and stable billed minutes).
- **Caches:** package manager, Chromium by Playwright version, and build by source hash (covering all inputs); a SHA key does not hit across pushes.
- **Guards:** workflow test (`ci-workflow.test.ts`) in the same PR; faster runner opt-in by variable (`vars.CI_RUNNER || 'ubuntu-latest'` and `vars.CI_E2E_WORKERS || '2'`); spending budget/alert configured; no broken CI before the app is installed.
- **Baseline:** record the last full run, billed minutes per job, and monthly cost; after any change compare before/after in wall-clock time, minutes, and dollars.

### E2E mocks without global state: every project starts this way

- **The mock keeps no state between requests from different tests.** A fixed fixture is read-only. When the mock needs to simulate a write (create an order, change a status), the state lives in a **per-session** object, selected by a header (`x-e2e-session`, allowed in CORS), never in a module variable. Without the header, a default session applies; old sessions expire (cap on their number).
- **A single test fixture** (`e2e/helpers/e2e-test.ts`) extends `test` and puts the session id (unique per test and per attempt) in the context's `extraHTTPHeaders`, so the browser, `page.request`, and `request` already carry it. All specs import `test` from it, and a lint rule blocks `test` imported directly from `@playwright/test`. No `POST /reset` shared between tests.
- **Config:** `fullyParallel: true`, `workers` by variable (`E2E_WORKERS`; default 2 on a 2 vCPU runner, 4 on 4 vCPU only with RAM/CPU proof and few specs per browser). Never `describe.serial`, a `beforeAll` that changes mock state, or a module variable in the spec: each test sets up its own state.
- **The app (Next etc.) also must not keep in-memory state** that the test depends on; if it does, per-session isolation is not enough.
- **Proof before delivering:** (1) full suite green with `taskset -c 0,1` at 1, 2, and 3 workers, with a timing table (and 4 workers on the 4 vCPU runner); (2) 3 to 4 consecutive green full rounds with the chosen number of workers; (3) isolation: specs that change the same mock pass together and FAIL without the header; (4) free RAM sampled during the rounds.
- **A layout or CSS class test is not a model** spec, even if it passes.

### Monitor and report

- **Monitoring CI:** wait on the run's `status` (`gh run view <id> --json status`), not on the checks list, and report the time per job in Brasília time (start and end) and the total wall-clock time.
- **Never create a flaky test (unstable: passes and fails without a code change).** No `waitForTimeout`/sleep as synchronization; wait for a real signal; before clicking, wait for the element to be stable; no dependency on the real clock, test order, global state, a fixed port, or data left by another test; no dependency on CPU: pass with the machine saturated (`taskset -c 0`) and repeated (`--repeat-each=5`). A test that failed once with no cause in the code is investigated until the cause is found; do not rerun it to make it "pass", do not add retry or sleep. No cause found: remove it and document the reason. A spec in an area with a history of instability is reviewed for this in the PR (should-fix, must-fix if it has already failed in CI).
- Pass this rule on in the briefing of every subagent that touches CI or E2E.
