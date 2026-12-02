// 工作台选中态 store 的 React 读法（SIGO-290）：每行只订阅「自己是否选中」，选择变了只重渲染选中与取消选中的两行。
import { useSyncExternalStore } from "react";

import { useWindowScene } from "./window-scene.ts";
import { choiceSelectsSpace } from "./workbench-selection.ts";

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
