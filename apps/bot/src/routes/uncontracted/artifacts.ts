import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";

import type { BotEnv } from "../../app";
import { methodGate } from "../../http";
import { requireOpen, sessionGate } from "../session";

// 云电脑产物下载（SIGLA-2203，ADR-0257 §8）：鉴权同线程（用户会话 + bot 归属），字节从 R2 直接回、不经容器——电脑待机 / 重置
// 之后照样能下。只放 GET；html 也按 `attachment` 回，永不在 App 内联渲染（XSS）。
//
// 鉴权口径同 `botRoutes`：路径里的 botId 只在该所有者 DO 里查，查不到一律 404（不区分「不存在」与「别人的」）。

/** 服务端生成的 UUID（bot_id / artifact_id）：只放行 UUID 形状，防路径注入。 */
const ID_PATTERN = /^[0-9a-f-]{36}$/;

function idOf(c: Context<BotEnv>, name: string, code: string): string {
  const value = c.req.param(name) ?? "";
  if (!ID_PATTERN.test(value)) throw new HTTPException(404, { message: code });
  return value;
}

/** `Content-Disposition`：ASCII 兜底 + RFC 5987 的 UTF-8 原名。 */
function attachmentHeader(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export const artifactRoutes = new Hono<BotEnv>().all(
  "/bots/:botId/artifacts/:artifactId",
  methodGate("GET"),
  sessionGate,
  async (c) => {
    requireOpen(c.get("access"));
    const owner = c.get("owner");
    const botId = idOf(c, "botId", "BOT_NOT_FOUND");
    const artifactId = idOf(c, "artifactId", "ARTIFACT_NOT_FOUND");
    const artifact = await c.env.BOT_OWNER.getByName(owner.userId)
      .executionTarget()
      .getArtifact(owner, botId, artifactId);
    if (artifact === null) throw new HTTPException(404, { message: "ARTIFACT_NOT_FOUND" });
    const object = await c.env.COMPUTER_WORKSPACE.get(artifact.r2Key);
    if (object === null) throw new HTTPException(404, { message: "ARTIFACT_NOT_FOUND" });
    return new Response(object.body, {
      headers: {
        "Content-Type": artifact.mime,
        "Content-Length": String(object.size),
        "Content-Disposition": attachmentHeader(artifact.fileName),
        // 不猜类型、不当页面渲染（html / svg 都只给下载）。
        "X-Content-Type-Options": "nosniff",
        // 产物 id 内容不变，鉴权后的浏览器可缓存；共享缓存不存（响应取决于会话）。
        "Cache-Control": "private, max-age=31536000, immutable",
      },
    });
  },
);
