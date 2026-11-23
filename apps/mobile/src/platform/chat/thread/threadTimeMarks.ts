// 对话页时间分隔插在哪条消息上方（SIGLA-1749，稿 `mobile-bot-chat`）。
// 换本地日必插，并带上日期词；同一天里与上一条有时间的消息隔满一小时再插，只留时刻
//（稿：晨报 Today 08:00，两小时后的追问标 10:12，同一轮里的来回不再标）。
// 时刻由来源注入（Bot：`metadata.createdAt`；私信：消息的 `createdAt`），没有时刻的消息不插、也不拿别的字段冒充
//（SIGLA-1897：迁移前的行没有时刻）。
import { sameLocalDay } from "../../format/listTimestamp";

export const THREAD_TIME_GAP_MS = 60 * 60 * 1000;

export interface ThreadTimeMark {
  readonly messageId: string;
  readonly iso: string;
  /** true = 日期词 + 时刻；false = 只留时刻。 */
  readonly withDay: boolean;
}

export function threadTimeMarks<M extends { readonly id: string }>(
  messages: readonly M[],
  createdAtOf: (message: M) => string | null,
): ThreadTimeMark[] {
  const marks: ThreadTimeMark[] = [];
  let previous: number | null = null;
  for (const message of messages) {
    const iso = createdAtOf(message);
    if (iso === null) continue;
    const at = Date.parse(iso);
    if (Number.isNaN(at)) continue;
    const withDay = previous === null || !sameLocalDay(previous, at);
    const gapped = previous !== null && at - previous >= THREAD_TIME_GAP_MS;
    if (withDay || gapped) marks.push({ messageId: message.id, iso, withDay });
    previous = at;
  }
  return marks;
}
