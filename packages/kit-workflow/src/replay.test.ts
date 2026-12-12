// Logs recorded with the release published before the drive epoch, and the state that release computed from each. A log in
// production must keep replaying to it, whatever the reducer learns about events written later.
import { describe, expect, test } from "bun:test";
import {
  actionStage,
  agentStage,
  checkStage,
  choiceDecisionSpec,
  defineWorkflow,
  gateStage,
  reduceEvents,
  type SignalRule,
  type WorkflowEvent,
} from "./index.ts";

const passthrough = { schema: (value: unknown) => value };
const workflow = defineWorkflow({
  key: "released",
  stages: [
    agentStage({
      name: "draft",
      system: "s",
      input: { ...passthrough, build: () => ({}) },
      output: passthrough,
      outcomes: { needsDecision: choiceDecisionSpec() },
    }),
    gateStage({ name: "review", decisions: { approve: { to: "continue" } } }),
    actionStage({
      name: "send",
      requires: "review",
      perform: async () => ({ action: "sent", result: {} }),
    }),
  ],
  signals: {
    client_replied: { payload: (value) => value, rules: [{ effects: [{ reopen: "draft" }] }] },
    send_refused: {
      payload: (value) => value,
      rules: [
        {
          when: { stages: ["send"], statuses: ["needs_intervention"] },
          effects: [{ invalidate: "review" }],
        },
      ],
    },
  },
});

/** One event per line, without the envelope; the state as the release serialized it. */
const releaseLogs = [
  {
    name: "a process that died inside perform, then a signal back",
    log: String.raw`
{"type":"run_started","workflow":"released","input":{},"version":"v1"}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}
{"type":"gate_opened","gate":"review"}
{"type":"gate_decided","gate":"review","decision":{"decision":"approve","decidedBy":"ana"}}
{"type":"stage_started","stage":"send","attempt":1,"version":"v1"}
{"type":"signal_received","name":"client_replied","key":"m1","payload":{}}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}
{"type":"gate_opened","gate":"review"}`,
    state: String.raw`{"runId":"r","workflow":"released","input":{},"version":"v1","owner":null,"currentStage":"review","status":"waiting_gate","outputs":{"draft":{"text":"d"}},"attempts":{"draft":0},"approvals":{},"approved":{},"actionResults":{},"feedback":{},"lastViolations":[],"rounds":{},"budgetBonusUsdMicros":0,"cost":{"totalUsdMicros":0,"calls":2,"inputTokens":2,"outputTokens":22,"byStage":{"draft":0}},"intervention":null,"requests":{},"pendingDecision":null,"answers":{},"history":{},"pause":null,"context":[],"stageStartSeq":9,"signalKeys":{"client_replied:m1":8},"lastSeq":12}`,
  },
  {
    name: "a signal another process wrote while perform was running",
    log: String.raw`
{"type":"run_started","workflow":"released","input":{},"version":"v1"}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}
{"type":"gate_opened","gate":"review"}
{"type":"gate_decided","gate":"review","decision":{"decision":"approve","decidedBy":"ana"}}
{"type":"stage_started","stage":"send","attempt":1,"version":"v1"}
{"type":"signal_received","name":"client_replied","key":"m1","payload":{}}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}
{"type":"gate_opened","gate":"review"}`,
    state: String.raw`{"runId":"r","workflow":"released","input":{},"version":"v1","owner":null,"currentStage":"review","status":"waiting_gate","outputs":{"draft":{"text":"d"}},"attempts":{"draft":0},"approvals":{},"approved":{},"actionResults":{},"feedback":{},"lastViolations":[],"rounds":{},"budgetBonusUsdMicros":0,"cost":{"totalUsdMicros":0,"calls":2,"inputTokens":2,"outputTokens":22,"byStage":{"draft":0}},"intervention":null,"requests":{},"pendingDecision":null,"answers":{},"history":{},"pause":null,"context":[],"stageStartSeq":9,"signalKeys":{"client_replied:m1":8},"lastSeq":12}`,
  },
  {
    name: "a dead attempt, a retry that failed and then a signal back",
    log: String.raw`
{"type":"run_started","workflow":"released","input":{},"version":"v1"}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}
{"type":"gate_opened","gate":"review"}
{"type":"gate_decided","gate":"review","decision":{"decision":"approve","decidedBy":"ana"}}
{"type":"stage_started","stage":"send","attempt":1,"version":"v1"}
{"type":"stage_started","stage":"send","attempt":2,"version":"v1"}
{"type":"stage_failed","stage":"send","attempt":2,"kind":"action_error","reason":"down","violations":[]}
{"type":"signal_received","name":"client_replied","key":"m1","payload":{}}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}`,
    state: String.raw`{"runId":"r","workflow":"released","input":{},"version":"v1","owner":null,"currentStage":"review","status":"running","outputs":{"draft":{"text":"d"}},"attempts":{"draft":0},"approvals":{},"approved":{},"actionResults":{},"feedback":{},"lastViolations":[],"rounds":{},"budgetBonusUsdMicros":0,"cost":{"totalUsdMicros":0,"calls":2,"inputTokens":2,"outputTokens":22,"byStage":{"draft":0}},"intervention":null,"requests":{},"pendingDecision":null,"answers":{},"history":{},"pause":null,"context":[],"stageStartSeq":11,"signalKeys":{"client_replied:m1":10},"lastSeq":13}`,
  },
  {
    name: "a dead attempt, a refused precheck, the way back to the gate and a resume",
    log: String.raw`
{"type":"run_started","workflow":"released","input":{},"version":"v1"}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}
{"type":"gate_opened","gate":"review"}
{"type":"gate_decided","gate":"review","decision":{"decision":"approve","decidedBy":"ana"}}
{"type":"stage_started","stage":"send","attempt":1,"version":"v1"}
{"type":"stage_started","stage":"send","attempt":2,"version":"v1"}
{"type":"stage_failed","stage":"send","attempt":2,"kind":"check_failed","reason":"The action cannot run: forbidden term","violations":[{"rule":"pack","detail":"forbidden term"}]}
{"type":"intervention_requested","stage":"send","reason":"Stage \"send\" failed: The action cannot run: forbidden term","cause":"precheck_failed"}
{"type":"signal_received","name":"send_refused","key":"k1","payload":{}}
{"type":"resumed","by":"system"}
{"type":"gate_opened","gate":"review"}`,
    state: String.raw`{"runId":"r","workflow":"released","input":{},"version":"v1","owner":null,"currentStage":"review","status":"waiting_gate","outputs":{"draft":{"text":"d"}},"attempts":{"draft":0,"review":0},"approvals":{},"approved":{},"actionResults":{},"feedback":{},"lastViolations":[],"rounds":{},"budgetBonusUsdMicros":0,"cost":{"totalUsdMicros":0,"calls":1,"inputTokens":1,"outputTokens":11,"byStage":{"draft":0}},"intervention":null,"requests":{},"pendingDecision":null,"answers":{},"history":{},"pause":null,"context":[],"stageStartSeq":8,"signalKeys":{"send_refused:k1":11},"lastSeq":13}`,
  },
  {
    name: "a result on record with the stage never completed, then a signal back",
    log: String.raw`
{"type":"run_started","workflow":"released","input":{},"version":"v1"}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}
{"type":"gate_opened","gate":"review"}
{"type":"gate_decided","gate":"review","decision":{"decision":"approve","decidedBy":"ana"}}
{"type":"stage_started","stage":"send","attempt":1,"version":"v1"}
{"type":"action_executed","stage":"send","action":"sent","result":{"id":1}}
{"type":"signal_received","name":"client_replied","key":"m1","payload":{}}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}
{"type":"gate_opened","gate":"review"}`,
    state: String.raw`{"runId":"r","workflow":"released","input":{},"version":"v1","owner":null,"currentStage":"review","status":"waiting_gate","outputs":{"draft":{"text":"d"}},"attempts":{"draft":0},"approvals":{},"approved":{},"actionResults":{},"feedback":{},"lastViolations":[],"rounds":{},"budgetBonusUsdMicros":0,"cost":{"totalUsdMicros":0,"calls":2,"inputTokens":2,"outputTokens":22,"byStage":{"draft":0}},"intervention":null,"requests":{},"pendingDecision":null,"answers":{},"history":{},"pause":null,"context":[],"stageStartSeq":10,"signalKeys":{"client_replied:m1":9},"lastSeq":13}`,
  },
  {
    name: "an action performed again after a null result, its stage never completed",
    log: String.raw`
{"type":"run_started","workflow":"released","input":{},"version":"v1"}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}
{"type":"gate_opened","gate":"review"}
{"type":"gate_decided","gate":"review","decision":{"decision":"approve","decidedBy":"ana"}}
{"type":"stage_started","stage":"send","attempt":1,"version":"v1"}
{"type":"action_executed","stage":"send","action":"sent","result":null}
{"type":"stage_started","stage":"send","attempt":2,"version":"v1"}
{"type":"action_executed","stage":"send","action":"sent","result":{"id":2}}`,
    state: String.raw`{"runId":"r","workflow":"released","input":{},"version":"v1","owner":null,"currentStage":"send","status":"running","outputs":{"draft":{"text":"d"}},"attempts":{"draft":0,"send":2},"approvals":{"review":{"decision":{"decision":"approve","decidedBy":"ana"},"seq":6}},"approved":{},"actionResults":{"send":{"id":2}},"feedback":{},"lastViolations":[],"rounds":{},"budgetBonusUsdMicros":0,"cost":{"totalUsdMicros":0,"calls":1,"inputTokens":1,"outputTokens":11,"byStage":{"draft":0}},"intervention":null,"requests":{},"pendingDecision":null,"answers":{},"history":{},"pause":null,"context":[],"stageStartSeq":9,"signalKeys":{},"lastSeq":10}`,
  },
  {
    name: "an action that returned null",
    log: String.raw`
{"type":"run_started","workflow":"released","input":{},"version":"v1"}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}
{"type":"gate_opened","gate":"review"}
{"type":"gate_decided","gate":"review","decision":{"decision":"approve","decidedBy":"ana"}}
{"type":"stage_started","stage":"send","attempt":1,"version":"v1"}
{"type":"action_executed","stage":"send","action":"sent","result":null}
{"type":"stage_completed","stage":"send","output":null}`,
    state: String.raw`{"runId":"r","workflow":"released","input":{},"version":"v1","owner":null,"currentStage":"done","status":"done","outputs":{"draft":{"text":"d"},"send":null},"attempts":{"draft":0,"send":0},"approvals":{"review":{"decision":{"decision":"approve","decidedBy":"ana"},"seq":6}},"approved":{},"actionResults":{},"feedback":{},"lastViolations":[],"rounds":{},"budgetBonusUsdMicros":0,"cost":{"totalUsdMicros":0,"calls":1,"inputTokens":1,"outputTokens":11,"byStage":{"draft":0}},"intervention":null,"requests":{},"pendingDecision":null,"answers":{},"history":{},"pause":null,"context":[],"stageStartSeq":7,"signalKeys":{},"lastSeq":9}`,
  },
  {
    name: "a version change while a question was open",
    log: String.raw`
{"type":"run_started","workflow":"released","input":{},"version":"v1"}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":54,"costUsdMicros":0}
{"type":"decision_requested","stage":"draft","attempt":1,"request":{"kind":"choice","question":"Which path?","options":[{"id":"a","label":"Fast","consequences":"Cheaper.","recommended":true},{"id":"b","label":"Slow","consequences":"Safer."}]}}
{"type":"version_changed","from":"v1","to":"v2","by":"ana"}
{"type":"decision_answered","stage":"draft","decision":{"decision":"choose","decidedBy":"ana","selection":["a"]}}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v2"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":11,"costUsdMicros":0}
{"type":"stage_completed","stage":"draft","output":{"text":"d"}}
{"type":"gate_opened","gate":"review"}`,
    state: String.raw`{"runId":"r","workflow":"released","input":{},"version":"v2","owner":null,"currentStage":"review","status":"waiting_gate","outputs":{"draft":{"text":"d"}},"attempts":{"draft":0},"approvals":{},"approved":{},"actionResults":{},"feedback":{},"lastViolations":[],"rounds":{},"budgetBonusUsdMicros":0,"cost":{"totalUsdMicros":0,"calls":2,"inputTokens":2,"outputTokens":65,"byStage":{"draft":0}},"intervention":null,"requests":{},"pendingDecision":null,"answers":{},"history":{},"pause":null,"context":[],"stageStartSeq":7,"signalKeys":{},"lastSeq":10}`,
  },
  {
    name: "a version change that left the question open",
    log: String.raw`
{"type":"run_started","workflow":"released","input":{},"version":"v1"}
{"type":"stage_started","stage":"draft","attempt":1,"version":"v1"}
{"type":"model_called","stage":"draft","attempt":1,"model":"fake/default","inputTokens":1,"outputTokens":54,"costUsdMicros":0}
{"type":"decision_requested","stage":"draft","attempt":1,"request":{"kind":"choice","question":"Which path?","options":[{"id":"a","label":"Fast","consequences":"Cheaper.","recommended":true},{"id":"b","label":"Slow","consequences":"Safer."}]}}
{"type":"version_changed","from":"v1","to":"v2","by":"ana"}`,
    state: String.raw`{"runId":"r","workflow":"released","input":{},"version":"v2","owner":null,"currentStage":"draft","status":"waiting_decision","outputs":{},"attempts":{"draft":1},"approvals":{},"approved":{},"actionResults":{},"feedback":{},"lastViolations":[],"rounds":{},"budgetBonusUsdMicros":0,"cost":{"totalUsdMicros":0,"calls":1,"inputTokens":1,"outputTokens":54,"byStage":{"draft":0}},"intervention":null,"requests":{},"pendingDecision":{"stage":"draft","request":{"kind":"choice","question":"Which path?","options":[{"id":"a","label":"Fast","consequences":"Cheaper.","recommended":true},{"id":"b","label":"Slow","consequences":"Safer."}]},"seq":4},"answers":{},"history":{},"pause":null,"context":[],"stageStartSeq":2,"signalKeys":{},"lastSeq":5}`,
  },
];

describe("a log written by an earlier release replays to the same state", () => {
  for (const { name, log, state } of releaseLogs)
    test(name, () => {
      const events = log
        .trim()
        .split("\n")
        .map((line, index): WorkflowEvent => ({
          ...JSON.parse(line),
          runId: "r",
          seq: index + 1,
          at: "2026-01-01T00:00:00.000Z",
        }));
      const released = JSON.parse(state) as Record<string, unknown>;
      const replayed = reduceEvents(workflow, events) as unknown as Record<string, unknown>;
      // Every field the release had; what was added since is derived and has no counterpart.
      expect(Object.fromEntries(Object.keys(released).map((key) => [key, replayed[key]]))).toEqual(
        released,
      );
    });
});

// 0.1.0 left a run whose last stage is a gate `running` past it, where signals still sent it back. Recorded with that release:
// one event per line, then the state it computed after it, as `status stage approvals attachments`.
const endedAtTheGate = String.raw`
{"type":"run_started","workflow":"last_gate","input":{}}|running draft - 0
{"type":"stage_started","stage":"draft","attempt":1}|running draft - 0
{"type":"stage_completed","stage":"draft","output":{"passed":true}}|running review - 0
{"type":"gate_opened","gate":"review"}|waiting_gate review - 0
{"type":"gate_decided","gate":"review","decision":{"decision":"approve","decidedBy":"ana"}}|running done review 0
{"type":"owner_changed","from":null,"to":"bo","by":"ana"}|running done review 0`;
const signal = (key: string) =>
  `{"type":"signal_received","name":"changed","key":"${key}","payload":{},"isGuarded":true}`;
const reworked = String.raw`
${signal("k1")}|running draft - 0
{"type":"stage_started","stage":"draft","attempt":1}|running draft - 0
{"type":"stage_completed","stage":"draft","output":{"passed":true}}|running review - 0
{"type":"gate_opened","gate":"review"}|waiting_gate review - 0
{"type":"gate_decided","gate":"review","decision":{"decision":"approve","decidedBy":"ana"}}|running done review 0
${signal("k2")}|running draft - 0`;

const lastGateLogs: Array<{ name: string; rule: SignalRule; after: string }> = [
  { name: "a reopen", rule: { effects: [{ reopen: "draft" }] }, after: reworked },
  {
    name: "a rule for a running run",
    rule: { when: { statuses: ["running"], stages: ["done"] }, effects: [{ reopen: "draft" }] },
    after: reworked,
  },
  {
    name: "an invalidate",
    rule: { effects: [{ invalidate: "review" }] },
    after: String.raw`
${signal("k1")}|running review - 0
{"type":"gate_opened","gate":"review"}|waiting_gate review - 0
{"type":"gate_decided","gate":"review","decision":{"decision":"approve","decidedBy":"ana"}}|running done review 0
${signal("k2")}|running review - 0`,
  },
  {
    name: "an attachment",
    rule: { effects: [{ attach: true }] },
    after: `\n${signal("k1")}|running done review 1`,
  },
];

describe("a 0.1.0 log of a run that ended at its last gate", () => {
  for (const { name, rule, after } of lastGateLogs)
    test(`keeps every prefix through ${name}`, () => {
      const lastGate = defineWorkflow({
        key: "last_gate",
        stages: [
          checkStage({ name: "draft", check: () => [] }),
          gateStage({
            name: "review",
            reviews: "draft",
            decisions: { approve: { to: "continue" } },
          }),
        ],
        signals: { changed: { payload: (value) => value, rules: [rule] } },
      });
      const lines = `${endedAtTheGate}${after}`
        .trim()
        .split("\n")
        .map((line) => line.split("|") as [string, string]);
      const events = lines.map(([event], index): WorkflowEvent => ({
        ...JSON.parse(event),
        runId: "r",
        seq: index + 1,
        at: "2026-01-01T00:00:00.000Z",
      }));
      const replayed = events.map((_, index) => {
        const state = reduceEvents(lastGate, events.slice(0, index + 1))!;
        const approvals = Object.keys(state.approvals).join(",") || "-";
        return `${state.status} ${state.currentStage} ${approvals} ${state.context.length}`;
      });
      // The one difference: past its last gate the run now reads as done.
      expect(replayed).toEqual(
        lines.map(([, released]) => released.replace("running done", "done done")),
      );
    });
});
