import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import type { SkillExportFile } from "@sigla/skills/server";

import type { BotEnv } from "../../app";
import { methodGate } from "../../http";
import { ownerStub, requireOpen, sessionGate } from "../session";
import { skillIdOf } from "../skills";

// Skill 导出（SIGLA-2487）：成功体是文件本身（`content-disposition: attachment`），不是 JSON——字节下载豁免契约挂载（ADR-0319，
// SIG-228）。须先于 `/skills/:skillId` 的契约挂载注册（`/skills/export` 会被它当成 skillId）。

/** 导出文件 → 下载响应：文件名只有 ASCII（name 规则与 `SKILL.md` / `sigla-skills.zip` 都是），不缓存（内容随版本变）。 */
function fileResponse(file: SkillExportFile): Response {
  return new Response(file.bytes as Uint8Array<ArrayBuffer>, {
    headers: {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${file.fileName}"`,
      "cache-control": "no-store",
    },
  });
}

export const skillExportRoutes = new Hono<BotEnv>();

/**
 * `GET /skills/export` → `sigla-skills.zip`（SIGLA-2487，ADR-0307 §2）：全部导出所有者 skill 的当前版本，每 skill 一个文件夹；库状态不进文件。
 * 字节下载豁免契约挂载（成功体是文件本身，不是 JSON）。
 */
skillExportRoutes.all("/skills/export", methodGate("GET"), sessionGate, async (c) => {
  requireOpen(c.get("access"));
  const { owner, stub } = ownerStub(c);
  return fileResponse(await stub.skills().exportSkills(owner));
});

/**
 * `GET /skills/:skillId/export` → `<name>.zip`（有参考资料）或 `SKILL.md`（SIGLA-2487）：单个导出当前版本；不存在 → 404。字节下载豁免
 * 契约挂载。
 */
skillExportRoutes.all("/skills/:skillId/export", methodGate("GET"), sessionGate, async (c) => {
  requireOpen(c.get("access"));
  const { owner, stub } = ownerStub(c);
  const file = await stub.skills().exportSkill(owner, skillIdOf(c.req.param("skillId")));
  if (file === null) throw new HTTPException(404, { message: "SKILL_NOT_FOUND" });
  return fileResponse(file);
});
