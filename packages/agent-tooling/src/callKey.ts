// 一次 tool 调用在线程里的身份（审批索引与各能力的确认卡读模型共用）：provider 的调用 id 跨轮可能重复，带上所在消息。

export function callKey(messageId: string, toolCallId: string): string {
  return `${messageId}\u0000${toolCallId}`;
}
