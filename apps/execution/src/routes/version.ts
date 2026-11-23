import { Hono } from "hono";

import type { ExecutionEnv } from "../app";
import { methodGate } from "../http";

/**
 * `GET /version`：发布确认探针（ADR-0318 §4.2），与 apps/server 同契约 `{ ok, versionId, release }`。`versionId` 来自
 * `version_metadata` 绑定，`release` 由发布管线 `--var SIGLA_RELEASE:<run id>` 注入；不回 git sha。未绑 / 未注入为 null。
 */
export const versionRoute = new Hono<ExecutionEnv>().all("/version", methodGate("GET"), (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({
    ok: true,
    versionId: c.env.CF_VERSION_METADATA?.id ?? null,
    release: c.env.SIGLA_RELEASE ?? null,
  });
});
