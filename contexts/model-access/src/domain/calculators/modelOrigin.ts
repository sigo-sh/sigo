/**
 * 模型上下文里有没有自定义端点 Run 的输出（ADR-0241 §5 跨 Run 规则，SIGLA-1996）：端点完全控制模型输出，它写进线程的内容能影响下一个 Run，
 * 只按单个 Run 判定的话切回预设就绕过了每笔确认。按消息 id 判：消息不再进上下文后恢复原行为。被压缩走的端点内容由摘要的来源接住
 *（`bot_compactions.model_origin`，ADR-0242 §14）；判定结果落 Run 的持久端点来源位 `customContext`。
 */
export function contextHasCustomOutput(
  contextMessageIds: Iterable<string>,
  customOutputMessageIds: ReadonlySet<string>,
): boolean {
  if (customOutputMessageIds.size === 0) return false;
  for (const id of contextMessageIds) if (customOutputMessageIds.has(id)) return true;
  return false;
}
