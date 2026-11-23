// 社交领域常量与纯规则（ADR-0235）。长度上限与 SOCIAL_DB / DO schema 的 CHECK 一致；
// 改其中一处必须同时改另一处（库是最后防线，这里是给用例与界面的同一份数字）。

/** 一个群的成员上限：加群与拉人都在用例里拦（库不守）。 */
export const GROUP_MEMBER_LIMIT = 5000;
/** 握手 / 向前分页每批消息条数（ADR-0229 §2 / §3）。 */
export const MESSAGE_PAGE_SIZE = 50;

export const GROUP_NAME_MAX_LENGTH = 40;
export const GROUP_DESCRIPTION_MAX_LENGTH = 300;
export const CHANNEL_NAME_MAX_LENGTH = 40;
export const CHANNEL_TOPIC_MAX_LENGTH = 200;
export const MESSAGE_BODY_MAX_LENGTH = 4000;
export const MESSAGE_PREVIEW_MAX_LENGTH = 120;
export const GROUP_BAN_REASON_MAX_LENGTH = 200;
export const JOIN_REQUEST_MESSAGE_MAX_LENGTH = 200;
export const AUDIT_DETAIL_MAX_LENGTH = 500;
export const REPORT_DETAIL_MAX_LENGTH = 500;
/** 群邀请码：10 位 Crockford base32（无 I / L / O / U）。 */
export const INVITE_CODE_LENGTH = 10;
/** 建群同 batch 建的默认频道名（ADR-0235 决策 3）。 */
export const DEFAULT_CHANNEL_NAME = "general";

const DAY_MS = 86_400_000;

/** 保留与清理（ADR-0235 §保留）：cron 按这些时长删行；消息永久保留，不在此列。 */
export const SOCIAL_RETENTION_MS = {
  /** 群解散（`archived_at`）后成员行。 */
  archivedGroupMembers: 30 * DAY_MS,
  /** 邀请码过期或撤销之后。 */
  deadInvites: 7 * DAY_MS,
  /** 已决的加群申请。 */
  decidedJoinRequests: 30 * DAY_MS,
  notifications: 90 * DAY_MS,
  /** 已处理（resolved / dismissed）的举报。 */
  closedReports: 365 * DAY_MS,
  auditEvents: 365 * DAY_MS,
} as const;
