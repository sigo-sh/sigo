// 模板选择区展示哪些官方模板（SIG-207 / 两壳）：新建默认结构化，旧的纯代码模板（`kind: "code"`，带 `supersededBy`）只留在列表里给
// 已有策略按 templateId 反查名字，不再出现在选择区。没有 `kind` 的条目（更早的服务端）照常展示。

export function pickableTemplates<T extends { readonly kind?: string }>(
  templates: readonly T[],
): T[] {
  return templates.filter((template) => template.kind !== "code");
}
