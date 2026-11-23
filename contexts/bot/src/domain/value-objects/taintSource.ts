import { taintRef, type TaintSource } from "@sigla/agent-tooling";

// 各来源的污染来源构造 helper（ADR-0292 §1）。词表、判定与解析在 `@sigla/agent-tooling`（SIG-87 下沉）。

/** 自定义端点的来源（ref = 端点的 provider 标识；只看到端点 Run 产出、本 Run 不在端点上时为空）。 */
export function customEndpointTaintSource(provider: string): TaintSource {
  return { kind: "custom_endpoint", ref: taintRef(provider) };
}

/** Channel 进来的第三方内容（ADR-0306 §6）：`ref` = 所有者发来的那条 Telegram 消息的 id（私聊内唯一）。 */
export function channelTaintSource(messageId: number): TaintSource {
  return { kind: "channel", ref: taintRef(String(messageId)) };
}
