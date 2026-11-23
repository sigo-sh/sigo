// `@sigla/leaderboard/shell`：两壳**非渲染代码**专用门（ADR-0323 §5 落地注 SIG-111）。消费方：
// - 窗口 / 每页条数选择器的变更回调里把选中的字符串 / 数字判回领域值，表头 / 卡片排序回调里预演下一档排序；
// - 纯投影与枚举：搜索 + 全局 Rank、窗口表现、分页切片（入参是壳已取到的榜单与本地搜索 / 分页态），
//   窗口选项与标签键、排序列、每页条数选项。
// 无 React / zustand；要订阅数据的读模型走 `.` 门的 hook。只放壳确有消费的名字。
export {
  isLeaderboardPageSize,
  DEFAULT_LEADERBOARD_PAGE_SIZE,
  LEADERBOARD_PAGE_SIZES,
  projectLeaderboardPagination,
} from "./application/projectLeaderboardPagination";
export {
  LEADERBOARD_SORT_KEYS,
  nextLeaderboardOrdering,
} from "./application/projectLeaderboardOrdering";
export { projectLeaderboardSearch } from "./application/projectLeaderboardSearch";
export { projectLeaderboardWindow } from "./application/projectLeaderboardWindow";
export {
  getLeaderboardWindowLabel,
  LEADERBOARD_WINDOW_OPTIONS,
  parseLeaderboardWindow,
} from "./domain/LeaderboardWindow";
