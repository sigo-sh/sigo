import type {
  OfficialSkillContentView,
  OfficialSkillEntry,
  SkillDetail,
  SkillScope,
  SkillSummary,
} from "../../../domain/skills/skillProtocol";
import { BotSkillError } from "./botSkillError";
import type { SkillApiTransport } from "./skillApiTransport";
import { knownOfficial } from "./skillLibraryWire";

// Skill 库端点 · 官方 skill（SIGLA-2494）：添加 / 移除 / 库状态 / 只读内容 / 复制为我的。

export interface OfficialSkillStatePatch {
  readonly enabled?: boolean;
  readonly scope?: SkillScope;
  readonly invocation?: SkillSummary["invocation"];
}

/** 写回执里的官方条目：本端不认识的 key（新平台上架、壳还没更新）当坏响应。 */
function knownEntry(entry: OfficialSkillEntry): OfficialSkillEntry {
  if (!knownOfficial(entry.key)) throw new BotSkillError("unknown");
  return entry;
}

export function officialSkillEndpoints(t: SkillApiTransport) {
  return {
    /** 从官方目录添加（SIGLA-2494）：启用、全部 bot；所有者 skill 占了 name → `name_in_use`。 */
    addOfficial: async (key: string) =>
      knownEntry((await t.call((client) => client.addOfficialSkillEndpoint({ key }))).entry),
    /** 从库里移除官方条目（可重新添加）。 */
    removeOfficial: async (key: string): Promise<void> => {
      await t.call((client) => client.removeOfficialSkillEndpoint({ key }));
    },
    /** 官方条目的启停 / 可见范围 / 调用方式。 */
    setOfficialState: async (key: string, patch: OfficialSkillStatePatch) =>
      knownEntry(
        (await t.call((client) => client.officialSkillStateEndpoint({ key, ...patch }))).entry,
      ),
    /** 官方 skill 最新版的只读内容（详情 Content tab）。 */
    officialContent: async (key: string): Promise<OfficialSkillContentView> =>
      (await t.call((client) => client.officialSkillEndpoint({ key }))).content,
    /** 复制为我的：`title` = 官方标题在当前语言的译文；回新建的所有者 skill（壳随即进编辑器）。 */
    copyOfficial: async (key: string, title: string): Promise<SkillDetail> =>
      (await t.call((client) => client.copyOfficialSkillEndpoint({ key, title }))).skill,
  };
}
