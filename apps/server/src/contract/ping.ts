import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

/**
 * 部署平价探针（ADR-0070 D4）的线上形状。无 context 归属的路由，契约放 `apps/server` 自己（ADR-0319 §1）。
 * ⚠️ body 逐字冻结（含 `service: "sigla-web"`），见 `routes/ping.ts`。
 */
export const pingEndpoint = defineEndpoint({
  method: "GET",
  path: "/api/ping/v1",
  request: z.strictObject({}),
  response: z.object({ ok: z.literal(true), service: z.string(), endpoint: z.literal("ping") }),
  errors: [],
  examples: [
    {
      name: "frozen parity body",
      request: {},
      response: { ok: true, service: "sigla-web", endpoint: "ping" },
    },
  ],
});
