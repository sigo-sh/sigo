import type { ConnectionStatus, GrantLevel, WriteMode } from "../connections/connection";
import type { ExternalWriteReasonCode } from "../connectorsHostPorts";
import type { ExternalWriteClass, TaintedAuto } from "../tools/externalWriteFacts";

// 对外写闸（ADR-0290 §5，第 4 条按 ADR-0292 §6 修订；SIGLA-2394 / 2395）：纯函数，建审批前与批准那一刻各跑一次（授予可能已被降级、
// 连接可能已失效）。按顺序判：
// 1. 授予不是 `write`、或连接不可用 → `deny`（正常这种 tool 不会暴露，这条是兜底）；
// 2. 发出 → `needs_approval`（永远逐次确认，没有开关能改）；
// 3. 自有写、确认方式 `ask` → `needs_approval`；
// 4. 自有写、`auto_own`：下面任一成立即 `needs_approval`（理由码全列），否则 `allow`——
//    - 模型来源不是 `preset`（`custom_endpoint`）；
//    - 该（bot, 连接）当日自动写已到上限（`own_write_daily_cap`，KV 缺省 100，到上限转人审、不拒）；
//    - 写入目标不是所有者独占的空间（`own_write_shared_target`：如 Calendar 的非主日历，别人可能看得到——按发出对待，不自动）；
//    - 带云电脑产物附件（`tainted_payload`，ADR-0300 §5：附件内容判不了是否惰性，污不污染都转人审）；
//    - 本 Run 污染，且 tool 不是追加型（`tainted_context`）/ 内容不惰性（`tainted_payload`）/ 本 Run 污染下已自动写满上限
//     （`tainted_run_cap`，KV 缺省 10）。

export type ExternalWriteGateInput = {
  /** 该 bot 对这个连接此刻的授予。 */
  readonly level: GrantLevel;
  readonly writeMode: WriteMode;
  readonly connectionStatus: ConnectionStatus;
  /** 连接授予的 scope 覆盖这个 tool 所需的写 scope。 */
  readonly scopesCovered: boolean;
  readonly writeClass: ExternalWriteClass;
  /** 第 4 条的输入；只在自有写 + `auto_own` 时读。缺省（批准时重跑闸不需要判自动）按「不能自动」。 */
  readonly auto?: OwnWriteAutoInput;
};

export type OwnWriteAutoInput = {
  /** 本 Run 的模型来源是 `preset`（ADR-0241 §5；端点来源位为真即不是）。 */
  readonly presetModel: boolean;
  /** 该（bot, 连接）今天（UTC）已自动执行的自有写次数。 */
  readonly dailyAutoWrites: number;
  readonly dailyCap: number;
  /** 写入目标是所有者独占的空间（Calendar：主日历）。 */
  readonly ownSpace: boolean;
  /** 本 Run 是污染 Run（污染来源集合非空，端点来源不算，见 `taintsContext`）。 */
  readonly tainted: boolean;
  /** 清单声明（自有写必填）。 */
  readonly taintedAuto: TaintedAuto;
  /** 写入内容过了惰性内容检查（`inertContent.ts`）。 */
  readonly inert: boolean;
  /** 本 Run 污染下已自动执行的自有写次数。 */
  readonly taintedRunAutoWrites: number;
  readonly taintedRunCap: number;
  /**
   * 这次写带了云电脑产物附件（ADR-0300 §5，`connectorAttachments.ts`）：附件内容是 (c) 级、判不了是否惰性，一律转人审（`tainted_payload`），
   * 不看本 Run 污不污染。缺省没有。
   */
  readonly attachments?: boolean;
};

/** `deny` 的原因：授予被收回 / 降级、连接要重新授权或已断开、写 scope 在对方被收回。 */
export type ExternalWriteDenial = "not_granted" | "connection_unavailable" | "needs_scope";

export type ExternalWriteGateReason = ExternalWriteReasonCode;

export type ExternalWriteGateResult =
  | { readonly decision: "allow" }
  | {
      readonly decision: "needs_approval";
      readonly reasonCodes: readonly ExternalWriteGateReason[];
    }
  | { readonly decision: "deny"; readonly reason: ExternalWriteDenial };

export function externalWriteGate(input: ExternalWriteGateInput): ExternalWriteGateResult {
  if (input.level !== "write") return { decision: "deny", reason: "not_granted" };
  if (input.connectionStatus !== "active") {
    return { decision: "deny", reason: "connection_unavailable" };
  }
  if (!input.scopesCovered) return { decision: "deny", reason: "needs_scope" };
  if (input.writeClass === "send") {
    return { decision: "needs_approval", reasonCodes: ["external_send"] };
  }
  const { auto } = input;
  if (input.writeMode !== "auto_own" || auto === undefined) {
    return { decision: "needs_approval", reasonCodes: ["own_write_confirmation"] };
  }
  const reasons = autoBlockers(auto);
  return reasons.length === 0
    ? { decision: "allow" }
    : { decision: "needs_approval", reasonCodes: reasons };
}

/** 第 4 条：挡住自动执行的全部理由（空 = 可以自动）。 */
function autoBlockers(auto: OwnWriteAutoInput): ExternalWriteGateReason[] {
  const reasons: ExternalWriteGateReason[] = [];
  if (!auto.presetModel) reasons.push("custom_endpoint");
  if (auto.dailyAutoWrites >= auto.dailyCap) reasons.push("own_write_daily_cap");
  if (!auto.ownSpace) reasons.push("own_write_shared_target");
  if (auto.tainted) {
    if (auto.taintedAuto !== "additive") reasons.push("tainted_context");
    if (!auto.inert || auto.attachments === true) reasons.push("tainted_payload");
    if (auto.taintedRunAutoWrites >= auto.taintedRunCap) reasons.push("tainted_run_cap");
  } else if (auto.attachments === true) {
    reasons.push("tainted_payload");
  }
  return reasons;
}
