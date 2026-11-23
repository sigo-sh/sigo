/**
 * 持久化前把**我方注入的** drawing 剔掉（SIGLA-223）。
 *
 * `getLineToolsState()` 返回图上**全部** drawing，包括快捷下单辅助线
 *（`drawHorizontalLine`）——它是随行情重画的瞬时投影，
 * 不是用户画线。原样存进 drawings storage 的后果：下次进同一 ticker 会把一条撤不掉的
 * 辅助线当用户画线恢复出来。
 *
 * 判据用 vendor 自己的 `isSavingEnabled()`（对应创建时的 `disableSave`），不维护 id 名单——
 * 新增注入线只要照旧带 `disableSave: true` 就自动被这里挡住。
 */
import type { EntityId, IChartWidgetApi, LineToolsAndGroupsState } from "@sigla/charting-library";

function isSavable(chart: IChartWidgetApi, entityId: EntityId): boolean {
  try {
    return chart.getShapeById(entityId).isSavingEnabled();
  } catch (error) {
    // 读不到就保守保留：宁可多存一条，不能把用户画线弄丢。
    console.warn("[tradingview] read drawing saving flag failed", entityId, error);
    return true;
  }
}

export function filterSavableLineTools(
  chart: IChartWidgetApi,
  state: LineToolsAndGroupsState,
): LineToolsAndGroupsState {
  const sources = state.sources;
  if (sources === null) return state;

  const savable = new Map(sources);
  for (const [entityId, source] of sources) {
    if (source === null) continue;
    // 原生交易投影宣称可保存，但 state() 为 null，会让 vendor 整批恢复失败。
    if (source?.state === null || !isSavable(chart, entityId)) savable.delete(entityId);
  }
  return { ...state, sources: savable };
}
