// vault 账户卡列表的 UI 小工具。vault 读模型 → portfolio 行的映射与 web 共用 `@sigla/portfolio`
// 的 vault 账户活动读模型（`projectVaultAccountActivity`，SIGLA-1049）。

/** 筛选值指纹：变了就让卡片回到第一批。 */
export function filterKey(values: object): string {
  return JSON.stringify(values);
}

export function rowId(row: { readonly id: string }): string {
  return row.id;
}
