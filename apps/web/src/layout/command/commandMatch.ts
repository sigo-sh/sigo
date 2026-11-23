/** 面板里「跳转 / 动作」条目的本地过滤：空查询全收，否则任一文本包含查询（忽略大小写）。 */
export function matchesCommandQuery(query: string, ...texts: ReadonlyArray<string>): boolean {
  const q = query.trim().toLowerCase();
  return q === "" || texts.some((text) => text.toLowerCase().includes(q));
}
