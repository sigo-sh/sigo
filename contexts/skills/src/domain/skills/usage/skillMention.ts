import { z } from "zod";

import {
  MAX_SKILL_MENTIONS,
  MESSAGE_SKILL_REFS_METADATA_KEY,
  SKILL_ID_PATTERN,
  SkillRefSchema,
  type SkillRef,
} from "@sigla/agent-tooling";

import { wrapUntrustedSkillText } from "../skillTrust";

// 所有者 `/` 点名 skill 的线上契约与投影文本（ADR-0307 §4.4）。零运行时依赖之外只用 zod，经 `.` 门进两壳、经 `/server` 门进 Worker。
//
// 形状：聊天帧 body 的 `skillMentions` 只带 skill id（至多 3 个、不重复）；服务端核对本 bot 可见 / 启用 / 需要的连接满足后，**钉住发送那一刻
// 的当前版本**，重建成消息 `metadata.skillRefs = [{ skillId, version }]`——线程回放（含 chip）与模型投影共用，不信任客户端自带的版本号。

const SkillRefsSchema = z.array(SkillRefSchema).max(MAX_SKILL_MENTIONS);

/** 严格解码聊天帧里的点名 id 列表：畸形 / 超量 / 重复 ⇒ null（整组拒绝）。缺省 = 没有点名 = 空数组。 */
export function parseSkillMentionIds(value: unknown): readonly string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_SKILL_MENTIONS) return null;
  const ids: string[] = [];
  for (const item of value) {
    if (typeof item !== "string" || !SKILL_ID_PATTERN.test(item) || ids.includes(item)) return null;
    ids.push(item);
  }
  return ids;
}

/** 线程回放里的点名：已落库的 metadata 理应合法；坏了就当没有。 */
export function skillRefsOfMetadata(metadata: unknown): readonly SkillRef[] {
  if (typeof metadata !== "object" || metadata === null) return [];
  const parsed = SkillRefsSchema.safeParse(
    (metadata as Record<string, unknown>)[MESSAGE_SKILL_REFS_METADATA_KEY],
  );
  return parsed.success ? parsed.data : [];
}

/** 被钉住的版本不存在（skill 被硬删，或版本内容已被保留策略裁掉）时投影里的占位。 */
export const SKILL_MENTION_REMOVED = "[skill removed]";

const SKILL_MENTION_NOTE = "The user explicitly asked you to use this skill for this message.";

/** 钉住的版本加载时扫描命中拒收档（ADR-0307 §5.5）：不把原因细节带进上下文。 */
export const SKILL_MENTION_UNAVAILABLE = "[skill unavailable]";

/**
 * 点名附件里一份 skill 的内容；`null` = 钉住的版本已不存在；`"unavailable"` = 加载时扫描命中拒收档。`trusted = false` 的正文用 nonce
 * 分隔标记包住（§5.4）。
 */
export type SkillMentionContent =
  | {
      readonly name: string;
      readonly version: number;
      readonly body: string;
      readonly trusted: boolean;
    }
  | "unavailable"
  | null;

/**
 * 给模型的点名段（挂在那条 user 消息后面，同页面附件）。只由钉住版本的内容与 `nonce` 决定：skill 之后出了新版本，这段字节不变（缓存稳定）。
 * `nonce` 取这条消息的 id（服务端生成、skill 作者写正文时猜不到；每次投影同一个值，前缀不破）。
 */
export function describeSkillMentionsForModel(
  contents: readonly SkillMentionContent[],
  nonce: string,
): string | null {
  if (contents.length === 0) return null;
  return contents
    .map((content) => {
      if (content === null) return SKILL_MENTION_REMOVED;
      if (content === "unavailable") return SKILL_MENTION_UNAVAILABLE;
      return [
        `[Skill "${content.name}" (version ${content.version})] ${SKILL_MENTION_NOTE}`,
        content.trusted ? content.body : wrapUntrustedSkillText(content.body, nonce),
      ].join("\n");
    })
    .join("\n\n");
}
