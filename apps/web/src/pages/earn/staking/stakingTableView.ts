/**
 * 三张 staking 表的**纯视图**助手（分页切片 / 占位符）；排序与展示行走包根读模型 hook。
 *
 * 与渲染组件分文件：同文件同时导出组件与常量会让 fast refresh 整档失效。
 * 注意这里只碰索引与方向，**不碰金融值**——金融比较全在 @sigla/staking 的 sortXxx。
 */
export const DEFAULT_STAKING_PAGE_SIZE = 25;

/** 官方 "-" 占位：无值 / 未知时的纯展示符号（行内已格式化的值由 `@sigla/staking` 读模型给出）。 */
export const NO_VALUE = "-";

export const STAKING_PAGE_SIZES = [5, 10, 25, 50] as const;

export function pageSlice<T>(rows: readonly T[], pageIndex: number, pageSize: number): T[] {
  const start = pageIndex * pageSize;
  return rows.slice(start, start + pageSize);
}
