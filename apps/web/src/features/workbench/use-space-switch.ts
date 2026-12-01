import { useRouter } from "@tanstack/react-router";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
} from "react";

import { SpaceSwitch, spaceSwitchMode } from "./space-switch.ts";
import { spaceLink, workbenchLink, workbenchSearchSchema } from "./workbench-links.ts";

export const SpaceSwitchContext = createContext<SpaceSwitch | undefined>(undefined);
export const PreparingScene = createContext(false);

export function useSceneState() {
  const scene = useContext(SpaceSwitchContext);
  const state = useSyncExternalStore(scene?.subscribe ?? noSubscribe, scene?.snapshot ?? noScene);
  return { scene, state };
}

const noSubscribe = () => () => {};
const noScene = () => undefined;

/** 路由表达请求；只有已发布的 Space 驱动侧栏、面包屑和前台标签。 */
interface SwitchOptions {
  scene: SpaceSwitch | undefined;
  environmentId: string;
  coreId: string | undefined;
  selected: string | undefined;
  fallback: string | undefined;
  requested: string | undefined;
  invalid: boolean;
  spaces: readonly { id: string }[] | undefined;
}

/** 两个固定槽交替晋级。相同授权路径和 core 的候选晋级时保留标签、Host 和缓存。 */
export function useScopedSwitch(
  scope: string | undefined,
  selected: string | undefined,
  local: boolean,
) {
  const [mode] = useState(spaceSwitchMode);
  const create = () => {
    const scene =
      mode && scope ? new SpaceSwitch(scope, local && mode === "canvas-hot") : undefined;
    scene?.reset(selected);
    return { scope, scene };
  };
  const [binding, setBinding] = useState(create);
  if (binding.scope !== scope) setBinding(create());
  return binding.scene;
}

export function useWorkbenchSwitch(options: SwitchOptions) {
  const { scene, environmentId, coreId, selected, requested, invalid, spaces } = options;
  const router = useRouter();
  const state = useSyncExternalStore(scene?.subscribe ?? noSubscribe, scene?.snapshot ?? noScene);
  const fallbackNow = useEffectEvent(() => options.fallback);
  useLayoutEffect(() => {
    if (!scene || !coreId) return;
    const pathname = router.buildLocation(workbenchLink(environmentId)).pathname;
    // history 在 push/replace 的同一调用栈以及浏览器 pop 通知中分发，先于路由页面提交。
    return router.history.subscribe(({ location, action }) => {
      const next = router.parseLocation(location);
      const search = workbenchSearchSchema.parse(next.search);
      if (next.pathname !== pathname || (search.core && search.core !== coreId)) {
        scene.reset();
        return;
      }
      const current = scene.snapshot();
      if (
        action.type === "REPLACE" &&
        current.phase === "failed" &&
        search.space === current.displayed
      )
        return;
      scene.navigate(search.space ?? fallbackNow());
    });
  }, [router, scene, environmentId, coreId]);

  useLayoutEffect(() => {
    const link = workbenchLink(environmentId);
    const location = router.parseLocation(router.history.location);
    if (location.pathname !== router.buildLocation(link).pathname) return;
    const search = workbenchSearchSchema.parse(location.search);
    if (search.space !== requested) return;
    const current = scene?.snapshot();
    const available =
      selected && (!spaces || spaces.some((s) => s.id === selected)) ? selected : undefined;
    if (scene && current?.displayed && spaces && !spaces.some((s) => s.id === current.displayed)) {
      scene.reset(available);
    }
    if (invalid && scene && current?.request && scene.isCurrent(current.request)) {
      scene.fail(current.request, "目标 Space 已删除，请重新选择或重试。");
    }
    const displayed = scene?.snapshot().displayed;
    const failed = scene?.snapshot().phase === "failed";
    if (invalid || (failed && displayed !== requested && current?.request?.target === requested)) {
      const restore =
        !invalid && coreId && displayed && spaces?.some((s) => s.id === displayed)
          ? spaceLink(environmentId, coreId, displayed)
          : link;
      void router.navigate({ ...restore, replace: true });
    } else if (scene && !displayed && available) {
      scene.reset(available);
    }
  }, [scene, router, environmentId, coreId, selected, requested, invalid, spaces, state]);
  useLayoutEffect(() => () => scene?.reset(), [scene]);
  return { scene, displayed: state?.displayed ?? selected };
}
