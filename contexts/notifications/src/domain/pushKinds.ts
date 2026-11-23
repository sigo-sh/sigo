import { z } from "zod";

import { PUSH_KINDS } from "../contract/pushKindList";

export { PUSH_KINDS };
export const pushKind = z.enum(PUSH_KINDS);
export type PushKind = z.infer<typeof pushKind>;

/** 私信 / 群这类「会话型」种类：投递前回查收件箱，没有活跃订阅就不落库。 */
export type ConversationalPushKind = Extract<
  PushKind,
  "dm" | "dm_request" | "group_mention" | "group_reply" | "group_digest"
>;
export function isConversationalPushKind(kind: PushKind): kind is ConversationalPushKind {
  return pushLaneOf(kind) === "social";
}

/**
 * 推送车道（ADR-0330 §4）：`txn` = 延迟敏感（成交 / Bot 审批 / 手机待签 / 部署通知），`social` = 会爆发的会话推送。
 * 生产方的 outbox sink 按它选 Queue，不自己判断。
 */
export type PushLane = "txn" | "social";
const LANES: Record<PushKind, PushLane> = {
  fills: "txn",
  bot: "txn",
  sign: "txn",
  strategy: "txn",
  dm: "social",
  dm_request: "social",
  group_mention: "social",
  group_reply: "social",
  group_digest: "social",
};
export function pushLaneOf(kind: PushKind): PushLane {
  return LANES[kind];
}

/** 推送 Queue 上的非订阅消息种类：私信已读跨设备同步（`DmReadSyncMessage`）跟私信走同一车道。 */
const MESSAGE_LANES: Readonly<Record<string, PushLane>> = { ...LANES, dm_read: "social" };

/**
 * outbox 信封载荷 → 车道：生产方的 Queue sink 用（载荷入表前已过 topic 的 schema，这里只读 `kind`）。
 * 不认识的种类抛 `TypeError`：整批按 outbox 退避重排，不猜车道错投。
 */
export function pushLaneOfPayload(payload: unknown): PushLane {
  const kind =
    typeof payload === "object" && payload !== null
      ? (payload as { readonly kind?: unknown }).kind
      : undefined;
  if (typeof kind === "string" && Object.hasOwn(MESSAGE_LANES, kind)) {
    const lane = MESSAGE_LANES[kind];
    if (lane !== undefined) return lane;
  }
  throw new TypeError("push payload has no known lane");
}

/**
 * 库内种类登记（`push_kinds` 参照表，SIGLA-1924）：只认代码里有发送逻辑的种类与库里登记过的交集。
 * 调用方在一个请求 / 一个 Queue 批次里只读一次。
 */
export interface PushKindRegistry {
  has(kind: PushKind): Promise<boolean>;
}

/** 惰性读一次登记表并缓存在这个对象上：作用域即持有它的请求 / 批次，不跨请求缓存。 */
export function pushKindRegistry(read: () => Promise<readonly string[]>): PushKindRegistry {
  let kinds: Promise<ReadonlySet<string>> | null = null;
  return {
    async has(kind) {
      kinds ??= read().then((rows) => new Set(rows));
      return (await kinds).has(kind);
    },
  };
}

/** fills 的数据源是单条 WS 的配额：最多 5 个主钱包（ADR-0174 修订：只挂在 fills 上）。 */
export const MAX_FILLS_ACCOUNTS = 5;
/** 一台设备上最多几个账户有活跃订阅。 */
export const MAX_ACCOUNTS_PER_DEVICE = 10;
/** 一个账户最多几台未失效设备有活跃订阅。 */
export const MAX_DEVICES_PER_ACCOUNT = 10;

export type PushCapacityLimit = "device" | "account" | "fills";

/**
 * 开通一条订阅前的容量裁决（与 NOTIFICATION_DB 的三个容量触发器同口径：只数未撤订、未失效设备上的订阅；
 * 已在该设备 / 该账户 / fills 名单里的不占新额度）。D1 上并发的最终裁决仍是触发器，这里是同一规则的纯函数形态。
 */
export function pushCapacityViolation(input: {
  readonly kind: PushKind;
  /** 这台设备上已有活跃订阅的账户（不含失效设备过滤：设备维度按设备本身算）。 */
  readonly accountsOnDevice: ReadonlySet<string>;
  /** 该账户名下有活跃订阅的未失效设备。 */
  readonly devicesOfAccount: ReadonlySet<string>;
  /** 未失效设备上有活跃 fills 订阅的账户。 */
  readonly fillsAccounts: ReadonlySet<string>;
  readonly userId: string;
  readonly deviceId: string;
}): PushCapacityLimit | null {
  if (
    !input.accountsOnDevice.has(input.userId) &&
    input.accountsOnDevice.size >= MAX_ACCOUNTS_PER_DEVICE
  )
    return "device";
  if (
    !input.devicesOfAccount.has(input.deviceId) &&
    input.devicesOfAccount.size >= MAX_DEVICES_PER_ACCOUNT
  )
    return "account";
  if (
    input.kind === "fills" &&
    !input.fillsAccounts.has(input.userId) &&
    input.fillsAccounts.size >= MAX_FILLS_ACCOUNTS
  )
    return "fills";
  return null;
}

/** 意图的通知有效期与 fills 合并窗口（ADR-0174）。 */
export const NOTICE_TTL_MS = 300_000;
export const NOTICE_WINDOW_MS = 30_000;

export function isoAt(ms: number): string {
  return new Date(ms).toISOString();
}
