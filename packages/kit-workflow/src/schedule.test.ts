import { describe, expect, test } from "bun:test";
import { silentLogger, type JobContext, type JobRecord } from "@tropicalhub/kit-queue";
import {
  AiProviderError,
  createFakeProvider,
  createMemoryLedger,
  defineAssistant,
  provisionAssistants,
} from "@tropicalhub/kit-ai";
import { RunAlreadyExistsError, WorkflowDeclarationError } from "./errors.ts";
import type { WorkflowQueue } from "./queue.ts";
import {
  defineScheduledRun,
  scheduledAssistant,
  scheduledWorkflow,
  type ScheduledRunContext,
} from "./schedule.ts";

const job = (id = "42"): JobRecord => ({
  id,
  queue: "default",
  kind: "schedule.nightly",
  payload: {},
  attempts: 1,
  maxAttempts: 1,
});

const contextOf = (
  record = job(),
  signal = new AbortController().signal,
): JobContext<Record<string, never>> => ({
  job: record,
  payload: {},
  attempt: 1,
  maxAttempts: 1,
  db: {} as never,
  signal,
  log: silentLogger,
});

describe("defineScheduledRun", () => {
  test("declares a recurring job with a stable kind, schedule and payload", async () => {
    const calls: ScheduledRunContext[] = [];
    const scheduled = defineScheduledRun({
      name: "nightly.digest",
      cron: "0 9 * * *",
      timeZone: "America/Sao_Paulo",
      timeoutMs: 10_000,
      run: (context) => {
        calls.push(context);
        return "ok";
      },
    });
    expect(scheduled.name).toBe("nightly.digest");
    expect(scheduled.schedule).toContain("0 9 * * *");
    expect(scheduled.schedule).toContain("America/Sao_Paulo");
    expect(scheduled.job.kind).toBe("schedule.nightly.digest");
    expect(scheduled.recurring.name).toBe("nightly.digest");
    const ctx = contextOf();
    expect(await scheduled.job.run(ctx)).toBe("ok");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.job.id).toBe("42");
    expect(calls[0]?.signal).toBe(ctx.signal);
    expect(() =>
      defineScheduledRun({ name: "Bad Name", cron: "0 9 * * *", run: () => null }),
    ).toThrow("name must");
    expect(() => defineScheduledRun({ name: "none", run: () => null })).toThrow("cron or everyMs");
    expect(() =>
      defineScheduledRun({
        name: "bad-zone",
        cron: "0 9 * * *",
        timeZone: "Mars/Olympus",
        run: () => null,
      }),
    ).toThrow("unknown time zone");
  });
});

describe("scheduledWorkflow", () => {
  const queue = (start: WorkflowQueue["start"]): WorkflowQueue =>
    ({ start }) as unknown as WorkflowQueue;

  test("starts the run with a stable id per job and treats an existing run as a duplicate", async () => {
    const starts: { runId: string; input: unknown; version?: string }[] = [];
    const scheduled = scheduledWorkflow(
      queue(async (request) => {
        starts.push({
          runId: request.runId,
          input: request.input,
          ...(request.version === undefined ? {} : { version: request.version }),
        });
        return {} as never;
      }),
      {
        name: "nightly.report",
        everyMs: 3_600_000,
        version: "v2",
        input: ({ job: record }) => ({ source: `job-${record.id}` }),
      },
    );
    const ctx = contextOf(job("7"));
    expect(await scheduled.job.run(ctx)).toEqual({ runId: "nightly.report:7" });
    expect(starts).toEqual([
      { runId: "nightly.report:7", input: { source: "job-7" }, version: "v2" },
    ]);

    const duplicate = scheduledWorkflow(
      queue(async (request) => {
        throw new RunAlreadyExistsError(request.runId);
      }),
      { name: "nightly.report", everyMs: 3_600_000, input: () => ({}) },
    );
    expect(await duplicate.job.run(ctx)).toEqual({ runId: "nightly.report:7", duplicate: true });

    const otherError = scheduledWorkflow(
      queue(async () => {
        throw new WorkflowDeclarationError("bad");
      }),
      { name: "nightly.report", everyMs: 3_600_000, input: () => ({}) },
    );
    await expect(otherError.job.run(ctx)).rejects.toBeInstanceOf(WorkflowDeclarationError);
  });
});

interface Reply {
  reply: string;
}

const digest = defineAssistant<Reply>({
  key: "digest",
  schemaName: "digest_reply",
  instructions: "Write a short daily digest.",
  scopeRules: ["Never write code."],
  audience: "public",
  tools: [],
  output: {
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["reply"],
      properties: { reply: { type: "string", maxLength: 300 } },
    },
    validate: (raw) => {
      try {
        const value = JSON.parse(raw) as Reply;
        return value.reply.trim() === "" ? { ok: false, reason: "empty" } : { ok: true, value };
      } catch {
        return { ok: false, reason: "not_json" };
      }
    },
  },
  limits: { maxSteps: 1, maxOutputTokens: 100, temperature: 0.2, historyLimit: 2 },
  defaults: {
    enabled: true,
    monthlyCeilingUsdMicros: 5_000_000,
    scopeCeilingUsdMicros: 1_000_000,
    subjectHourlyLimit: 50,
    subjectDailyLimit: 100,
  },
});

describe("scheduledAssistant", () => {
  test("answers on each tick, renders the result and hands it to onResult", async () => {
    const provider = createFakeProvider();
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [digest]);
    provider.script({ reply: "Today: 41 issues." });
    const results: { runId: string; text: string; model: string }[] = [];
    const scheduled = scheduledAssistant({
      name: "daily.digest",
      everyMs: 86_400_000,
      assistant: digest,
      provider,
      ledger,
      question: ({ job: record }) => `digest for job ${record.id}`,
      text: (value) => value.reply,
      onResult: (result) =>
        void results.push({
          runId: result.runId,
          text: result.text,
          model: result.usage.model,
        }),
    });
    const ctx = contextOf(job("99"));
    expect(await scheduled.job.run(ctx)).toEqual({
      runId: "schedule:daily.digest:99",
      text: "Today: 41 issues.",
    });
    expect(results).toEqual([
      {
        runId: "schedule:daily.digest:99",
        text: "Today: 41 issues.",
        model: provider.defaultModel,
      },
    ]);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]?.messages.at(-1)?.content).toContain("digest for job 99");
  });

  test("a failure calls onFailure with the code, fails the job and refuses attempts above one", async () => {
    const provider = createFakeProvider();
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [digest]);
    provider.script(new AiProviderError("unavailable"));
    const failures: { code: string; runId: string }[] = [];
    const scheduled = scheduledAssistant({
      name: "failing.digest",
      everyMs: 60_000,
      assistant: digest,
      provider,
      ledger,
      question: "digest",
      onFailure: (failure) => void failures.push({ code: failure.code, runId: failure.runId }),
    });
    await expect(scheduled.job.run(contextOf(job("5")))).rejects.toThrow(
      'scheduled assistant "failing.digest" failed: provider',
    );
    expect(failures).toEqual([{ code: "provider", runId: "schedule:failing.digest:5" }]);
    expect(() =>
      scheduledAssistant({
        name: "retryable.digest",
        everyMs: 60_000,
        attempts: 2,
        assistant: digest,
        provider,
        ledger,
        question: "digest",
      }),
    ).toThrow("attempts must stay 1");
  });
});
