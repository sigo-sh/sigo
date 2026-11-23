// 线程回读 tool 名（SIGLA-2020，ADR-0242 §12）。零运行时依赖：经 `.` 门进两壳（运行详情的 tool 人话名），只放字面量常量；入参契约与上限在
// `domain/tools/core/threadSearchTool.ts`（带 zod，只走 `/server` 门）。
export const THREAD_SEARCH_TOOL = "thread_search";
