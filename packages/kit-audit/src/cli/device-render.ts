/** Text, CSV and HTML of the device-health reports. All screen text is pt-BR; a missing signal reads "indisponível". */
import type { DeviceClassLetter, HealthAlert, LoadSummary, VersionReport } from "../core/index.ts";
import type { CollectionPolicy, UserAlert, UserHealth } from "./device-analysis.ts";
import { GPU_TIER_LABELS } from "./gpu-tier.ts";

export const UNAVAILABLE = "indisponível";

/** pt-BR number: decimal comma and dots between thousands; `null` is "indisponível". */
export function fmt(value: number | null | undefined, digits = 0, unit = ""): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return UNAVAILABLE;
  }
  const [whole = "0", fraction] = Number(value.toFixed(digits)).toString().split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${grouped}${fraction ? `,${fraction}` : ""}${unit}`;
}

export const POLICY_NOT_REGISTERED = "política não registrada";

/** What was collected and the consent gate, as one line; old records read "política não registrada". */
export function describeCollection(collection: CollectionPolicy | null): string {
  if (collection === null) return POLICY_NOT_REGISTERED;
  const groups = collection.groups.length > 0 ? collection.groups.join(", ") : "nenhum grupo";
  return `coleta: ${groups} · consent: ${collection.consent ?? UNAVAILABLE}`;
}

/** The "Carga inicial" block, as lines; "indisponível" when the session did not write it. */
export function renderLoad(load: LoadSummary | null): string[] {
  if (load === null) return [`  ${UNAVAILABLE}`];
  const ms = (value: number | undefined): string => fmt(value ?? null, 0, " ms");
  const group = (n: number | undefined, total: number | undefined): string =>
    n === undefined ? UNAVAILABLE : `${fmt(n)} (${ms(total)})`;
  return [
    `  Rede: DNS ${ms(load.dns_ms)} · TCP ${ms(load.tcp_ms)} · TLS ${ms(load.tls_ms)} · primeiro byte ${ms(load.ttfb_ms)} · download ${ms(load.dl_ms)}`,
    `  Página: interpretação ${ms(load.parse_ms)} · DOMContentLoaded ${ms(load.dcl_ms)} · load ${ms(load.load_ms)}`,
    `  Tamanho: ${fmt(load.xfer_kb ?? null, 0, " KB")} transferidos · ${fmt(load.dec_kb ?? null, 0, " KB")} descompactados${load.cache_hit ? " · veio do cache" : ""}`,
    `  Recursos: scripts ${group(load.jsN, load.jsMs)} · estilos ${group(load.cssN, load.cssMs)} · chamadas à API ${group(load.apiN, load.apiMs)}`,
    `  Mais lentos: ${load.slowTop?.map((item) => `${item.name} ${ms(item.ms)}`).join(", ") ?? UNAVAILABLE}`,
  ];
}

const CAUSE: Record<"device" | "server" | "network", string> = {
  device: "dispositivo",
  server: "servidor",
  network: "rede",
};

/** "62% dispositivo, 30% servidor, 8% rede", biggest first; empty shares left out. */
export function describeBottleneck(health: UserHealth): string {
  const share = health.bottleneck;
  if (share === null) return UNAVAILABLE;
  const parts = (["device", "server", "network"] as const)
    .map((cause) => ({ cause, pct: share[cause] }))
    .filter((part) => part.pct > 0)
    .sort((a, b) => b.pct - a.pct)
    .map((part) => `${fmt(part.pct)}% ${CAUSE[part.cause]}`);
  return parts.join(", ");
}

/** The one-line health of a session: blocked share, INP p75, fps and the main cause. */
export function describeSessionHealth(health: UserHealth): string {
  const share = health.bottleneck;
  const main =
    share === null
      ? UNAVAILABLE
      : (["device", "server", "network"] as const)
          .map((cause) => ({ cause, pct: share[cause] }))
          .sort((a, b) => b.pct - a.pct)[0];
  const cause = main === undefined || typeof main === "string" ? UNAVAILABLE : CAUSE[main.cause];
  return `saúde: travado ${fmt(health.stalled.pctOfTime, 1, "%")} · INP p75 ${fmt(health.inp.p75Ms, 0, " ms")} · ${fmt(health.fps, 1)} fps · gargalo: ${cause}`;
}

const METRIC_LABEL: Record<string, string> = {
  inp75_ms: "INP p75",
  stallPerMin_ms: "tempo travado por minuto",
  fps: "FPS",
  ltP95_ms: "travada longa (p95)",
  heapPk_mb: "pico de memória",
  api95_ms: "API p95",
};
const METRIC_UNIT: Record<string, string> = {
  inp75_ms: " ms",
  stallPerMin_ms: " ms",
  ltP95_ms: " ms",
  heapPk_mb: " MB",
  api95_ms: " ms",
};

/** The lines for the newer signals; none when the records carry none of them. */
function renderExtras(extras: UserHealth["extras"]): string[] {
  if (Object.values(extras).every((value) => value === null)) return [];
  return [
    `  CPU: pressão ${extras.cpuPressure ?? UNAVAILABLE} · ${fmt(extras.cpuPressureSeriousPct, 0, "% do tempo em pressão séria")} · relatórios do navegador ${fmt(extras.reports)} · folga do heap ${fmt(extras.heapHeadroomPct, 0, "%")}`,
  ];
}

/** The detailed report of one user, as lines of text. */
export function renderUserHealth(health: UserHealth): string[] {
  const p = health.profile;
  const lines: string[] = [
    `Usuário ${health.user} · objeto ${health.objectIds.join(", ")} · ${health.sessions} ${health.sessions === 1 ? "sessão" : "sessões"} · ${health.windows} ${health.windows === 1 ? "janela" : "janelas"} · versão ${health.versions.join(", ") || UNAVAILABLE}`,
    "",
    "Dispositivo",
    `  Classe: ${health.deviceClass ?? UNAVAILABLE}${health.deviceClass ? ` (confiança ${fmt(health.deviceClassConfidence * 100)}%)` : ""}`,
    `  ${p.os ?? UNAVAILABLE} · ${p.browser ?? UNAVAILABLE} · ${p.cores === null ? UNAVAILABLE : `${p.cores} núcleos`} · ${p.ramGb === null ? UNAVAILABLE : `${fmt(p.ramGb, 2)}${p.ramCapped ? "+" : ""} GB de RAM`} · GPU ${p.gpu ?? UNAVAILABLE}${p.gpuClass ? ` (${p.gpuClass})` : ""} · faixa da GPU ${GPU_TIER_LABELS[p.gpuTier]} · tela ${p.screen ?? UNAVAILABLE}`,
    `  Benchmark: índice ${fmt(health.benchmark.index)} (100 é a máquina de referência) · deriva ${fmt(health.benchmark.driftPct, 1, "%")} · contenção de CPU: ${health.benchmark.cpuContention === null ? UNAVAILABLE : health.benchmark.cpuContention ? "sim" : "não"}`,
    "",
    "Política de coleta",
    `  ${describeCollection(health.collection)}`,
    "",
    "Carga inicial",
    ...renderLoad(health.load),
    "",
    "Saúde",
    `  Memória: pico ${fmt(health.memory.peakMb, 0, " MB")} · tendência ${health.memory.trendMbPerMin === null ? UNAVAILABLE : `${health.memory.trendMbPerMin >= 0 ? "+" : ""}${fmt(health.memory.trendMbPerMin, 1)} MB/min`}${health.memory.leakSuspected ? " (vazamento provável)" : ""}`,
    `  Travado: ${fmt(health.stalled.pctOfTime, 1, "% do tempo")} · ${fmt(health.stalled.msPerMinute, 0, " ms por minuto")}`,
    `  Resposta: INP p75 ${fmt(health.inp.p75Ms, 0, " ms")} · p95 ${fmt(health.inp.p95Ms, 0, " ms")} · FPS ${fmt(health.fps, 1)}`,
    ...renderExtras(health.extras),
    `  Rede: RTT ${fmt(health.network.rttMs, 0, " ms")} · sonda ${fmt(health.network.probeMs, 0, " ms")}`,
    `  Gargalo provável: ${describeBottleneck(health)}${health.bottleneck && health.bottleneck.undeterminedPct > 0 ? ` (sem veredito em ${fmt(health.bottleneck.undeterminedPct)}% do tempo)` : ""}`,
    "",
  ];
  lines.push("Scripts mais pesados");
  if (health.culprits.length === 0) lines.push(`  ${UNAVAILABLE}`);
  health.culprits.forEach((culprit, index) =>
    lines.push(
      `  ${index + 1}. ${culprit.name}: ${fmt(culprit.totalMs, 0, " ms")} em ${culprit.windows} ${culprit.windows === 1 ? "janela" : "janelas"}`,
    ),
  );
  lines.push("", "Ações lentas (p75)");
  if (health.slowActions.length === 0) lines.push(`  ${UNAVAILABLE}`);
  for (const action of health.slowActions) {
    lines.push(`  ${action.name}: ${fmt(action.p75Ms, 0, " ms")} (${action.runs}x)`);
  }
  lines.push("", "Custo por faixa de linhas da grade (ms travados por 100 linhas)");
  if (health.costPerRows.every((band) => band.n === 0)) {
    lines.push(`  ${UNAVAILABLE}`);
  } else {
    for (const band of health.costPerRows) {
      lines.push(
        `  ${band.band} linhas: ${band.msPer100Rows === undefined ? UNAVAILABLE : fmt(band.msPer100Rows, 1, " ms")}${band.n > 0 ? ` (${band.n} ${band.n === 1 ? "janela" : "janelas"})` : ""}`,
      );
    }
  }
  lines.push("", "Contra o normal dele");
  if (health.baseline === null) {
    lines.push(`  ${UNAVAILABLE} (poucas janelas para uma linha de base)`);
  } else if (health.baseline.worseThanUsual && health.baseline.worst) {
    const worst = health.baseline.metrics.find(
      (item) => item.metric === health.baseline?.worst?.metric,
    );
    lines.push(
      `  Pior que o normal dele: ${METRIC_LABEL[health.baseline.worst.metric] ?? health.baseline.worst.metric} está em ${fmt(worst?.value, 0, METRIC_UNIT[health.baseline.worst.metric] ?? "")} e o normal é ${fmt(worst?.median, 0, METRIC_UNIT[health.baseline.worst.metric] ?? "")}`,
    );
  } else {
    lines.push("  Dentro do normal dele nas últimas janelas.");
  }
  return lines;
}

// ---- fleet table -----------------------------------------------------------

/** One cell: the text shown and the value used to sort. */
export type Cell = { text: string; sort: number | string | null };

export const FLEET_HEADERS = [
  "Usuário",
  "SO",
  "Navegador",
  "Núcleos",
  "RAM (GB)",
  "Classe",
  "Benchmark",
  "INP p75 (ms)",
  "% do tempo travado",
  "% de sessões com gargalo no dispositivo",
  "Versão(ões)",
  "Sessões",
  "Pontuação",
  "Faixa da GPU",
  "Folga do heap (%)",
  "Relatórios",
  "Pressão de CPU",
  "Política de coleta",
] as const;

const CLASS_ORDER: Record<DeviceClassLetter, number> = {
  A: 0,
  B: 1,
  C: 2,
  D: 3,
};

const cell = (value: number | null, digits = 0, text?: string | null): Cell => ({
  text: text ?? fmt(value, digits),
  sort: value,
});

/** The cells of one fleet row, in `FLEET_HEADERS` order. */
export function fleetCells(health: UserHealth): Cell[] {
  const p = health.profile;
  const text = (value: string | null): Cell => ({
    text: value ?? UNAVAILABLE,
    sort: value,
  });
  return [
    { text: health.user, sort: health.user },
    text(p.os),
    text(p.browser),
    cell(p.cores),
    {
      text: `${fmt(p.ramGb, 2)}${p.ramCapped && p.ramGb !== null ? "+" : ""}`,
      sort: p.ramGb,
    },
    {
      text: health.deviceClass ?? UNAVAILABLE,
      sort: health.deviceClass === null ? null : CLASS_ORDER[health.deviceClass],
    },
    cell(health.benchmark.index),
    cell(health.inp.p75Ms),
    cell(health.stalled.pctOfTime, 1),
    cell(health.deviceBottleneckSessionsPct, 0),
    {
      text: health.versions.join(", ") || UNAVAILABLE,
      sort: health.versions.join(","),
    },
    cell(health.sessions),
    cell(health.score, 1),
    text(GPU_TIER_LABELS[health.profile.gpuTier]),
    cell(health.extras.heapHeadroomPct),
    cell(health.extras.reports),
    text(health.extras.cpuPressure),
    {
      text: describeCollection(health.collection),
      sort: describeCollection(health.collection),
    },
  ];
}

function pad(text: string, width: number, right: boolean): string {
  return right ? text.padStart(width) : text.padEnd(width);
}

/** A plain-text table; numbers to the right. */
export function renderTable(
  headers: readonly string[],
  rows: ReadonlyArray<readonly string[]>,
  rightFrom = 3,
): string[] {
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...rows.map((row) => (row[column] ?? "").length)),
  );
  const line = (cells: readonly string[]): string =>
    cells
      .map((text, column) => pad(text, widths[column] ?? 0, column >= rightFrom && column !== 10))
      .join("  ")
      .trimEnd();
  return [line(headers), line(widths.map((width) => "-".repeat(width))), ...rows.map(line)];
}

export function renderFleetText(users: readonly UserHealth[]): string[] {
  const short = [
    "Usuário",
    "SO",
    "Navegador",
    "Núcl.",
    "RAM",
    "Classe",
    "Bench",
    "INP p75",
    "Travado",
    "Gargalo disp.",
    "Versão",
    "Sessões",
    "Pontos",
  ];
  const rows = users.map((user) => {
    const cells = fleetCells(user)
      .slice(0, short.length)
      .map((item) => item.text);
    return cells.map((text, column) =>
      column === 8 && text !== UNAVAILABLE
        ? `${text}%`
        : column === 9 && text !== UNAVAILABLE
          ? `${text}%`
          : text,
    );
  });
  return renderTable(short, rows);
}

// ---- CSV -------------------------------------------------------------------

/** The CSV keeps its original 13 columns; later columns (GPU tier, new signals, policy) are for the HTML and JSON. */
const CSV_COLUMNS = 13;

/** Characters a spreadsheet reads as the start of a formula (OWASP list, with the minus sign). */
const FORMULA_START = /^[=+\-@\t\r]/;

/** One CSV field: quoted when needed, and a leading formula character of a TEXT cell is neutralized (a number such as `-5` is data, not text, and stays as it is). */
export function csvField(value: string, separator: string, isNumber = false): string {
  const safe = !isNumber && FORMULA_START.test(value) ? `'${value}` : value;
  return safe.includes(separator) || /["\n\r]/.test(safe)
    ? `"${safe.replaceAll('"', '""')}"`
    : safe;
}

/** CSV with a BOM (Excel opens it as UTF-8), `\r\n` lines, decimal comma unless the separator is a comma, and empty cells for missing signals. */
export function renderFleetCsv(users: readonly UserHealth[], separator = ";"): string {
  const decimal = separator === "," ? "." : ",";
  const rows = users.map((user) =>
    fleetCells(user)
      .slice(0, CSV_COLUMNS)
      .map((item, column): { text: string; isNumber: boolean } => {
        if (item.text === UNAVAILABLE) return { text: "", isNumber: false };
        // Column 5 (class) sorts by tier but is written as its letter.
        if (
          typeof item.sort === "number" &&
          ![5].includes(column) &&
          !(column === 4 && item.text.endsWith("+"))
        ) {
          return {
            text: String(item.sort).replace(".", decimal),
            isNumber: true,
          };
        }
        return { text: item.text, isNumber: false };
      }),
  );
  const header = FLEET_HEADERS.slice(0, CSV_COLUMNS).map((text) => ({
    text,
    isNumber: false,
  }));
  const body = [header, ...rows]
    .map((row) => row.map((cell) => csvField(cell.text, separator, cell.isNumber)).join(separator))
    .join("\r\n");
  return `﻿${body}\r\n`;
}

// ---- HTML ------------------------------------------------------------------

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** A self-contained report: no external font, image or script, no brand. */
export function renderFleetHtml(
  users: readonly UserHealth[],
  period: { from: string; to: string },
): string {
  const counts = (["A", "B", "C", "D"] as const).map(
    (letter) => `${letter}: ${users.filter((u) => u.deviceClass === letter).length}`,
  );
  const head = [
    '<th data-type="number" title="Posição no ranking (1 é o pior)">#</th>',
    ...FLEET_HEADERS.map(
      (header, column) =>
        `<th data-type="${[3, 4, 6, 7, 8, 9, 11, 12, 14, 15].includes(column) || column === 5 ? "number" : "text"}">${escapeHtml(header)}</th>`,
    ),
  ].join("");
  const body = users
    .map((user, rank) => {
      const cells = fleetCells(user)
        .map((item) => {
          const sort = item.sort === null ? "" : String(item.sort);
          const empty = item.text === UNAVAILABLE ? ' class="na"' : "";
          return `<td${empty} data-sort="${escapeHtml(sort)}">${escapeHtml(item.text)}</td>`;
        })
        .join("");
      return `<tr><td data-sort="${rank + 1}">${rank + 1}</td>${cells}</tr>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Saúde dos dispositivos</title>
<style>
:root { color-scheme: light dark; --bg: #fff; --fg: #1d2330; --muted: #5d6676; --line: #d9dde5; --head: #eef1f6; }
@media (prefers-color-scheme: dark) { :root { --bg: #14171d; --fg: #e8ebf1; --muted: #98a1b1; --line: #2d3340; --head: #1d222b; } }
body { margin: 0; padding: 24px 16px; background: var(--bg); color: var(--fg); font: 14px/1.45 system-ui, sans-serif; }
h1 { font-size: 20px; margin: 0 0 4px; }
p { margin: 0 0 16px; color: var(--muted); }
.wrap { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { padding: 6px 10px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; }
th { background: var(--head); cursor: pointer; user-select: none; position: sticky; top: 0; }
td[data-sort]:not(:first-child) { font-variant-numeric: tabular-nums; }
td.na { color: var(--muted); font-style: italic; }
</style>
</head>
<body>
<h1>Saúde dos dispositivos</h1>
<p>Período ${escapeHtml(period.from)} a ${escapeHtml(period.to)} · ${users.length} usuários · classes ${counts.join(" · ")} · do pior para o melhor pela pontuação (0 é saudável, 100 é o pior). Clique no título de uma coluna para ordenar.</p>
<div class="wrap">
<table id="fleet">
<thead><tr>${head}</tr></thead>
<tbody>
${body}
</tbody>
</table>
</div>
<script>
(function () {
  var table = document.getElementById('fleet');
  var heads = table.tHead.rows[0].cells;
  Array.prototype.forEach.call(heads, function (head, column) {
    var ascending = true;
    head.addEventListener('click', function () {
      var numeric = head.getAttribute('data-type') === 'number';
      var rows = Array.prototype.slice.call(table.tBodies[0].rows);
      rows.sort(function (a, b) {
        var x = a.cells[column].getAttribute('data-sort');
        var y = b.cells[column].getAttribute('data-sort');
        if (x === '' && y === '') return 0;
        if (x === '') return 1;
        if (y === '') return -1;
        var result = numeric ? Number(x) - Number(y) : x.localeCompare(y, 'pt-BR');
        return ascending ? result : -result;
      });
      ascending = !ascending;
      rows.forEach(function (row) { table.tBodies[0].appendChild(row); });
    });
  });
})();
</script>
</body>
</html>
`;
}

// ---- alerts and versions -----------------------------------------------------

const RULE_LABEL: Record<string, string> = {
  "inp-streak": "INP alto por várias sessões seguidas",
  "stalled-time": "muito tempo travado por minuto",
  "memory-leak": "memória crescendo (vazamento provável)",
};

export function describeAlert(alert: HealthAlert): string {
  const evidence = Object.entries(alert.evidence)
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
  return `${alert.severity === "critical" ? "crítico" : "aviso"} · ${RULE_LABEL[alert.rule] ?? alert.rule} · ${evidence}`;
}

export function renderAlerts(alerts: readonly UserAlert[]): string[] {
  return alerts.map((alert) => `${alert.user} · ${describeAlert(alert)}`);
}

const VERDICT: Record<"worse" | "same" | "better", string> = {
  worse: "pior",
  same: "igual",
  better: "melhor",
};

export function renderVersions(report: VersionReport): string[] {
  const lines: string[] = [];
  const rows = report.versions.map((v) => [
    v.version,
    String(v.windows),
    fmt(v.inp75_p50 ?? null),
    fmt(v.inp75_p75 ?? null),
    fmt(v.stallPerMin_p50 ?? null),
    fmt(v.stallPerMin_p75 ?? null),
    fmt(v.fps_p50 ?? null, 1),
    v.deviceBottleneck_pct === undefined ? UNAVAILABLE : `${fmt(v.deviceBottleneck_pct)}%`,
  ]);
  lines.push(
    ...renderTable(
      [
        "Versão",
        "Janelas",
        "INP p50",
        "INP p75",
        "Travado/min p50",
        "Travado/min p75",
        "FPS p50",
        "Gargalo disp.",
      ],
      rows,
      1,
    ),
  );
  for (const comparison of report.comparisons) {
    const d = comparison.deltas;
    const delta = (value: number | undefined, unit: string): string =>
      value === undefined ? UNAVAILABLE : `${value > 0 ? "+" : ""}${fmt(value, 1)}${unit}`;
    lines.push(
      "",
      `${comparison.from} para ${comparison.to}: ${VERDICT[comparison.verdict]}${comparison.enough ? "" : " (poucas janelas para julgar)"}`,
      `  INP p75: ${delta(d.inp75_p75, " ms")}${comparison.metrics.inp75_p75 ? ` (${VERDICT[comparison.metrics.inp75_p75]})` : ""}`,
      `  Travado por minuto (p75): ${delta(d.stallPerMin_p75, " ms")}${comparison.metrics.stallPerMin_p75 ? ` (${VERDICT[comparison.metrics.stallPerMin_p75]})` : ""}`,
      `  FPS (p50): ${delta(d.fps_p50, "")}${comparison.metrics.fps_p50 ? ` (${VERDICT[comparison.metrics.fps_p50]})` : ""}`,
      `  Gargalo no dispositivo: ${delta(d.deviceBottleneck_pct, " pontos")}${comparison.metrics.deviceBottleneck_pct ? ` (${VERDICT[comparison.metrics.deviceBottleneck_pct]})` : ""}`,
    );
  }
  return lines;
}
