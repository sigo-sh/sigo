// 工作台选中态 store 的 React 读法（SIGO-290）：侧栏每行、标签栏每个标签、Inbox 每行只订阅「自己是否选中」，
// 选择变了只重渲染选中与取消选中的两行。
import { useSyncExternalStore } from "react";

import { useWindowScene } from "./window-scene.ts";
import {
  choiceSelectsSpace,
  choiceSelectsTab,
  choiceSelectsTerminal,
} from "./workbench-selection.ts";

interface SpaceKey {
  readonly environmentId: string;
  readonly coreId: string;
  readonly spaceId: string;
}

/** 这个 Space 是否选中：有就地呈现的选择时按它，否则按调用方给的（地址里已显示的）。 */
export function useSpaceChosen(space: SpaceKey, fallback: boolean): boolean {
  const { selection } = useWindowScene();
  const chosen = useSyncExternalStore(selection.subscribe, () =>
    choiceSelectsSpace(selection.choice(), space),
  );
  return chosen ?? fallback;
}

/** 这个标签是否选中（只在选择落在它所在的 Space 时由 store 决定，否则按调用方给的）。 */
export function useTabChosen(
  space: SpaceKey | undefined,
  tabId: string,
  fallback: boolean,
): boolean {
  const { selection } = useWindowScene();
  const chosen = useSyncExternalStore(selection.subscribe, () =>
    space ? choiceSelectsTab(selection.choice(), space, tabId) : undefined,
  );
  return chosen ?? fallback;
}

/** Inbox 里这个终端是否高亮：就地呈现刚选了它所在的场景时按 store，工作区登记焦点后按调用方给的。 */
export function useTerminalChosen(
  terminal: { readonly environmentId: string; readonly coreId: string; readonly address: string },
  fallback: boolean,
): boolean {
  const { selection } = useWindowScene();
  const chosen = useSyncExternalStore(selection.subscribe, () =>
    choiceSelectsTerminal(selection.choice(), terminal),
  );
  return chosen ?? fallback;
}
