// 消息分组（ADR-0365 §1 / §8）：时间分隔（两壳都显示）与同作者连发分组，纯函数、按本地时区。
// 时间分隔口径承私信稿（SIGLA-2149 `web-dm`）：换本地日必插并带日期词；同一天里距上一条 ≥ 1 小时再插，只留时刻。
// 没有合法时刻的消息不插分隔、也不拿别的字段冒充（迁移前的行没有时刻）。
import type { ChatMessageView } from "./message";

const HOUR_MS = 60 * 60 * 1000;
/** 同作者连发：相邻两条间隔不超过 5 分钟才并成一组（Telegram / Slack 的常用口径）。 */
export const AUTHOR_RUN_GAP_MS = 5 * 60 * 1000;

function startOfLocalDay(ms: number): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function sameLocalDay(a: number, b: number): boolean {
  return startOfLocalDay(a) === startOfLocalDay(b);
}

export interface ChatTimeMark {
  /** 分隔画在这条消息之前。 */
  readonly messageId: string;
  readonly iso: string;
  /** true = 日期词 + 时刻（换日）；false = 只留时刻（同日隔了 ≥ 1 小时）。 */
  readonly withDay: boolean;
}

export function chatTimeMarksOf(
  messages: readonly Pick<ChatMessageView, "id" | "createdAt">[],
): ChatTimeMark[] {
  const marks: ChatTimeMark[] = [];
  let previous: number | null = null;
  for (const message of messages) {
    const at = Date.parse(message.createdAt);
    if (Number.isNaN(at)) continue;
    const withDay = previous === null || !sameLocalDay(previous, at);
    const gapped = previous !== null && at - previous >= HOUR_MS;
    if (withDay || gapped) marks.push({ messageId: message.id, iso: message.createdAt, withDay });
    previous = at;
  }
  return marks;
}

export interface ChatRunPosition {
  /** 这一组的第一条（界面在这里画作者名 / 拉开组间距）。 */
  readonly first: boolean;
  /** 这一组的最后一条（界面在这里画气泡尾巴 / 时间）。 */
  readonly last: boolean;
}

/**
 * 同作者连发分组：相邻两条同一作者、间隔 ≤ `AUTHOR_RUN_GAP_MS`、中间没有时间分隔、都不是系统消息 → 并成一组。
 * 返回每条消息在组里的位置（按 id）。
 */
export function chatAuthorRunsOf(
  messages: readonly Pick<ChatMessageView, "id" | "author" | "createdAt">[],
): Map<string, ChatRunPosition> {
  const marked = new Set(chatTimeMarksOf(messages).map((mark) => mark.messageId));
  const joins = messages.map((message, index) => {
    const previous = messages[index - 1];
    if (previous === undefined || marked.has(message.id)) return false;
    if (message.author.kind === "system" || previous.author.kind === "system") return false;
    if (message.author.kind !== previous.author.kind || message.author.id !== previous.author.id)
      return false;
    const gap = Date.parse(message.createdAt) - Date.parse(previous.createdAt);
    return Number.isFinite(gap) && gap <= AUTHOR_RUN_GAP_MS;
  });
  return new Map(
    messages.map((message, index) => [
      message.id,
      { first: !joins[index], last: joins[index + 1] !== true },
    ]),
  );
}
