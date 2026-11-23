import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { parseSiglaEnv } from "@sigla/cors-policy";

import type { BotEnv } from "../../app";
import { methodGate } from "../../http";
import { ARCHIVE_PROBE_OWNER_PREFIX, ArchiveProbeCommandSchema } from "../../owner/archiveProbe";

const LABEL = /^[a-z0-9-]{1,40}$/;

/**
 * `POST /internal/archive-probe/:label`：冷归档的 staging 实测入口（SIGLA-2009 硬性 AC），body 是 `ArchiveProbeCommand`。
 * 🔒 只有 `SIGLA_ENV = staging` 且录了 Worker secret `ARCHIVE_PROBE_TOKEN`、请求带 `Authorization: Bearer <token>` 才存在，
 * 其余一律 404（不暴露入口存在与否）。操作的 DO 名恒为 `archive-probe-<label>`，不是任何真实所有者。
 */
export const archiveProbeRoute = new Hono<BotEnv>().all(
  "/internal/archive-probe/:label",
  methodGate("POST"),
  async (c) => {
    const token = c.env.ARCHIVE_PROBE_TOKEN;
    if (
      parseSiglaEnv(c.env.SIGLA_ENV) !== "staging" ||
      token === undefined ||
      token === "" ||
      !sameSecret(c.req.header("Authorization") ?? "", `Bearer ${token}`)
    ) {
      throw new HTTPException(404, { message: "NOT_FOUND" });
    }
    const label = c.req.param("label");
    if (!LABEL.test(label)) throw new HTTPException(400, { message: "INVALID_LABEL" });
    const command = ArchiveProbeCommandSchema.safeParse(await c.req.json().catch(() => null));
    if (!command.success) throw new HTTPException(400, { message: "INVALID_COMMAND" });
    const stub = c.env.BOT_OWNER.getByName(`${ARCHIVE_PROBE_OWNER_PREFIX}${label}`);
    c.header("Cache-Control", "no-store");
    return c.body(await stub.owner().archiveProbe(command.data), 200, {
      "Content-Type": "application/json",
    });
  },
);

/** 定长比较（逐字节异或），不因首个不同字节提前返回。 */
function sameSecret(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
