import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from "react";

import { SpaceSwitch, spaceSwitchEnabled, type SceneRequest } from "./space-switch.ts";

export const SpaceSwitchContext = createContext<SpaceSwitch | undefined>(undefined);
export const PreparingScene = createContext<SceneRequest | undefined>(undefined);

export function useSceneState() {
  const scene = useContext(SpaceSwitchContext);
  const state = useSyncExternalStore(scene?.subscribe ?? noSubscribe, scene?.snapshot ?? noScene);
  return { scene, state };
}

const noSubscribe = () => () => {};
const noScene = () => undefined;

/** 路由表达请求；只有已发布的 Space 驱动侧栏、面包屑和前台标签。 */
export function useWorkbenchSwitch(scope: string | undefined, selected: string | undefined) {
  const [enabled] = useState(spaceSwitchEnabled);
  const [binding, setBinding] = useState(() => ({ scope, scene: new SpaceSwitch() }));
  if (binding.scope !== scope) setBinding({ scope, scene: new SpaceSwitch() });
  const scene = enabled && scope ? binding.scene : undefined;
  const state = useSyncExternalStore(scene?.subscribe ?? noSubscribe, scene?.snapshot ?? noScene);
  useLayoutEffect(() => {
    if (!scene) return;
    const current = scene.snapshot();
    if (!selected || !current.displayed || selected === current.displayed) scene.reset(selected);
    else if (current.request?.target !== selected) scene.request(current.displayed, selected);
  }, [scene, selected]);
  useLayoutEffect(() => () => scene?.reset(), [scene]);
  return { scene, displayed: state?.displayed ?? selected };
}
