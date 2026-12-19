import type { AuditLocale, DeviceHealthLocale, RequestLocale } from "../locale.ts";

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

/** Brazilian Portuguese sentences for the recorder, the mutation auditor and the field diff. */
export const ptBR: AuditLocale = {
  emptyValue: "vazio",
  yesValue: "sim",
  noValue: "não",
  invalidNumber: "inválido",
  filledValue: "preenchido",
  decimalSeparator: ",",
  repeated: (base, count) => `${base} (×${count})`,
  droppedEvents: (count) =>
    `a tela descartou ${count} ${plural(count, "evento", "eventos")} por excesso de atividade`,
  edit: (label, before, after) => `${label} ${before} → ${after}`,
  serverReturn: (entries, details, rest) =>
    `retorno do servidor mudou ${entries} ${plural(entries, "linha ou campo", "linhas ou campos")}: ${details}${rest > 0 ? ` (+${rest} mudanças)` : ""}`,
  bulkUpdate: (entries, details, rest) =>
    `atualização em lote mudou ${entries} ${plural(entries, "linha ou campo", "linhas ou campos")}: ${details}${rest > 0 ? ` (+${rest} mudanças)` : ""}`,
  line: (position, code) => {
    const label = position >= 0 ? `linha ${position + 1}` : "linha";
    return code ? `${label} (cód ${code})` : label;
  },
  linesAdded: (count, where, listed) =>
    `${count === 1 ? "linha adicionada" : `${count} linhas adicionadas`}${where}: ${listed}`,
  lineAddedAfter: (position) => ` depois da linha ${position}`,
  lineAddedBefore: (position) => ` antes da linha ${position}`,
  linesRemoved: (count, how, listed, reason) => {
    const word = how === "removed" ? "removida" : "excluída";
    const agreed = count === 1 ? word : `${word.slice(0, -1)}as`;
    return `${count === 1 ? "linha" : "linhas"} ${agreed}: ${listed}${reason ? ` · motivo ${reason}` : ""}`;
  },
  documentReplaced: (lineCount) =>
    `documento carregado com ${lineCount} ${plural(lineCount, "linha", "linhas")}`,
};

/** Brazilian Portuguese sentences for HTTP call summaries (`describeRequest`). */
export const requestPtBR: RequestLocale = {
  noResponse: "sem resposta",
  abortedRequest: "tempo esgotado ou chamada cancelada",
  requestFields: (target, keys) => {
    const list = keys.length > 0 ? ` campos: ${keys.join(", ")}` : "";
    return target ? ` · ${target}${list}` : list ? ` ·${list}` : "";
  },
  requestId: (id) => ` · req ${id}`,
  slowRequest: (method, path, ms) => `requisição lenta: ${method} ${path} (${ms} ms)`,
};

/** Brazilian Portuguese sentences of the device telemetry lines. */
export const deviceHealthPtBR: DeviceHealthLocale = {
  device: "perfil do dispositivo",
  bench: "teste de velocidade do processador",
  health: "saúde do dispositivo",
};
