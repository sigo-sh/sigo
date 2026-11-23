// 群气泡里的区间类型（SIG-246 收口：原住 mobile 专用的 `dmThreadView`，统一界面迁移后单独成文件）。
// `ThreadMentionRange` / `ThreadLinkRange` 是服务端给的 UTF-16 区间（左闭右开）；壳只按区间渲染，不自己解析 `@` 或 URL。

/** 气泡里一段提及的高亮：`mine` = 提及的是我（含 `@全体`），壳用更醒目的样式。 */
export interface ThreadMentionRange {
  readonly start: number;
  readonly end: number;
  readonly mine: boolean;
}

/** 气泡里一段外链：`href` 是服务端规范化后的 http(s) URL。 */
export interface ThreadLinkRange {
  readonly start: number;
  readonly end: number;
  readonly href: string;
}
