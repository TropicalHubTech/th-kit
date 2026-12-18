// What a portal is made of around its records: pipelines and their stages, property definitions, owners and the account.
import type {
  AccountDetails,
  HelpDesk,
  Owner,
  OwnerQuery,
  Pipeline,
  PipelineStage,
  Property,
} from "./help-desk-types.ts";
import {
  everyResult,
  isObject,
  toEntity,
  unreadable,
  type Call,
  type Transport,
} from "./transport.ts";

/** The documented page of owners. */
const OWNER_PAGE = 100;

function toStage(value: unknown, call: Call, status: number): PipelineStage {
  const stage = toEntity<PipelineStage>(value, call, status);
  return { ...stage, metadata: isObject(stage.metadata) ? stage.metadata : {} };
}

function toPipeline(value: unknown, call: Call, status: number): Pipeline {
  const pipeline = toEntity<Pipeline>(value, call, status);
  const stages = Array.isArray(pipeline.stages) ? pipeline.stages : [];
  return { ...pipeline, stages: stages.map((stage) => toStage(stage, call, status)) };
}

/** Properties are named by `name`, not by an id. */
function toProperty(value: unknown, call: Call, status: number): Property {
  if (!isObject(value) || typeof value.name !== "string") throw unreadable(call, status);
  return {
    ...(value as unknown as Property),
    options: Array.isArray(value.options) ? (value.options as Property["options"]) : [],
  };
}

export function createSetup(
  transport: Transport,
): Pick<HelpDesk, "pipelines" | "properties" | "owners" | "account"> {
  const { object, page } = transport;

  async function results<T>(
    name: "pipelines.list" | "properties.list",
    objectType: string,
    toResult: (value: unknown, call: Call, status: number) => T,
  ): Promise<T[]> {
    const { call, status, body } = await object(name, { params: { objectType } });
    if (!Array.isArray(body.results)) throw unreadable(call, status);
    return body.results.map((value) => toResult(value, call, status));
  }

  const listOwners = (query: OwnerQuery, name: "owners.list" | "owners.listAll") =>
    page<Owner>(name, { query: { ...query } }, toEntity<Owner>);

  return {
    pipelines: {
      list: (objectType) => results("pipelines.list", objectType, toPipeline),
      async get(objectType, pipelineId) {
        const { call, status, body } = await object("pipelines.get", {
          params: { objectType, pipelineId },
        });
        return toPipeline(body, call, status);
      },
      async create(objectType, input) {
        const { call, status, body } = await object("pipelines.create", {
          params: { objectType },
          body: input,
        });
        return toPipeline(body, call, status);
      },
      async update(objectType, pipelineId, changes) {
        const { call, status, body } = await object("pipelines.update", {
          params: { objectType, pipelineId },
          body: changes,
        });
        return toPipeline(body, call, status);
      },
      stages: {
        async create(objectType, pipelineId, input) {
          const { call, status, body } = await object("pipelines.stages.create", {
            params: { objectType, pipelineId },
            body: input,
          });
          return toStage(body, call, status);
        },
        async update(objectType, pipelineId, stageId, changes) {
          const { call, status, body } = await object("pipelines.stages.update", {
            params: { objectType, pipelineId, stageId },
            body: changes,
          });
          return toStage(body, call, status);
        },
      },
    },

    properties: {
      list: (objectType) => results("properties.list", objectType, toProperty),
      async get(objectType, name) {
        const { call, status, body } = await object("properties.get", {
          params: { objectType, name },
        });
        return toProperty(body, call, status);
      },
      async create(objectType, input) {
        const { call, status, body } = await object("properties.create", {
          params: { objectType },
          body: input,
        });
        return toProperty(body, call, status);
      },
    },

    owners: {
      list: (query = {}) => listOwners(query, "owners.list"),
      listAll: (query = {}) =>
        everyResult("owners.listAll", query.after, (after) =>
          listOwners(
            { limit: OWNER_PAGE, ...query, ...(after ? { after } : {}) },
            "owners.listAll",
          ),
        ),
    },

    account: {
      async get() {
        const { call, status, body } = await object("account.get");
        const { portalId } = body;
        if (typeof portalId !== "number" && typeof portalId !== "string")
          throw unreadable(call, status);
        return { ...(body as unknown as AccountDetails), portalId: String(portalId) };
      },
    },
  };
}
