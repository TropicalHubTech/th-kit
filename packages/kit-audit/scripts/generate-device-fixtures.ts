/**
 * Generates the synthetic device-health records in `fixtures/device-health/`:
 * 12 fictional users with different profiles, written with the real line
 * formatters and the record renderer of the HubSpot transport. Fixed seed, so
 * the output never changes unless this file does.
 *
 *   bun scripts/generate-device-fixtures.ts            # writes the files
 *   bun scripts/generate-device-fixtures.ts --check    # fails when they differ
 *
 * Scenarios: classes A to D, one memory leak (user-07), one CPU contention
 * (user-08), one bad network (user-09) and a deploy on Tuesday 10/11/2026
 * (version 2.15.0) that made everybody slower.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  classifyBottleneck,
  classifyDevice,
  computeBenchIndex,
  detectBenchDrift,
  formatBenchLine,
  formatDeviceLine,
  formatHealthLine,
  type BenchResult,
  type DeviceProfile,
  type GpuClass,
  type HealthSummary,
} from "../src/core/index.ts";
import { deviceHealthPtBR } from "../src/core/locale/pt-br.ts";
import { DEFAULT_FORMAT_PROFILE, renderAuditLog, type AuditSession } from "../src/hubspot/index.ts";

const SEED = 20_261_110;
const FIXTURE_DIR = new URL("../fixtures/device-health/", import.meta.url);
const SESSION_DAYS: ReadonlyArray<{
  day: number;
  hour: number;
  version: string;
}> = [
  { day: 4, hour: 9, version: "2.14.0" },
  { day: 6, hour: 14, version: "2.14.0" },
  { day: 10, hour: 9, version: "2.15.0" },
  { day: 12, hour: 14, version: "2.15.0" },
];
const WINDOWS_PER_SESSION = 24;

/** Small deterministic generator (mulberry32). */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type Persona = {
  user: string;
  objectId: string;
  profile: DeviceProfile;
  gpuClass: GpuClass;
  benchIndex: number;
  /** Share of each minute the main thread is blocked, 0 to 1. */
  stalledShare: number;
  inp75: number;
  fps: number;
  rttMs: number;
  probeMs: number;
  serverMs: number;
  deviceMs: number;
  net: string;
  downMbps: number;
  heapBaseMb: number;
  /** Heap trend in MB per minute (a leak when high). */
  heapTrend: number;
  /** The last session benchmark runs on a quiet tab and is much slower. */
  cpuContention?: boolean;
};

const base = (
  cpu: number,
  ram: number,
  os: string,
  gpu: string,
  gpuCls: GpuClass,
  extra: Partial<DeviceProfile> = {},
): DeviceProfile => ({
  cpu,
  ram_gb: ram,
  br: "Chrome",
  brv: "126",
  os,
  mob: false,
  arch: "x86",
  bits: 64,
  lang: "pt-BR",
  tz: "America/Sao_Paulo",
  scrW: 1920,
  scrH: 1080,
  vpW: 1360,
  vpH: 650,
  dpr: 1,
  gpu,
  gpuCls,
  hwAccel: gpuCls !== "software",
  rec: "base",
  ...extra,
});

const PERSONAS: readonly Persona[] = [
  {
    user: "user-01",
    objectId: "7001",
    profile: base(12, 8, "Windows", "nvidia", "discrete"),
    gpuClass: "discrete",
    benchIndex: 210,
    stalledShare: 0.012,
    inp75: 70,
    fps: 59,
    rttMs: 35,
    probeMs: 90,
    serverMs: 140,
    deviceMs: 60,
    net: "4g",
    downMbps: 40,
    heapBaseMb: 380,
    heapTrend: 0.2,
  },
  {
    user: "user-02",
    objectId: "7002",
    profile: base(10, 8, "macOS", "apple", "integrated", {
      br: "Safari",
      brv: "17",
      arch: "arm",
    }),
    gpuClass: "integrated",
    benchIndex: 190,
    stalledShare: 0.02,
    inp75: 85,
    fps: 58,
    rttMs: 40,
    probeMs: 110,
    serverMs: 150,
    deviceMs: 80,
    net: "4g",
    downMbps: 30,
    heapBaseMb: 420,
    heapTrend: 0.4,
  },
  {
    user: "user-03",
    objectId: "7003",
    profile: base(8, 8, "Windows", "intel", "integrated", { br: "Edge" }),
    gpuClass: "integrated",
    benchIndex: 130,
    stalledShare: 0.035,
    inp75: 110,
    fps: 56,
    rttMs: 55,
    probeMs: 130,
    serverMs: 170,
    deviceMs: 110,
    net: "4g",
    downMbps: 22,
    heapBaseMb: 520,
    heapTrend: 0.5,
  },
  {
    user: "user-04",
    objectId: "7004",
    profile: base(6, 4, "Windows", "intel", "integrated"),
    gpuClass: "integrated",
    benchIndex: 95,
    stalledShare: 0.05,
    inp75: 140,
    fps: 52,
    rttMs: 60,
    probeMs: 140,
    serverMs: 180,
    deviceMs: 150,
    net: "4g",
    downMbps: 18,
    heapBaseMb: 560,
    heapTrend: 0.6,
  },
  {
    user: "user-05",
    objectId: "7005",
    profile: base(4, 4, "Windows", "intel", "integrated", { brv: "124" }),
    gpuClass: "integrated",
    benchIndex: 62,
    stalledShare: 0.1,
    inp75: 230,
    fps: 38,
    rttMs: 70,
    probeMs: 150,
    serverMs: 200,
    deviceMs: 420,
    net: "4g",
    downMbps: 12,
    heapBaseMb: 700,
    heapTrend: 0.8,
  },
  {
    user: "user-06",
    objectId: "7006",
    profile: base(2, 2, "Windows", "microsoft", "software", {
      br: "Chrome",
      brv: "118",
      bits: 32,
      arch: "x86",
    }),
    gpuClass: "software",
    benchIndex: 28,
    stalledShare: 0.2,
    inp75: 600,
    fps: 17,
    rttMs: 80,
    probeMs: 160,
    serverMs: 210,
    deviceMs: 1100,
    net: "4g",
    downMbps: 10,
    heapBaseMb: 900,
    heapTrend: 1.1,
  },
  {
    user: "user-07",
    objectId: "7007",
    profile: base(8, 8, "Windows", "nvidia", "discrete"),
    gpuClass: "discrete",
    benchIndex: 150,
    stalledShare: 0.04,
    inp75: 130,
    fps: 55,
    rttMs: 50,
    probeMs: 120,
    serverMs: 160,
    deviceMs: 120,
    net: "4g",
    downMbps: 25,
    heapBaseMb: 600,
    heapTrend: 22,
  },
  {
    user: "user-08",
    objectId: "7008",
    profile: base(8, 8, "Windows", "amd", "integrated"),
    gpuClass: "integrated",
    benchIndex: 140,
    stalledShare: 0.14,
    inp75: 260,
    fps: 31,
    rttMs: 45,
    probeMs: 120,
    serverMs: 150,
    deviceMs: 700,
    net: "4g",
    downMbps: 28,
    heapBaseMb: 650,
    heapTrend: 0.7,
    cpuContention: true,
  },
  {
    user: "user-09",
    objectId: "7009",
    profile: base(8, 8, "Windows", "intel", "integrated"),
    gpuClass: "integrated",
    benchIndex: 120,
    stalledShare: 0.02,
    inp75: 100,
    fps: 56,
    rttMs: 460,
    probeMs: 1900,
    serverMs: 220,
    deviceMs: 90,
    net: "3g",
    downMbps: 0.8,
    heapBaseMb: 450,
    heapTrend: 0.3,
  },
  {
    user: "user-10",
    objectId: "7010",
    profile: base(8, 8, "Linux", "intel", "integrated", { br: "Firefox" }),
    gpuClass: "integrated",
    benchIndex: 160,
    stalledShare: 0.025,
    inp75: 95,
    fps: 58,
    rttMs: 45,
    probeMs: 100,
    serverMs: 1600,
    deviceMs: 90,
    net: "4g",
    downMbps: 35,
    heapBaseMb: 400,
    heapTrend: 0.3,
  },
  {
    user: "user-11",
    objectId: "7011",
    profile: base(4, 4, "Windows", "intel", "integrated", { br: "Edge" }),
    gpuClass: "integrated",
    benchIndex: 85,
    stalledShare: 0.06,
    inp75: 160,
    fps: 48,
    rttMs: 65,
    probeMs: 150,
    serverMs: 190,
    deviceMs: 260,
    net: "4g",
    downMbps: 15,
    heapBaseMb: 580,
    heapTrend: 0.6,
  },
  {
    user: "user-12",
    objectId: "7012",
    profile: base(8, 4, "Android", "qualcomm", "integrated", {
      mob: true,
      arch: "arm",
      scrW: 1080,
      scrH: 2400,
      vpW: 410,
      vpH: 780,
      dpr: 2.6,
    }),
    gpuClass: "integrated",
    benchIndex: 70,
    stalledShare: 0.08,
    inp75: 190,
    fps: 45,
    rttMs: 90,
    probeMs: 200,
    serverMs: 200,
    deviceMs: 380,
    net: "4g",
    downMbps: 9,
    heapBaseMb: 500,
    heapTrend: 0.7,
  },
];

const pad2 = (value: number): string => String(value).padStart(2, "0");
const clock = (totalSeconds: number): string =>
  `${pad2(Math.floor(totalSeconds / 3600))}:${pad2(Math.floor(totalSeconds / 60) % 60)}:${pad2(totalSeconds % 60)}`;
const eventLine = (seconds: number, label: string, text: string): string =>
  `${clock(seconds)} ${label.padEnd(DEFAULT_FORMAT_PROFILE.labelWidth)}${text}`;

/** What the deploy of 10/11 did to every user: more blocked time, slower inputs, fewer frames. */
const DEPLOY_EFFECT = { stalled: 1.9, inp: 1.7, fps: 0.8, deviceMs: 1.8 };

function healthWindow(
  persona: Persona,
  random: () => number,
  index: number,
  version: string,
  sessionIndex: number,
): HealthSummary {
  const after = version === "2.15.0";
  const jitter = (spread: number): number => 1 + (random() * 2 - 1) * spread;
  const stalledMs = Math.round(
    60_000 * persona.stalledShare * (after ? DEPLOY_EFFECT.stalled : 1) * jitter(0.25),
  );
  const inp75 = Math.round(persona.inp75 * (after ? DEPLOY_EFFECT.inp : 1) * jitter(0.2));
  const fps =
    Math.round(Math.min(60, persona.fps * (after ? DEPLOY_EFFECT.fps : 1) * jitter(0.08)) * 10) /
    10;
  const leakingSession = persona.heapTrend > 5 && sessionIndex === 3;
  const heapTrend = leakingSession
    ? persona.heapTrend * jitter(0.1)
    : persona.heapTrend * jitter(0.3);
  const heapPeak = Math.round(
    persona.heapBaseMb + (leakingSession ? index * persona.heapTrend : index * 2),
  );
  const summary: HealthSummary = {
    t0: index * 60,
    secs: 60,
    appV: version,
    lt_n: Math.max(0, Math.round(stalledMs / 450)),
    lt_ms: stalledMs,
    ltP95_ms: Math.round(stalledMs / 14),
    inp75_ms: inp75,
    inp95_ms: Math.round(inp75 * 2.1),
    fps,
    gridRows: 40 + Math.floor(random() * 260),
    probe_ms: Math.round(persona.probeMs * jitter(0.15)),
    srv50_ms: Math.round(persona.serverMs * jitter(0.15)),
    dev50_ms: Math.round(persona.deviceMs * (after ? DEPLOY_EFFECT.deviceMs : 1) * jitter(0.2)),
    ttfb_ms: Math.round((persona.serverMs + persona.rttMs) * jitter(0.15)),
    rtt_ms: Math.round(persona.rttMs * jitter(0.15)),
    down_mbps: persona.downMbps,
    net: persona.net,
    heapPk_mb: heapPeak,
    heapLim_mb: 2048,
    heapTrend_mbpm: Math.round(heapTrend * 10) / 10,
    loafTop: [
      { name: "main.js", ms: Math.round(stalledMs * 0.45) },
      { name: "grid.js", ms: Math.round(stalledMs * 0.3) },
    ],
    actions: [
      { name: "save", ms: Math.round(inp75 * 3.2), n: 1 + (index % 3) },
      { name: "add_line", ms: Math.round(inp75 * 1.6), n: 4 + (index % 5) },
    ],
  };
  const verdict = classifyBottleneck(summary);
  // Signals only the verdict needed: dropped so the line fits the 300 characters unpruned.
  delete summary.ltP95_ms;
  delete summary.down_mbps;
  delete summary.net;
  delete summary.ttfb_ms;
  delete summary.lt_n;
  if (verdict.bottleneck !== "indeterminate") {
    summary.bn = verdict.bottleneck;
  }
  return summary;
}

function sessionOf(persona: Persona, random: () => number, sessionIndex: number): AuditSession {
  const { day, hour, version } = SESSION_DAYS[sessionIndex] as (typeof SESSION_DAYS)[number];
  const startSeconds = hour * 3600;
  const startedLabel = `${pad2(day)}/11/2026 ${pad2(hour)}:00:00`;
  const lines: string[] = [eventLine(startSeconds, "abre", "tela aberta")];

  // Benchmark: one run per session; a contended CPU shows up on the last one.
  const contended = persona.cpuContention === true && sessionIndex === 3;
  const index = contended
    ? Math.round(persona.benchIndex * 0.5)
    : Math.round(persona.benchIndex * (1 + (random() * 2 - 1) * 0.05));
  const runs = [0, 1, 2].map((run) => Math.round((100 / index) * 100 * (1 + (run - 1) * 0.02)));
  const history = [
    ...Array.from({ length: sessionIndex }, (_, earlier) => ({
      at: earlier,
      index: persona.benchIndex,
      quiet: false,
    })),
    {
      at: sessionIndex,
      index: computeBenchIndex(runs) ?? index,
      quiet: contended,
    },
  ];
  const drift = detectBenchDrift(history);
  const bench: BenchResult = {
    idx: computeBenchIndex(runs) ?? index,
    runs_ms: runs,
    worker: true,
    ...(drift
      ? {
          drift_pct: drift.benchDrift_pct,
          ...(drift.cpuContention ? { cpuCont: true } : {}),
        }
      : {}),
  };
  const device: DeviceProfile = {
    ...persona.profile,
    devClass:
      classifyDevice({
        cores: persona.profile.cpu,
        memGb: persona.profile.ram_gb,
        benchIndex: bench.idx,
        gpuClass: persona.gpuClass,
      }).devClass ?? undefined,
  } as DeviceProfile;
  lines.push(
    eventLine(startSeconds + 1, "disp", formatDeviceLine(device, deviceHealthPtBR)),
    eventLine(startSeconds + 2, "bench", formatBenchLine(bench, deviceHealthPtBR)),
  );
  for (let window = 0; window < WINDOWS_PER_SESSION; window += 1) {
    const summary = healthWindow(persona, random, window, version, sessionIndex);
    lines.push(
      eventLine(
        startSeconds + (window + 1) * 60,
        "saude",
        formatHealthLine(summary, deviceHealthPtBR),
      ),
    );
  }
  return {
    type: "session",
    id: `${persona.user.replace("user-", "s")}-${pad2(sessionIndex + 1)}`,
    startedLabel,
    userId: persona.user,
    userName: "",
    env: "producao",
    version,
    screen: `${persona.profile.vpW}x${persona.profile.vpH}`,
    seq: lines.length,
    errors: 0,
    lines,
  };
}

/** One HubSpot object: its id, last change time and the record text. */
export type DeviceFixture = {
  objectId: string;
  modifiedAt: string;
  record: string;
};

/** Builds every fixture in memory, keyed by file name. */
export function buildDeviceFixtures(): Map<string, DeviceFixture> {
  const files = new Map<string, DeviceFixture>();
  for (const persona of PERSONAS) {
    const random = createRandom(SEED + Number(persona.objectId));
    const sessions = SESSION_DAYS.map((_, sessionIndex) =>
      sessionOf(persona, random, sessionIndex),
    );
    const record = renderAuditLog({ preamble: [], items: sessions }, DEFAULT_FORMAT_PROFILE);
    files.set(`${persona.user}.json`, {
      objectId: persona.objectId,
      // Last session day, 15:00 in Sao Paulo (UTC-3), in UTC.
      modifiedAt: "2026-11-12T18:00:00.000Z",
      record,
    });
  }
  return files;
}

const serialize = (fixture: DeviceFixture): string => `${JSON.stringify(fixture, null, 2)}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const checkOnly = process.argv.includes("--check");
  let outdated = 0;
  if (!checkOnly) mkdirSync(FIXTURE_DIR, { recursive: true });
  for (const [name, fixture] of buildDeviceFixtures()) {
    const target = new URL(name, FIXTURE_DIR);
    const text = serialize(fixture);
    let current = "";
    try {
      current = readFileSync(target, "utf8");
    } catch {
      current = "";
    }
    if (current === text) continue;
    outdated += 1;
    if (checkOnly) console.log(`❌ desatualizado: fixtures/device-health/${name}`);
    else writeFileSync(target, text);
  }
  if (checkOnly && outdated > 0) {
    console.log("Rode `bun scripts/generate-device-fixtures.ts`.");
    process.exit(1);
  }
  console.log(`✅ ${outdated} arquivos ${checkOnly ? "desatualizados" : "escritos"}.`);
}
