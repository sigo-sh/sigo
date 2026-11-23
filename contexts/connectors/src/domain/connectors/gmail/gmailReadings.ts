import type { GmailAuthResult, GmailSystemLabel } from "./gmailTools";

// Gmail 一拍读到的邮件读数（ADR-0297 §4）：`gmailReads` 产出、Routine 的「收到邮件」条件判定（核心 / 将来的 routines）消费。读数形状归产出方。

/** 一封新邮件在本拍的读数（metadata 的 (a)(b) 字段 + 签名域）。 */
export interface EmailMessageReading {
  readonly messageId: string;
  readonly threadId: string;
  /** 加入这封邮件的 history 记录 id（十进制无符号整数字符串，游标比较用）。 */
  readonly historyId: string;
  readonly date: string;
  /** 发件地址（小写、按邮箱格式清洗过）；没有可用地址 → null（白名单恒不中）。 */
  readonly from: string | null;
  /** 取 metadata 时的系统标签。 */
  readonly labels: readonly GmailSystemLabel[];
  readonly dkim: GmailAuthResult;
  readonly spf: GmailAuthResult;
  /** Gmail 自己的 `Authentication-Results` 里 `dkim=pass` 的签名域（小写）。 */
  readonly dkimPassDomains: readonly string[];
}

/** 一个连接在本拍读到的增量。 */
export interface MailboxReading {
  readonly dataTime: string;
  /** 本拍增量从哪个 historyId 起读（不含）；null = 没读增量（只取了当前游标，或起点已失效）。 */
  readonly from: string | null;
  /** 读到哪里（含）：之后各条件的游标。 */
  readonly through: string;
  readonly messages: readonly EmailMessageReading[];
}

/** 恒不算的标签：垃圾邮件、回收站、自己发出的、草稿。 */
export const EXCLUDED_LABELS: ReadonlySet<GmailSystemLabel> = new Set<GmailSystemLabel>([
  "SPAM",
  "TRASH",
  "SENT",
  "DRAFT",
]);
