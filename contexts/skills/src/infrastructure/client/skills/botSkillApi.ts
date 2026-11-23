// `apps/bot` 的 Skill 库端点（SIGLA-2480，ADR-0307 §11）：按资源拆成几组端点工厂——库本身（`skillLibraryEndpoints`）、版本与谱系
// （`skillVersionEndpoints`）、导入导出（`skillTransferEndpoints`）、官方 skill（`officialSkillEndpoints`）；
// 共用同一个请求器（`skillApiTransport`，线上形状由 `@sigla/bot/contract` 派生，SIG-228）。领域类型在 `domain/skills/skillProtocol.ts`；错误体恒
// `{ error: "UPPER_CODE" }`，401 单列（会话失效）。客户端不持久化正文（§3.1）：只经 React Query 的内存缓存。
import { officialSkillEndpoints } from "./officialSkillEndpoints";
import { skillApiTransport } from "./skillApiTransport";
import { skillLibraryEndpoints } from "./skillLibraryEndpoints";
import { skillTransferEndpoints } from "./skillTransferEndpoints";
import { skillVersionEndpoints } from "./skillVersionEndpoints";

export { BotSkillError, type BotSkillFailure } from "./botSkillError";
export { type OfficialSkillStatePatch } from "./officialSkillEndpoints";
export { type SkillStatePatch } from "./skillLibraryEndpoints";
export { type SkillImportPayload } from "./skillTransferEndpoints";
export { type SkillLibraryView } from "./skillLibraryWire";
export { decodeAutoDisabledSkills, type SkillPinnedVersionView } from "./skillWireDecoders";

export function createBotSkillApi(origin: string, accessToken: string) {
  const transport = skillApiTransport(origin, accessToken);
  return {
    ...skillLibraryEndpoints(transport),
    ...skillVersionEndpoints(transport),
    ...skillTransferEndpoints(transport),
    ...officialSkillEndpoints(transport),
  };
}

export type BotSkillApi = ReturnType<typeof createBotSkillApi>;
