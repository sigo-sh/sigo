/** landing 内部链接的最终落点（遵守 `appEntry.ts` 的「最终路径、不经 `/{locale}` 中转」不变量）。 */

/** 手机 App 下载 / 扫码配对页 `/{locale}/pair`。 */
export function pairLink(locale: string) {
  return { to: "/$locale/pair", params: { locale } } as const;
}
