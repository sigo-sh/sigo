import type { BotAvatar } from "../value-objects/botAvatar";
import type { ProfileEntrySource, TemplateKey } from "../value-objects/enums";

// 字段上限与 DDL 的 CHECK 对齐（SIGLA-1648 §1.3 / §1.4）；画像条数上限只在应用层校验。
export const BOT_NAME_MAX_LENGTH = 32;
export const BOT_INSTRUCTIONS_MAX_LENGTH = 4000;
export const PROFILE_MAX_ENTRIES = 50;
export const PROFILE_ENTRY_MAX_LENGTH = 280;
/** 画像总量上限（ADR-0242 §13）：在效条目正文合计的 CJK 估算 token，与条数上限同时生效。 */
export const PROFILE_MAX_TOKENS = 3500;
/** 失效条目（被替换 / 退役 / 撤销）最多留最近这么多条，写入时清理更早的。 */
export const PROFILE_MAX_INACTIVE_ENTRIES = 50;

export interface Bot {
  readonly botId: string;
  readonly name: string;
  readonly instructions: string;
  readonly avatar: BotAvatar;
  readonly templateKey: TemplateKey | null;
  /** 实例化时的模板版本，仅溯源，不回写。 */
  readonly templateVersion: number | null;
  /** Think session 名；线程本体在 SDK 的 `cf_agents_session_*`。 */
  readonly sessionName: string;
  /** 静音通知：照常运行、结果照常落线程，只是不发推送、不计推送配额（SIGLA-1679）。 */
  readonly notificationsMuted: boolean;
  /**
   * 线程摘要（SIGLA-1674）：消息落库时反规范化写进 bots 行，列表不拉线程。最后一条消息（user / assistant 皆可）的时间
   * 与预览——末条没有文字时预览保留更早一条的；最后一条 assistant 消息时间与账户级已读游标判未读。
   */
  readonly lastMessageAt: string | null;
  readonly lastMessagePreview: string | null;
  readonly lastAssistantMessageAt: string | null;
  readonly lastReadAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * 画像条目：所有者级、所有 bot 共享；bot 删除后 `sourceBotId` 置 null，条目保留。
 *
 * 软失效（ADR-0242 §13，SIGLA-2022）：失效（被替换 / 退役 / 撤销）记 `inactiveAt`，被替换的另记 `supersededBy`（替换它的条目）。失效条目不注入
 * prompt、不占额度，只为撤销留着（最多 {@link PROFILE_MAX_INACTIVE_ENTRIES} 条）。`revision` 每次改写 +1：撤销与「已被改过」都按它判
 * 条目是不是当时那一版。
 */
export interface ProfileEntry {
  readonly entryId: string;
  readonly body: string;
  readonly source: ProfileEntrySource;
  readonly sourceBotId: string | null;
  /** bot 写的条目：写它的 Run 与那一轮用户的消息（「跳回原话」）；用户写的 / Run 已不在 → null。 */
  readonly sourceRunId: string | null;
  readonly sourceMessageId: string | null;
  readonly revision: number;
  readonly supersededBy: string | null;
  readonly inactiveAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}
