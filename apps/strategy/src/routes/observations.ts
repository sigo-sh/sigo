import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  getObservationEndpoint,
  listObservationsEndpoint,
  updateStrategyObservationsEndpoint,
} from "@sigla/strategy/contract";
import {
  UpdateObservationsBodySchema,
  type UpdateStrategyObservationsResult,
} from "@sigla/strategy/server";

import type { StrategyEnv } from "../app";
import { domainInput, HttpError, invalidVersionContent, requireId } from "../http";
import { authed, ownerStub } from "./session";

// 观察点库（SIG-202，spec §14.8 / §14.9）：App 只读库——列表每条带「被哪些策略的哪一版引用」，详情带代码（⋯ → View code）——
// 以及把策略更新到新版观察点（存成新的策略版本，在跑的部署不动）。新建 / 修改只经 AI（Bot 走 `StrategyRpc`），这里没有写库的入口。

const RevisionQuerySchema = z.strictObject({ revision: z.number().int().min(1).optional() });

type FailedUpdate = Exclude<UpdateStrategyObservationsResult, { ok: true }>;

/** 更新失败：找不到 404、已是最新 409、新修订让定义 / 脚本校验不过或读了归档里没有的币 422（同保存版本）。 */
function updateFailure(result: FailedUpdate): never {
  switch (result.error) {
    case "script_not_found":
      throw new HTTPException(404, { message: "SCRIPT_NOT_FOUND" });
    case "up_to_date":
      throw new HTTPException(409, { message: "UP_TO_DATE" });
    case "unknown_market":
      throw new HttpError(422, "UNKNOWN_MARKET", {
        detail: `Observation coin ${result.coin} is not in the market archive`,
      });
    case "invalid_definition":
    case "invalid_script":
      return invalidVersionContent(result);
  }
}

export const observationRoutes = new Hono<StrategyEnv>();

mountEndpoint(
  observationRoutes,
  listObservationsEndpoint,
  async (_input, c) => ({ observations: await ownerStub(c).listCustomObservations() }),
  authed,
);

mountEndpoint(
  observationRoutes,
  getObservationEndpoint,
  async ({ observationId, ...query }, c) => {
    const id = requireId(observationId, "OBSERVATION_NOT_FOUND");
    const { revision } = domainInput(RevisionQuerySchema, query, "query");
    const result = await ownerStub(c).getCustomObservation({
      observationId: id,
      ...(revision === undefined ? {} : { revision }),
    });
    if (!result.ok) throw new HTTPException(404, { message: "OBSERVATION_NOT_FOUND" });
    return { observation: result.observation };
  },
  authed,
);

// 「Update」：缺省把策略最新版本里全部落后的观察点更新到库里最新；给 `observationIds` 只更新这几条。
mountEndpoint(
  observationRoutes,
  updateStrategyObservationsEndpoint,
  async ({ scriptId, ...body }, c) => {
    const id = requireId(scriptId, "SCRIPT_NOT_FOUND");
    const result = await ownerStub(c).updateStrategyObservationsFromApp(
      id,
      domainInput(UpdateObservationsBodySchema, body),
    );
    if (!result.ok) return updateFailure(result);
    return { version: result.version, updates: result.updates };
  },
  authed,
);
