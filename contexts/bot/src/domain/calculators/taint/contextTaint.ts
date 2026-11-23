import {
  containsUntrustedContent,
  mergeTaintSources,
  UNATTRIBUTED_TAINT_SOURCE,
  type TaintSource,
} from "@sigla/agent-tooling";

/**
 * 本次模型调用的输入上下文带来的污染来源（ADR-0220 §4，ADR-0242 §10.3，ADR-0292 §1）：上下文里污染 Run 的产出消息 → 写下它的 Run 的来源
 * （传递：包装段被清理 / 压缩移出上下文后，转述过它的回复仍在，只看包装段会被连续转述洗白；按消息 id 判，产出消息不再进上下文后恢复干净）；
 * 还有 untrusted 包装段却追不到任何出处 → 兜底项。判定口径同前：返回非空即污染。
 */
export function contextTaintSources(
  messages: readonly { readonly id: string }[],
  sourcesByOutputMessageId: ReadonlyMap<string, readonly TaintSource[]>,
): TaintSource[] {
  const transitive = mergeTaintSources(
    ...messages.flatMap((message) => {
      const sources = sourcesByOutputMessageId.get(message.id);
      return sources === undefined ? [] : [sources];
    }),
  );
  if (transitive.length > 0) return transitive;
  return containsUntrustedContent(messages) ? [UNATTRIBUTED_TAINT_SOURCE] : [];
}
