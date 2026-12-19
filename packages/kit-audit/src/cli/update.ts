/**
 * Self-update of the CLI. When a newer version exists the CLI installs it and
 * runs the command again with it; when the running version is below a
 * mandatory minimum and cannot be updated, it stops with a clear message.
 *
 * Everything the process touches (registry lookup, install, re-run, cache)
 * comes in through `deps`, so the whole flow is testable offline. A failed
 * check never blocks a command unless the minimum is violated.
 */

export type VersionInfo = { latest: string; minimum?: string | undefined };

export type UpdateCacheEntry = {
  checkedAt: number;
  info?: VersionInfo | undefined;
  /** Last lookup that failed, so a dead network is not retried on every run. */
  lastAttemptAt?: number | undefined;
  /** Last install that failed, so a failing install is not retried on every run. */
  installFailedAt?: number | undefined;
};

export type UpdateDeps = {
  name: string;
  current: string;
  env: Readonly<Record<string, string | undefined>>;
  isInteractive: boolean;
  now: () => number;
  readCache: () => Promise<unknown>;
  writeCache: (entry: UpdateCacheEntry) => Promise<void>;
  lookup: (name: string) => Promise<VersionInfo>;
  install: (name: string) => Promise<boolean>;
  /** Runs the same command again with the freshly installed CLI; resolves to its exit code, or undefined when it could not start. */
  rerun: () => Promise<number | undefined>;
  warn: (message: string) => void;
};

export type UpdateOutcome = { proceed: true } | { proceed: false; code: number };

export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const LOOKUP_TIMEOUT_MS = 3000;

/** Parses `1.2.3` (pre-release and build suffixes ignored); undefined when malformed. */
export function parseVersion(version: string): [number, number, number] | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (match === null) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Negative when a < b, zero when equal, positive when a > b; undefined when either is malformed. */
export function compareVersions(a: string, b: string): number | undefined {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left === undefined || right === undefined) return undefined;
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] as number) - (right[index] as number);
    if (difference !== 0) return difference;
  }
  return 0;
}

function isDisabled(env: UpdateDeps["env"]): boolean {
  return (
    env.TH_AUDIT_NO_UPDATE === "1" ||
    env.TH_AUDIT_UPDATED === "1" ||
    (env.CI !== undefined && env.CI !== "" && env.CI !== "false")
  );
}

async function timed<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function isVersionInfo(value: unknown): value is VersionInfo {
  if (typeof value !== "object" || value === null) return false;
  const { latest, minimum } = value as Record<string, unknown>;
  return typeof latest === "string" && (minimum === undefined || typeof minimum === "string");
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Keeps only what has the expected shape; anything else counts as no cache. */
function parseCache(raw: unknown): UpdateCacheEntry | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const entry = raw as Record<string, unknown>;
  const checkedAt = asNumber(entry.checkedAt);
  if (checkedAt === undefined) return undefined;
  return {
    checkedAt,
    info: isVersionInfo(entry.info)
      ? { latest: entry.info.latest, minimum: entry.info.minimum }
      : undefined,
    lastAttemptAt: asNumber(entry.lastAttemptAt),
    installFailedAt: asNumber(entry.installFailedAt),
  };
}

function isRecent(deps: UpdateDeps, at: number | undefined): boolean {
  return at !== undefined && deps.now() - at < UPDATE_CHECK_INTERVAL_MS;
}

async function save(deps: UpdateDeps, entry: UpdateCacheEntry): Promise<void> {
  try {
    await deps.writeCache(entry);
  } catch {
    // an unwritable cache only means a new lookup next time
  }
}

async function freshInfo(
  deps: UpdateDeps,
  cache: UpdateCacheEntry | undefined,
): Promise<VersionInfo | undefined> {
  if (cache?.info !== undefined && isRecent(deps, cache.checkedAt)) {
    return cache.info;
  }
  // A recent failed lookup is not repeated: the stale answer (if any) stands.
  if (isRecent(deps, cache?.lastAttemptAt)) return cache?.info;
  let info: unknown;
  try {
    info = await timed(deps.lookup(deps.name), LOOKUP_TIMEOUT_MS);
  } catch {
    info = undefined;
  }
  if (!isVersionInfo(info) || parseVersion(info.latest) === undefined) {
    await save(deps, {
      ...cache,
      checkedAt: cache?.checkedAt ?? 0,
      lastAttemptAt: deps.now(),
    });
    return cache?.info;
  }
  const valid: VersionInfo = { latest: info.latest, minimum: info.minimum };
  await save(deps, { checkedAt: deps.now(), info: valid });
  return valid;
}

export async function ensureUpToDate(deps: UpdateDeps): Promise<UpdateOutcome> {
  if (isDisabled(deps.env)) return { proceed: true };
  let cache: UpdateCacheEntry | undefined;
  try {
    cache = parseCache(await deps.readCache());
  } catch {
    cache = undefined;
  }
  const info = await freshInfo(deps, cache);
  if (info === undefined) return { proceed: true };

  const behindLatest = compareVersions(deps.current, info.latest);
  const belowMinimum =
    info.minimum === undefined ? undefined : compareVersions(deps.current, info.minimum);
  const isOutdated = behindLatest !== undefined && behindLatest < 0;
  const isTooOld = belowMinimum !== undefined && belowMinimum < 0;
  if (!isOutdated && !isTooOld) return { proceed: true };

  const manual = `npm install -g ${deps.name}@latest`;
  if (deps.isInteractive || isTooOld) {
    deps.warn(
      `th-audit ${deps.current} está desatualizado (última: ${info.latest}). Atualizando...`,
    );
    let installed = false;
    if (!isRecent(deps, cache?.installFailedAt)) {
      try {
        installed = await deps.install(deps.name);
      } catch {
        installed = false;
      }
      if (!installed) {
        await save(deps, {
          checkedAt: cache?.checkedAt ?? deps.now(),
          info,
          installFailedAt: deps.now(),
        });
      }
    }
    if (installed) {
      let code: number | undefined;
      try {
        code = await deps.rerun();
      } catch {
        code = undefined;
      }
      if (code !== undefined) return { proceed: false, code };
      // The new CLI could not be started: keep going with this one unless it is too old.
    }
    if (isTooOld) {
      deps.warn(
        `Não consegui atualizar e esta versão não é mais aceita (mínima: ${info.minimum}). Rode: ${manual}`,
      );
      return { proceed: false, code: 1 };
    }
    deps.warn(`Não consegui atualizar. Rode: ${manual}`);
    return { proceed: true };
  }
  deps.warn(
    `th-audit ${deps.current} está desatualizado (última: ${info.latest}). Rode: ${manual}`,
  );
  return { proceed: true };
}
