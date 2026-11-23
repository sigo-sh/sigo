import { z } from "zod";

import { defineEndpoint } from "./endpoint";

/**
 * `GET /version`：三个 Worker（server / bot / strategy）共用的发布确认探针（ADR-0318 §4.2）。不在 `/v1` 下、不对两壳，
 * 调用方是发布管线（`scripts/release/deploy.mjs` 轮询、`release-drift.yml` 对账）。`versionId` 来自 `version_metadata`
 * 绑定，`release` 由发布管线 `--var SIGLA_RELEASE:<run id>` 注入；不回 git sha。未绑 / 未注入为 null。
 * 三个 Worker 同一份形状，所以描述符住在 kit 而不是某个 context（SIG-228）。
 * 查询参数只收探针自带的防缓存参数：确认轮询带 `release` + `t`（confirm.mjs），漂移对账带 `drift`（drift.mjs）；
 * 入参仍是严格对象，别的参数照旧 400。
 */
export const versionProbeEndpoint = defineEndpoint({
  method: "GET",
  path: "/version",
  request: z.strictObject({
    release: z.exactOptional(z.string().max(64)),
    t: z.exactOptional(z.string().max(32)),
    drift: z.exactOptional(z.string().max(32)),
  }),
  response: z.object({
    ok: z.literal(true),
    versionId: z.string().nullable(),
    release: z.string().nullable(),
  }),
  errors: [],
  examples: [
    {
      name: "deployed by the release pipeline",
      request: {},
      response: { ok: true, versionId: "6f0c2a1e-8d3b-4c5e-9f7a-1b2c3d4e5f60", release: "1234" },
    },
    {
      name: "release pipeline confirm probe with cache-busting query",
      request: { release: "1234", t: "1763600000000" },
      response: { ok: true, versionId: "6f0c2a1e-8d3b-4c5e-9f7a-1b2c3d4e5f60", release: "1234" },
    },
    {
      name: "local (no metadata, no release)",
      request: {},
      response: { ok: true, versionId: null, release: null },
    },
  ],
});
