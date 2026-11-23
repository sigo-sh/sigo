// 网页类 tool 的线上契约（SIGLA-1659）：tool 名、untrusted 包装的输出形状、结构化错误码。
// 零运行时依赖：本文件经 `.` 门进 mobile（来源卡片 + 外链白名单读这份形状）。zod 入参契约在 `webTools.ts`（`/server` 门）。
//
// 网页内容一律 untrusted：`content` 被每次随机的 nonce 分隔标记包住，模型只把它当数据；HL 研究 tool 的结果可信、不包装。

/** 网页类 tool 的名字（壳据此认出线程里的来源 part）。 */
export const WEB_TOOL_NAMES = ["web_search", "fetch_url"] as const;
export type WebToolName = (typeof WEB_TOOL_NAMES)[number];

/** `web_search` 的两种模式：时效类（新闻）/ 参考类（自动）。 */
export const WEB_SEARCH_MODES = ["news", "auto"] as const;
export type WebSearchMode = (typeof WEB_SEARCH_MODES)[number];

/** 一条网页来源（检索结果或抓取的页面）。`content` 已裁剪并被 nonce 标记包住。 */
export interface UntrustedWebItem {
  readonly url: string;
  /** 展示用域名（小写、去 `www.`、去端口）。 */
  readonly domain: string;
  readonly title: string | null;
  /** ISO 时间；来源没给 / 解析不出 → null。 */
  readonly publishedAt: string | null;
  readonly content: string;
}

/** 网页类 tool 成功时的输出：恒带 `trust: "untrusted"`。 */
export interface UntrustedWebResult {
  readonly trust: "untrusted";
  readonly items: readonly UntrustedWebItem[];
}

/**
 * 网页类 tool 的结构化失败码（作为 tool **输出**返回，模型据此作答；同时落 `run_tool_calls.error_code`）：
 * - `url_not_allowed`：`fetch_url` 的 URL 不在本 Run 检索结果里、也不在用户本人消息里；
 * - `search_quota_exceeded`：今日检索（含抓取）额度已用完；
 * - `search_unavailable`：检索供应商（主 + 备）都不可用；
 * - `page_unreadable`：供应商读不出这一页的正文。
 */
export const WEB_TOOL_ERROR_CODES = [
  "url_not_allowed",
  "search_quota_exceeded",
  "search_unavailable",
  "page_unreadable",
] as const;
export type WebToolErrorCode = (typeof WEB_TOOL_ERROR_CODES)[number];

export interface WebToolErrorResult {
  readonly error: WebToolErrorCode;
  readonly message: string;
}

export type WebToolResult = UntrustedWebResult | WebToolErrorResult;
