// 账户活动表的跨 context 展示口径**已上移到 `@sigla/portfolio`**（SIGLA-517）：同一条成交
// 在 web 表格与 mobile 卡片必须印出同一个数量、同一个报价单位，两壳各写一份必然漂移。
// 表格单元格文本（含 web 表格的价格补官方尾零）由内核行视图 hook（`useAccount*TableRows` 的
// `view`）给出，CSV 导出经 `@sigla/portfolio/shell` 取同一份逐行投影（ADR-0323 §5）；
// 本文件只留 web 表格共用的缺值哨兵。

/** 缺失值哨兵（内核用同一个 `--`）。 */
export const MISSING_ACCOUNT_ACTIVITY_VALUE = "--";
