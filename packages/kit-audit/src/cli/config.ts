/**
 * Project settings for the read commands: `th-audit.config.json` or the
 * `"th-audit"` field of `package.json`, searched from the cwd upwards.
 * Command line flags win over the file; the file wins over the defaults.
 */
import {
  createFormatProfile,
  type AuditFormatProfile,
  type AuditFormatProfileOverrides,
} from "../hubspot/index.ts";
import {
  defaultDeviceSettings,
  parseDeviceSettings,
  type DeviceSettings,
} from "./device-config.ts";
import { readIfExists } from "./files.ts";
import { ancestors, joinPath, projectContext } from "./project.ts";
import { DEFAULT_OBJECT_TYPE, DEFAULT_PROPERTY, type CliDeps, type ParsedFlags } from "./shared.ts";

export const CONFIG_FILE = "th-audit.config.json";
const PACKAGE_FIELD = "th-audit";

const STRING_FIELDS = ["title", "compressedPrefix", "timeZone"] as const;
const NUMBER_FIELDS = [
  "labelWidth",
  "storedBudget",
  "propertyMaxCharacters",
  "maxEventNumber",
  "maxEventsPerBatch",
  "maxTextCharacters",
] as const;
const OBJECT_FIELDS = ["labels", "headerWords"] as const;
const TARGET_FIELDS = ["property", "objectType"] as const;
const KNOWN_FIELDS: readonly string[] = [
  ...STRING_FIELDS,
  ...NUMBER_FIELDS,
  ...OBJECT_FIELDS,
  ...TARGET_FIELDS,
  "readPrefixes",
  "device",
];

export type ProjectConfig = {
  /** Where it came from: the file path, with `#th-audit` for the package.json field. */
  source: string;
  /** Where to read: the property and the object type. */
  property?: string;
  objectType?: string;
  /** Optional `device` block (limits, alert rules, score weights). */
  device?: DeviceSettings;
  /** Profile fields (`createFormatProfile` overrides). */
  profile: AuditFormatProfileOverrides;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates the parsed JSON; keys starting with `//` are comments. */
export function parseConfig(value: unknown, source: string): ProjectConfig | { error: string } {
  if (!isRecord(value)) {
    return { error: `${source}: o conteúdo deve ser um objeto JSON.` };
  }
  const fail = (message: string) => ({ error: `${source}: ${message}` });
  const profile: Record<string, unknown> = {};
  const config: ProjectConfig = { source, profile };
  for (const [key, field] of Object.entries(value)) {
    if (key.startsWith("//")) continue;
    if (!KNOWN_FIELDS.includes(key)) {
      return fail(`campo desconhecido "${key}". Campos aceitos: ${KNOWN_FIELDS.join(", ")}.`);
    }
    if (
      [...STRING_FIELDS, ...TARGET_FIELDS].some((name) => name === key) &&
      (typeof field !== "string" || field.trim() === "")
    ) {
      return fail(`"${key}" deve ser um texto não vazio.`);
    }
    if (
      NUMBER_FIELDS.some((name) => name === key) &&
      !(Number.isSafeInteger(field) && (field as number) > 0)
    ) {
      return fail(`"${key}" deve ser um número inteiro maior que zero.`);
    }
    if (OBJECT_FIELDS.some((name) => name === key)) {
      if (!isRecord(field)) return fail(`"${key}" deve ser um objeto.`);
      const bad = Object.entries(field).find(([, text]) => typeof text !== "string");
      if (bad) return fail(`"${key}.${bad[0]}" deve ser um texto.`);
    }
    if (
      key === "readPrefixes" &&
      !(
        Array.isArray(field) &&
        field.every((item) => typeof item === "string" && item.trim() !== "")
      )
    ) {
      return fail('"readPrefixes" deve ser uma lista de textos não vazios.');
    }
    if (key === "device") {
      const device = parseDeviceSettings(field, source);
      if ("error" in device) return device;
      config.device = device;
      continue;
    }
    if (key === "property") config.property = field as string;
    else if (key === "objectType") config.objectType = field as string;
    else profile[key] = field;
  }
  return config;
}

/**
 * The project config found from the cwd upwards, `undefined` when there is
 * none, or an error when the file is invalid.
 */
export async function loadProjectConfig(
  deps: CliDeps,
): Promise<ProjectConfig | undefined | { error: string }> {
  const context = projectContext(deps);
  for (const folder of ancestors(context.cwd)) {
    const dedicatedPath = joinPath(folder, CONFIG_FILE);
    const dedicated = await readIfExists(context.fs, dedicatedPath);
    if (dedicated !== undefined) {
      try {
        return parseConfig(JSON.parse(dedicated), dedicatedPath);
      } catch {
        return { error: `${dedicatedPath}: JSON inválido.` };
      }
    }
    const manifestPath = joinPath(folder, "package.json");
    const manifest = await readIfExists(context.fs, manifestPath);
    if (manifest === undefined) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(manifest);
    } catch {
      continue;
    }
    if (isRecord(parsed) && PACKAGE_FIELD in parsed) {
      return parseConfig(parsed[PACKAGE_FIELD], `${manifestPath} (campo "${PACKAGE_FIELD}")`);
    }
  }
  return undefined;
}

export type ReadSettings = {
  profile: AuditFormatProfile;
  objectType: string;
  property: string;
  device: DeviceSettings;
};

/** Profile, object type and property: flags, then the project config, then the defaults. */
export async function resolveReadSettings(
  deps: CliDeps,
  parsed: Extract<ParsedFlags, { values: unknown }>,
): Promise<ReadSettings | { error: string }> {
  const config = await loadProjectConfig(deps);
  if (config !== undefined && "error" in config) return config;
  const prefixes = parsed.repeated.get("--prefix");
  const overrides: AuditFormatProfileOverrides = {
    ...config?.profile,
    ...(prefixes === undefined ? {} : { readPrefixes: prefixes }),
  };
  try {
    return {
      profile: createFormatProfile(overrides),
      device: config?.device ?? defaultDeviceSettings(),
      objectType: parsed.values.get("--object-type") ?? config?.objectType ?? DEFAULT_OBJECT_TYPE,
      property: parsed.values.get("--property") ?? config?.property ?? DEFAULT_PROPERTY,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      error: `${config ? `${config.source}: ` : ""}${reason}`,
    };
  }
}

/** Example file written by `th-audit init --config`; defaults, so nothing changes until edited. */
export const EXAMPLE_CONFIG = `${JSON.stringify(
  {
    "//": "Configuração do th-audit lida pela CLI (read, summary, search). Flags da linha de comando vencem este arquivo. Chaves que começam com // são comentários.",
    "//title": "Primeira linha do registro. Deve ser igual ao título usado na gravação.",
    title: "Registro de auditoria",
    "//compressedPrefix":
      "Prefixo do valor compactado (gzip + base64) gravado. Um texto sem espaços.",
    compressedPrefix: "th-gzip-v1:",
    "//readPrefixes":
      'Outros prefixos aceitos só na leitura (histórico gravado com outro prefixo). Exemplo: ["acme-gzip-v1:"].',
    readPrefixes: [],
    "//timeZone": "Fuso IANA do relógio impresso.",
    timeZone: "America/Sao_Paulo",
    "//property": "Propriedade do HubSpot onde o registro está (flag --property).",
    property: "auditoria",
    "//objectType": "Tipo do objeto do HubSpot (flag --object-type).",
    objectType: "deals",
    "//outros":
      "Também aceitos: labels, headerWords, labelWidth, storedBudget, propertyMaxCharacters, maxEventNumber, maxEventsPerBatch, maxTextCharacters.",
  },
  null,
  2,
)}\n`;
