/**
 * Starts the audit of one browser session: a recorder, the sink, the taps,
 * the request captures and the "opened the screen" line, all torn down by one
 * `stop()`.
 */
import {
  createAuditRecorder,
  installAuditSink,
  type AuditKind,
  type AuditLocale,
  type AuditRecorder,
  type AuditTimers,
  type AuditTransport,
  resolveTextSanitizer,
  type SanitizeTextOption,
} from "../core/index.ts";
import { installFetchCapture, type CorrelationOptions } from "./fetch-capture.ts";
import { browserPtBR, type BrowserLocale } from "./locale.ts";
import { DEFAULT_LONG_TASK_MS, installLongTaskObserver } from "./long-task.ts";
import { createSpan } from "./span.ts";
import { installNavigationTap } from "./navigation.ts";
import {
  describeRequest,
  type AuditedRequest,
  type RequestDescribeOptions,
} from "../core/index.ts";
import {
  describeSessionOpen,
  generateSessionId,
  screenSize,
  type SessionOpenInfo,
} from "./session.ts";
import { startLazyDeviceCollector } from "./device/lazy.ts";
import type { CallTiming, DeviceAudit, DeviceOptions } from "./device/types.ts";
import { installAuditTaps, type AuditTapsOptions } from "./taps.ts";
import { installXhrCapture } from "./xhr-capture.ts";

/** Options of `startBrowserAudit`; also accepts injectable timers (`now`, `setTimer`, `clearTimer`) for tests. */
export type BrowserAuditOptions = Partial<AuditTimers> & {
  /** Returns the id of the current user, read at each batch; declared by the host app and never verified. */
  userId: () => string;
  /** Returns the display name of the user. Optional; the destination may ignore it outside non-production. */
  userName?: () => string;
  /** Version of the host app, stamped on every batch. */
  version: string;
  /** Delivers each batch to the destination (see `createHttpTransport`); the audit never sends anything on its own. */
  transport: AuditTransport;
  /** Id of this session. Default: a generated `sess-` id. */
  sessionId?: string;
  /** Phrase about what is open ("deal 123"), written on the first line. Default: none. */
  subject?: string;
  /** Pixels-per-point reader; called after the first paint (it forces a style recalculation). Default: not read. */
  readUiScale?: () => number | undefined;
  /** Language of the lines written by the core. Default: pt-BR. */
  locale?: AuditLocale;
  /** Language of the lines written by the browser adapter (clicks, errors, navigation). Default: pt-BR. */
  browserLocale?: BrowserLocale;
  /** Redacts every text before it is cut; `false` turns redaction off. Default: the built-in redaction. */
  sanitizeText?: SanitizeTextOption;
  /** Share of sessions recorded, `0..1`; decided once per session. Default: 1. */
  sampleRate?: number;
  /** Seed of the sampling decision. Default: the session id. */
  sampleSeed?: string;
  /** Remote switch asked before each send; `false` pauses delivery without losing events. Default: always on. */
  enabled?: () => boolean;
  /** Returns true for URLs the audit must not capture, so it never records itself. Default: none ignored. */
  ignoreUrl?: (url: string) => boolean;
  /** Rules for describing HTTP calls (ignored paths, slow calls, body keys). Only paths, methods, status and body field names are recorded; never values. */
  request?: Omit<RequestDescribeOptions, "locale">;
  /** Switches for what is captured automatically. */
  captures?: {
    /** Capture `fetch` calls. Default: true. */
    fetch?: boolean;
    /** Capture `XMLHttpRequest` calls. Default: true. */
    xhr?: boolean;
    /** Capture single-page navigation; records the path only, never the query or hash. Default: true. */
    navigation?: boolean;
    /** Opt-in: scripts, images and stylesheets that fail to load (path only). Default: false. */
    resources?: boolean;
    /** Opt-in: a main-thread task at least this long (ms) becomes a `warn`. `true` uses 200 ms. Default: off. */
    longTaskMs?: number | boolean;
  };
  /** Opt-in device profile and health collection (`device`, `bench` and `health` lines). Default: off; see the table of signals in the README. */
  device?: DeviceOptions;
  /** Opt-in correlation headers for calls to the owner's own API. Default: no header is added. */
  correlation?: Omit<CorrelationOptions, "sessionId">;
  /** Click privacy: controls to leave out, and a name rewriter. Default: every named control is recorded by its accessible name. */
  clicks?: Pick<AuditTapsOptions, "ignoreSelector" | "redactName">;
};

/** Handle of a running browser audit session. */
export type BrowserAudit = {
  /** Id of the session being recorded. */
  sessionId: string;
  /** The underlying recorder, for advanced use (flush, finalize). */
  recorder: AuditRecorder;
  /** Records one line of the given kind; `at` overrides the timestamp (ms). */
  record: (kind: AuditKind, text: string, at?: number) => void;
  /** Runs `fn` recording start, end and duration; errors reach the caller intact. */
  span: <T>(label: string, fn: () => T) => T;
  /** On-demand device recording; every call does nothing unless the `device` option is on. */
  device: DeviceAudit;
  /** Finalizes the session, delivers what is buffered and removes every hook. Safe to call twice. */
  stop: () => void;
};

/**
 * Starts the audit of one browser session and returns a handle whose `stop()` tears everything down.
 *
 * @example
 * ```ts
 * const audit = startBrowserAudit({
 *   userId: () => currentUser.id,
 *   version: '1.0.0',
 *   transport: createHttpTransport({ url: '/api/audit' })
 * })
 * audit.span('load-orders', () => loadOrders())
 * // later: audit.stop()
 * ```
 */
export function startBrowserAudit(options: BrowserAuditOptions): BrowserAudit {
  const browserLocale = options.browserLocale ?? browserPtBR;
  const sessionId = options.sessionId ?? generateSessionId();
  const openedAt = (options.now ?? (() => Date.now()))();

  const sanitizeText = resolveTextSanitizer(options.sanitizeText);

  const recorder = createAuditRecorder({
    ...options,
    sessionId,
    openedAt,
    screen: screenSize,
    source: "browser",
  });

  if (!recorder.sampled) {
    // Left out by `sampleRate`: no listener is installed, nothing is patched.
    return {
      sessionId,
      recorder,
      record: recorder.record,
      span: (_label, fn) => fn(),
      device: { recordFull: () => undefined, setConsent: () => undefined },
      stop: () => recorder.stop(),
    };
  }

  const now = options.now ?? (() => Date.now());
  const collector =
    options.device && options.device.enabled !== false
      ? startLazyDeviceCollector({
          options: options.device,
          timers: {
            now,
            setTimer: options.setTimer ?? ((run, ms) => setTimeout(run, ms)),
            clearTimer:
              options.clearTimer ??
              ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)),
          },
          record: recorder.record,
          buffered: () => recorder.buffered,
          sessionId,
          sessionStartedAt: openedAt,
          version: options.version,
          enabled: options.enabled,
        })
      : undefined;
  const ignoreUrl = (url: string): boolean =>
    options.ignoreUrl?.(url) === true || collector?.hooks.ignoreUrl?.(url) === true;

  const uninstallers: Array<() => void> = [];
  uninstallers.push(installAuditSink(recorder.record));
  uninstallers.push(
    installAuditTaps({
      record: recorder.record,
      // The minute in progress is written when the page really closes (`pagehide`), never when the tab only goes to the background.
      finalize: (finalizeOptions) => {
        if (finalizeOptions?.force) collector?.flushWindow();
        recorder.finalize(finalizeOptions);
      },
      ...(collector
        ? {
            onError: (kind: "js" | "rejection" | "resource") => collector.hooks.onError?.(kind),
          }
        : {}),
      locale: browserLocale,
      sanitizeText,
      resources: options.captures?.resources === true,
      ...options.clicks,
    }),
  );

  const describeOptions: RequestDescribeOptions = {
    sanitizeText,
    ...options.request,
    locale: browserLocale,
  };
  const onRequest = (request: AuditedRequest) => {
    const described = describeRequest(request, describeOptions);
    if (described) recorder.record(described.kind, described.text);
  };
  const captures = options.captures ?? {};
  if (captures.fetch !== false) {
    uninstallers.push(
      installFetchCapture({
        onRequest,
        ...(options.ignoreUrl || collector ? { ignoreUrl } : {}),
        ...(collector ? { onCall: (call: CallTiming) => collector.hooks.onCall?.(call) } : {}),
        correlation: options.correlation ? { ...options.correlation, sessionId } : undefined,
      }),
    );
  }
  if (captures.xhr !== false) {
    uninstallers.push(
      installXhrCapture({
        onRequest,
        ...(options.ignoreUrl || collector ? { ignoreUrl } : {}),
        ...(collector ? { onCall: (call: CallTiming) => collector.hooks.onCall?.(call) } : {}),
      }),
    );
  }
  if (captures.navigation !== false) {
    uninstallers.push(
      installNavigationTap({
        record: recorder.record,
        locale: browserLocale,
        sanitizeText,
        maskOpaquePaths: options.request?.maskOpaquePaths,
      }),
    );
  }

  if (captures.longTaskMs) {
    uninstallers.push(
      installLongTaskObserver({
        record: recorder.record,
        locale: browserLocale,
        thresholdMs: captures.longTaskMs === true ? DEFAULT_LONG_TASK_MS : captures.longTaskMs,
      }),
    );
  }

  // The scale read forces a style recalculation: done at boot it can move
  // what is loading, so it waits for the first paint. The event keeps the
  // time of the opening.
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  const open = () => {
    const info: SessionOpenInfo = {
      screen: screenSize(),
      uiScale: options.readUiScale?.(),
      userAgent: globalThis.navigator?.userAgent,
      ...(options.subject ? { subject: options.subject } : {}),
    };
    recorder.record("open", describeSessionOpen(info, browserLocale), openedAt);
  };
  // A hidden tab never paints (rAF is paused): go straight to the timer.
  const frame =
    typeof requestAnimationFrame === "function" && globalThis.document?.visibilityState !== "hidden"
      ? requestAnimationFrame(() => {
          openTimer = setTimeout(open, 0);
        })
      : undefined;
  if (frame === undefined) openTimer = setTimeout(open, 0);

  let stopped = false;
  return {
    sessionId,
    recorder,
    record: recorder.record,
    span: createSpan({
      record: recorder.record,
      locale: browserLocale,
      now,
      onSettled: collector
        ? (label, startedAt) => collector.hooks.onSpan?.(label, startedAt)
        : undefined,
    }),
    device: collector?.handle ?? {
      recordFull: () => undefined,
      setConsent: () => undefined,
    },
    stop() {
      if (stopped) return;
      stopped = true;
      collector?.flushWindow();
      if (frame !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frame);
      }
      clearTimeout(openTimer);
      recorder.finalize({ force: true });
      for (const uninstall of uninstallers.reverse()) uninstall();
      collector?.stop();
      recorder.stop();
    },
  };
}
