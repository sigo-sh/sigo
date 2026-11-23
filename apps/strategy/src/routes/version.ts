import { Hono } from "hono";

import { versionProbeEndpoint } from "@sigla/contract-kit";
import { mountEndpoint } from "@sigla/contract-kit/hono";

import type { StrategyEnv } from "../app";

/**
 * `GET /version`：发布确认探针（ADR-0318 §4.2），三个 Worker 同一份描述符 `versionProbeEndpoint`（contract-kit）。
 * `versionId` 来自 `version_metadata` 绑定，`release` 由发布管线 `--var SIGLA_RELEASE:<run id>` 注入；不回 git sha。
 */
export const versionRoute = new Hono<StrategyEnv>();

mountEndpoint(versionRoute, versionProbeEndpoint, (_input, c) => {
  c.header("Cache-Control", "no-store");
  return {
    ok: true as const,
    versionId: c.env.CF_VERSION_METADATA?.id ?? null,
    release: c.env.SIGLA_RELEASE ?? null,
  };
});
