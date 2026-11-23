// 线程增量同步的推送判定（ADR-0229 §2，SIGLA-1896；FINDINGS Q2）：Think 存储没有更新序，线程版本号由 owner DB 自己维护
//（`thread_versions` + bot 级计数器），每条连接记着已推到的版本。这里只做纯判定：给一份线程快照、游标与版本表，
// 决定这一帧发 delta 还是 reset、带哪些消息。
import { THREAD_PAGE_SIZE, type ThreadCursor } from "../value-objects/threadSyncProtocol";

/** 某 bot 线程的版本头：当前版本号 + 最近一次重置（Think reset / transcript 事件）时的版本号。 */
export interface ThreadHead {
  readonly version: number;
  readonly resetVersion: number;
}

/**
 * 版本号大于 `since` 的消息 id（至多 `limit` 条）。迁移前就在的消息没有版本行，按 0 处理（永不算变更）。
 */
export type ChangedSince = (since: number, limit: number) => readonly string[];

export type ThreadPushPlan<M> =
  | { readonly kind: "delta"; readonly messages: M[] }
  | { readonly kind: "reset"; readonly messages: M[]; readonly hasOlder: boolean };

interface PlanInput<M> {
  /** 这次推送的线程快照（Think transcript，按线程顺序）。 */
  readonly messages: readonly M[];
  /**
   * 冷归档非空（ADR-0242 §1）：热尾之前还有搬走的历史。reset 帧的 `hasOlder` = 热尾超过 50 条或归档非空——热尾只按 token 预算切，
   * 不再靠行数下限留出第 51 条（SIGLA-2069）。
   */
  readonly archived: boolean;
  readonly head: ThreadHead;
  readonly changedSince: ChangedSince;
}

/**
 * 连上那一帧：游标连续（lastId 还在线程里、版本不超前于服务端、不早于重置点、变更 ≤ 50 条）→ delta，否则 reset
 *（客户端丢弃本地副本）。
 */
export function planThreadSync<M extends { readonly id: string }>(
  input: PlanInput<M> & { readonly since: ThreadCursor | null },
): ThreadPushPlan<M> {
  const { since, head, messages } = input;
  if (
    since === null ||
    since.version > head.version ||
    since.version < head.resetVersion ||
    !messages.some((message) => message.id === since.lastMessageId)
  ) {
    return recent(input);
  }
  return deltaOrReset(input, since.version);
}

/**
 * 其余帧（placed / finish / 拒收 / 审批结算 / Run 收尾）：按这条连接已推到的版本出变更。还没推过同步帧、早于重置点、
 * 变更超量 → reset（以同步帧发出）。
 */
export function planThreadDelta<M extends { readonly id: string }>(
  input: PlanInput<M> & { readonly cursor: number | null },
): ThreadPushPlan<M> {
  const { cursor, head } = input;
  if (cursor === null || cursor < head.resetVersion) return recent(input);
  return deltaOrReset(input, cursor);
}

/**
 * 变更集 = 版本大于游标的消息，再无条件加上末条：Think 提交与 observe 回调之间恰好被驱逐会漏一次 bump，末条是最可能
 * 受影响的那条（FINDINGS Q2）。
 */
function deltaOrReset<M extends { readonly id: string }>(
  input: PlanInput<M>,
  since: number,
): ThreadPushPlan<M> {
  const { messages, changedSince } = input;
  const changed = new Set(changedSince(since, THREAD_PAGE_SIZE + 1));
  const last = messages.at(-1);
  const delta = messages.filter((message) => changed.has(message.id) || message === last);
  return delta.length > THREAD_PAGE_SIZE ? recent(input) : { kind: "delta", messages: delta };
}

function recent<M>({ messages, archived }: PlanInput<M>): ThreadPushPlan<M> {
  return {
    kind: "reset",
    messages: messages.slice(-THREAD_PAGE_SIZE),
    hasOlder: messages.length > THREAD_PAGE_SIZE || archived,
  };
}
