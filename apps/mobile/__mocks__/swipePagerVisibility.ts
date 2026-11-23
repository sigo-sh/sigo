// 测试辅助：横滑 pager（`SwipePager`）下「只看可见页」的查询。
//
// 选中页 ±1 同时在场，同一个市场在相邻页各有一行，testID 因此重复。`SwipePager` 给非选中页挂了
// `accessibilityElementsHidden`，这里据此把它们整棵滤掉——与读屏 / agent-device / Maestro 看到的是
// 同一棵树。
import type { TestInstance } from "test-renderer";

/** 非选中页的整棵子树（含页壳自身）。 */
export function hiddenPageNodes(container: TestInstance): Set<TestInstance> {
  const hidden = new Set<TestInstance>();
  for (const page of container.queryAll(
    (element) => element.props.accessibilityElementsHidden === true,
  )) {
    hidden.add(page);
    for (const descendant of page.queryAll(() => true)) hidden.add(descendant);
  }
  return hidden;
}

/** 可见页里满足谓词的节点。 */
export function queryVisible(
  container: TestInstance,
  predicate: (element: TestInstance) => boolean,
): TestInstance[] {
  const hidden = hiddenPageNodes(container);
  return container.queryAll(predicate).filter((element) => !hidden.has(element));
}
