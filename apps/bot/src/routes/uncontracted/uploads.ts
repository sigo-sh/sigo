import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";

import type { BotEnv } from "../../app";
import { methodGate } from "../../http";
import { readComputerArtifactLimits } from "../../platform/botConfig";
import { requireOpen, sessionGate } from "../session";

// 云电脑上传（SIGLA-2204，ADR-0257 §8，规格 `docs/bot/computer.md` §3.5）：composer 附文件 → `/workspace/uploads/<文件名>`。
// - 原始字节走 body（浏览器 `File` 直接当 body），文件名走 query；大小上限与产物同值（KV `computer.artifactMaxMb`）；
// - 机器在跑直写工作区，待机 / 没有电脑先暂存 R2，**不为上传唤醒机器**；落盘与重名序号归 `BotComputer`；
// - 鉴权同线程（用户会话 + bot 归属），bot 不在本所有者一律 404。

/** 服务端生成的 UUID（bot_id）：只放行 UUID 形状，防路径注入。 */
const ID_PATTERN = /^[0-9a-f-]{36}$/;

function botIdOf(c: Context<BotEnv>): string {
  const botId = c.req.param("botId") ?? "";
  if (!ID_PATTERN.test(botId)) throw new HTTPException(404, { message: "BOT_NOT_FOUND" });
  return botId;
}

export const uploadRoutes = new Hono<BotEnv>().all(
  "/bots/:botId/uploads",
  methodGate("POST"),
  sessionGate,
  async (c) => {
    requireOpen(c.get("access"));
    const owner = c.get("owner");
    const botId = botIdOf(c);
    const limits = await readComputerArtifactLimits(c.env.BOT_CONFIG);
    // 先看声明的长度：超限一个字节都不读（也避免把 100 MB body 拉进 Worker）。
    const declared = Number(c.req.header("content-length") ?? "");
    if (Number.isFinite(declared) && declared > limits.maxBytes) {
      throw new HTTPException(413, { message: "UPLOAD_TOO_LARGE" });
    }
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength === 0) throw new HTTPException(400, { message: "VALIDATION_ERROR" });
    if (bytes.byteLength > limits.maxBytes) {
      throw new HTTPException(413, { message: "UPLOAD_TOO_LARGE" });
    }
    const fileName = c.req.query("name") ?? "";
    const result = await c.env.BOT_OWNER.getByName(owner.userId)
      .executionTarget()
      .uploadComputerFile(owner, botId, fileName, bytes);
    if (result === null) throw new HTTPException(404, { message: "BOT_NOT_FOUND" });
    if (!result.ok) {
      if (result.error === "too_large") {
        throw new HTTPException(413, { message: "UPLOAD_TOO_LARGE" });
      }
      if (result.error === "invalid_name") {
        throw new HTTPException(400, { message: "VALIDATION_ERROR" });
      }
      if (result.error === "unavailable") {
        throw new HTTPException(503, { message: "COMPUTER_UNAVAILABLE" });
      }
      // 所有者存储越过硬上限（ADR-0328 §4）：507 Insufficient Storage
      if (result.error === "owner_storage_full") {
        throw new HTTPException(507, { message: "OWNER_STORAGE_FULL" });
      }
      throw new HTTPException(500, { message: "UPLOAD_FAILED" });
    }
    return c.json({ path: result.path, staged: result.staged }, 201);
  },
);
