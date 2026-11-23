import type { DmPolicy } from "../socialSettings";

// 私信资格判定（ADR-0252 §1 / §2 / §25）：发起者能否联系收件人、以什么入口模式。纯函数，事实由调用方读齐。
// denied 不区分原因——屏蔽、对方关掉私信、未命名一律同一个结果，按钮隐藏也不说明（不泄露屏蔽）。

export const DM_ENTRY_MODES = ["direct", "request", "denied"] as const;
export type DmEntryMode = (typeof DM_ENTRY_MODES)[number];

/** 判定所需的事实。`recipientFollowsSender`：收件人是否关注发起者（关注 = 熟人，直进收件箱）。 */
export interface DmEligibilityFacts {
  readonly senderNamed: boolean;
  /** 收件人已命名且未注销（读不到公开资料 = false）。 */
  readonly recipientNamed: boolean;
  readonly blockedEitherWay: boolean;
  readonly senderSuspended: boolean;
  /** 发起者已注销（正常登录不到，防御性拒绝）。 */
  readonly senderDeactivated: boolean;
  /** 收件人已注销：不能新开；已有会话只读（SIGLA-2141）。 */
  readonly recipientDeactivated: boolean;
  readonly recipientPolicy: DmPolicy;
  readonly recipientFollowsSender: boolean;
}

export function decideDmEntry(facts: DmEligibilityFacts): DmEntryMode {
  if (isDmHardDenied(facts)) return "denied";
  switch (facts.recipientPolicy) {
    case "nobody":
      return "denied";
    case "following":
      return facts.recipientFollowsSender ? "direct" : "denied";
    case "everyone":
      return facts.recipientFollowsSender ? "direct" : "request";
  }
}

/**
 * 与收件人策略无关的硬拒绝：任一方未命名 / 注销、任一方向屏蔽、发起者被封禁。已有会话也进不去
 *（屏蔽立即生效）；策略收紧则只挡新会话，不挡已接受的会话（ADR-0252 §2）。
 *
 * 收件人注销是唯一的「已有会话仍可进、但只读」特例（SIGLA-2141）：`openDirectConversation` 先单独处理它，
 * 这里保持硬拒绝供 availability（按钮恒隐藏）与其余入口使用。
 */
export function isDmHardDenied(
  facts: Pick<
    DmEligibilityFacts,
    | "senderNamed"
    | "recipientNamed"
    | "blockedEitherWay"
    | "senderSuspended"
    | "senderDeactivated"
    | "recipientDeactivated"
  >,
): boolean {
  return (
    !facts.senderNamed ||
    !facts.recipientNamed ||
    facts.blockedEitherWay ||
    facts.senderSuspended ||
    facts.senderDeactivated ||
    facts.recipientDeactivated
  );
}
