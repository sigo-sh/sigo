// `PullRefreshControl` 的测试取值器——各屏的下拉刷新测试共用一处。
//
// 为什么不在各测试里各写一份：`refreshControl` 是容器的 **prop**、不是子节点，
// 取法（从宿主 props 上拿元素、再读它的 props）是这个原语的契约细节，不是某一屏的知识。
import type { TestInstance } from "test-renderer";

export interface PullRefreshControlElement {
  readonly props: { readonly refreshing: boolean; readonly onRefresh: () => void };
}

/** 当前挂着的下拉刷新控件；没挂时返回 undefined（「该不该挂」本身就是被测行为）。 */
export function queryRefreshControl(
  container: TestInstance,
): PullRefreshControlElement | undefined {
  const hosts = container.queryAll((element) => element.props.refreshControl !== undefined);
  if (hosts.length > 1) {
    throw new Error(`Expected at most one refreshControl host, received ${hosts.length}`);
  }
  const [host] = hosts;
  if (host === undefined) return undefined;
  return host.props.refreshControl as PullRefreshControlElement;
}

/** 同上，但断言它确实挂着（挂载点缺失时直接报错，不让断言静默通过）。 */
export function refreshControlOf(container: TestInstance): PullRefreshControlElement {
  const control = queryRefreshControl(container);
  if (control === undefined) throw new Error("Missing refreshControl");
  return control;
}
