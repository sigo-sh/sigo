import type { EmailReceivedCondition } from "../../../value-objects/routine/condition";
import {
  EXCLUDED_LABELS,
  type EmailMessageReading,
  type GmailSystemLabel,
  type MailboxReading,
} from "../../../value-objects/routine/connectorFacts";
import { MAX_HIT_EMAILS } from "../../../value-objects/routine/routineEnums";
import type { EmailHitMessage } from "../../../value-objects/routine/runHit";
import type {
  CheckReading,
  ConditionEvaluation,
  ConditionRuntimeState,
  EvaluatorSnapshot,
} from "../conditionEvaluator";

// 收到邮件（ADR-0297 §4）的判定：纯函数、不读 IO。读数是这一拍按连接读到的 Gmail 增量（application 经 `ConnectorHttp` 读
// `users.history.list`、逐封取 metadata，已映射成 (a)(b) 字段），本文件只做游标比较、白名单、DKIM 对齐与标签筛选。
//
// - **游标**：每条条件在 `condition_states.snapshot_json.historyId` 记自己看到哪里（PRD 的 `connector_cursors` 落在条件状态里，与日程临近的
//   已命中集合同处）。同一拍同一连接只读一次：application 从到期条件里最小的游标起读，各条件只认 history 记录 id 大于自己游标的邮件。
// - **基线**：首检 / 恢复后 / 旧游标已失效（Gmail 404，或这一拍的读不覆盖它）只把游标定到「读到哪里」、不命中——错过即跳过。
// - **一拍多封合成一次命中**：observed = 本拍符合的邮件总数，`emails` 带最新的 {@link MAX_HIT_EMAILS} 封（按时间升序）。
// - **标签**：垃圾邮件 / 回收站 / 自己发出的 / 草稿恒不算；`inboxOnly` 再要求还在收件箱（排除已归档）。

/** 两个 historyId（无符号十进制整数字符串）比较：a 在 b 之后。 */
export function historyAfter(a: string, b: string): boolean {
  const left = a.replace(/^0+(?=\d)/, "");
  const right = b.replace(/^0+(?=\d)/, "");
  return left.length === right.length ? left > right : left.length > right.length;
}

function laterHistory(a: string, b: string): string {
  return historyAfter(a, b) ? a : b;
}

function domainOf(address: string): string {
  return address.slice(address.lastIndexOf("@") + 1);
}

/** 域名本身或其子域。 */
function withinDomain(domain: string, parent: string): boolean {
  return domain === parent || domain.endsWith(`.${parent}`);
}

/** 发件地址落在白名单里：完整邮箱逐字相等；域名项含其子域。 */
export function senderAllowed(from: string | null, senders: readonly string[]): boolean {
  if (from === null) return false;
  const domain = domainOf(from);
  return senders.some((entry) =>
    entry.includes("@") ? entry === from : withinDomain(domain, entry),
  );
}

/**
 * DKIM 通过且签名域与发件域对齐（DMARC 宽松对齐的近似：签名域与发件域相同，或一方是另一方的子域）。签名域只取 Gmail 自己判的
 * `dkim=pass`——发件方自带的同名头不认（防伪造）。
 */
export function dkimAligned(message: Pick<EmailMessageReading, "from" | "dkimPassDomains">) {
  if (message.from === null) return false;
  const domain = domainOf(message.from);
  return message.dkimPassDomains.some(
    (signer) => withinDomain(domain, signer) || withinDomain(signer, domain),
  );
}

/** 一封邮件是否符合条件的全部参数（白名单、DKIM 对齐、标签）。 */
export function emailPasses(condition: EmailReceivedCondition, message: EmailMessageReading) {
  if (message.labels.some((label) => EXCLUDED_LABELS.has(label))) return false;
  if (condition.inboxOnly && !message.labels.includes("INBOX")) return false;
  if (!senderAllowed(message.from, condition.senders)) return false;
  if (condition.requireDkimAligned && !dkimAligned(message)) return false;
  return true;
}

function hitMessageOf(message: EmailMessageReading): EmailHitMessage {
  return {
    messageId: message.messageId,
    threadId: message.threadId,
    date: message.date,
    ...(message.from === null ? {} : { from: message.from }),
    dkim: message.dkim,
    spf: message.spf,
    dkimAligned: dkimAligned(message),
    labels: [...message.labels],
  };
}

/**
 * 命中快照只带 (a)（ADR-0299 §5 第 2 条）：Routine 走的模型不是不训练的模型时，发件地址（(b)，也属不可训练内容）不进快照。
 */
export function withoutSenders(emails: readonly EmailHitMessage[]): EmailHitMessage[] {
  return emails.map(({ from: _from, ...rest }) => rest);
}

export function evaluateEmailReceived(
  condition: EmailReceivedCondition,
  state: ConditionRuntimeState,
  reading: CheckReading,
): ConditionEvaluation {
  const threshold = "1";
  const mailbox = reading.mailboxes?.get(condition.connectionId);
  if (mailbox === undefined) {
    // 本拍没读这个连接（不该发生：读失败整条 Routine 已按检查失败处理）：不命中、不迁移。
    return {
      hit: false,
      coin: null,
      observed: null,
      threshold,
      dataTime: reading.checkedAt,
      nextState: state,
    };
  }
  const cursor = state.snapshot?.historyId;
  const covered =
    !state.baselinePending &&
    cursor !== undefined &&
    mailbox.from !== null &&
    !historyAfter(mailbox.from, cursor);
  const nextCursor = cursor === undefined ? mailbox.through : laterHistory(cursor, mailbox.through);
  const snapshot: EvaluatorSnapshot = { v: 1, checkedAt: reading.checkedAt, historyId: nextCursor };
  const nextState: ConditionRuntimeState = { armed: true, baselinePending: false, snapshot };

  const seen = new Set<string>();
  const fresh = covered
    ? mailbox.messages.filter((message) => {
        if (!historyAfter(message.historyId, cursor) || seen.has(message.messageId)) return false;
        seen.add(message.messageId);
        return emailPasses(condition, message);
      })
    : [];
  if (fresh.length === 0) {
    return {
      hit: false,
      coin: null,
      observed: null,
      threshold,
      dataTime: mailbox.dataTime,
      nextState,
    };
  }
  const ordered = [...fresh].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  return {
    hit: true,
    coin: null,
    observed: String(fresh.length),
    threshold,
    dataTime: mailbox.dataTime,
    emails: ordered.slice(-MAX_HIT_EMAILS).map(hitMessageOf),
    nextState,
  };
}
