/**
 * Test helper for Solid code that CONSUMES the audit: a provider that works
 * with `useAudit()` over an in-memory transport and a fake clock, plus the
 * readers of `@tropicalhub/kit-audit/browser/testing`.
 *
 * Import from `@tropicalhub/kit-audit/solid/testing`; never from app code.
 */
import { createComponent, type JSX } from "solid-js";
import type { BrowserAudit } from "../browser/index.ts";
import {
  createTestAuditReader,
  type TestAuditOptions,
  type TestAuditReader,
} from "../browser/testing.ts";
import { createCollectingTransport, createFakeClock } from "../core/testing.ts";
import { AuditProvider } from "./audit-provider.ts";

export type { TestAuditOptions, TestAuditReader, TestAuditRecord } from "../browser/testing.ts";

/** Options of the Solid `createTestAudit`: the browser ones plus the open object. */
export type SolidTestAuditOptions = Omit<TestAuditOptions, "subject" | "sessionId" | "userName"> & {
  /** Id of the open object the provider audits. Default: `test-object`. */
  objectId?: string;
};

/** A test audit for Solid: render `AuditProvider` around the component under test. */
export type SolidTestAudit = TestAuditReader & {
  /** Drop-in for the real `AuditProvider`; `useAudit()` below it gets the test session. */
  AuditProvider: (props: { children: JSX.Element }) => JSX.Element;
  /** The running browser audit, `undefined` until the provider's session opens. */
  audit: () => BrowserAudit | undefined;
};

/**
 * Creates the in-memory audit and a provider to wrap the component under test.
 * Needs a DOM-like environment (`window`), like the real `createAudit`.
 *
 * @example
 * const test = createTestAudit()
 * render(() => <test.AuditProvider><Screen /></test.AuditProvider>)
 * // ...the user clicks Save...
 * await test.flush()
 * expect(test.findByKind('click')).toHaveLength(1)
 */
export function createTestAudit(options: SolidTestAuditOptions = {}): SolidTestAudit {
  const transport = createCollectingTransport();
  const clock = createFakeClock();
  const {
    objectId = "test-object",
    userId = "test-user",
    version = "0.0.0-test",
    ...rest
  } = options;
  let current: BrowserAudit | undefined;
  const reader = createTestAuditReader({
    transport,
    clock,
    flush: async () => {
      await current?.recorder.flush();
    },
  });
  const provider = (props: { children: JSX.Element }): JSX.Element =>
    createComponent(AuditProvider, {
      captures: { fetch: false, xhr: false, navigation: false },
      ...rest,
      ...clock,
      objectId: () => objectId,
      userId: () => userId,
      version,
      transport: () => transport,
      onReady: (audit) => {
        current = audit;
      },
      get children() {
        return props.children;
      },
    });
  return Object.defineProperties(reader, {
    AuditProvider: { value: provider, enumerable: true },
    audit: { value: () => current, enumerable: true },
  }) as SolidTestAudit;
}
