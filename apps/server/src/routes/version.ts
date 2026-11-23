/**
 * `/version` —— 发布确认探针（ADR-0318 §4.2，scripts/release/deploy.mjs 轮询、release-drift.yml 对账）。
 *
 * 回 `{ ok, versionId, release }`：`versionId` = 接这次请求的 Cloudflare Worker 版本（`version_metadata` 绑定），
 * `release` = 发布序号（发布管线 `versions upload --var SIGLA_RELEASE:<run id>` 注入）。全部环境一致；
 * 不回 git sha，生产也不泄露源码版本（ADR-0318 Considered Options）。未绑 / 未注入时为 null。
 * 形状是三个 Worker 共用的描述符 `versionProbeEndpoint`（contract-kit，SIG-228）。
 */
import { Hono } from "hono";

import { versionProbeEndpoint } from "@sigla/contract-kit";
import { mountEndpoint } from "@sigla/contract-kit/hono";

import type { ServerEnv } from "../bindings";

export const versionRoutes = new Hono<ServerEnv>();

mountEndpoint(versionRoutes, versionProbeEndpoint, (_input, c) => {
  c.header("Cache-Control", "no-store");
  return {
    ok: true as const,
    versionId: c.env.CF_VERSION_METADATA?.id ?? null,
    release: c.env.SIGLA_RELEASE ?? null,
  };
});
