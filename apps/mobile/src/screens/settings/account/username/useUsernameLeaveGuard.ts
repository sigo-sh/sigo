// 设名 / 改名屏的离开护栏（SIGLA-1632，Q14）：只有确有未保存改动时才弹「放弃 / 继续编辑」；
// 无改动直接返回，不自动保存。
//
// 三条普通返回路径共用一个 `usePreventRemove`（同 useFundingLeaveGuard 的接法：必须用 expo-router
// 内置 fork 的那份，它与 @react-navigation/core 不是同一个 context）：页头返回（系统返回键，SIGLA-1696）/
// iOS 右滑 / Android 返回键。「Set up later」不经过导航栈，走 `requestExit` 弹出同一层确认。
// iOS 右滑手势不读 `preventNativeDismiss`（react-native-screens 会先滑走再弹回），故脏态同时关掉
// `gestureEnabled`；干净即恢复。
//
// 作废规则（与 1633 `useProfileEditLeaveGuard` 同形）：`blocked` 由 true 落回 false（保存成功 /
// 身份失效 / 草稿复位）时**作废**待定返回与手动退出请求；否则下一次 false→true 会把旧确认层又弹出来，
// 点「放弃」还会执行上一次的 onExit。这是渲染期同步重置（React 官方「props 变化时调整 state」模式），
// 不放进 effect，避免 commit→passive 窗口。
//
// 强制离开（`forceExit` = 父级撤销身份）：本 guard 不再展示确认层；导航在身份失效**已 commit**
// 之后的 effect 里执行，不在 setState 内同步 navigate（避免渲染期副作用与旧 onExit 竞态）。
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  useNavigation,
  usePreventRemove,
  type NavigationAction,
} from "expo-router/react-navigation";

export interface UsernameLeaveGuard {
  /** 放弃确认层是否展示。 */
  readonly discardPromptVisible: boolean;
  /** Set up later：脏态弹确认，干净直接执行 `onExit`。 */
  readonly requestExit: () => void;
  /** 继续编辑：关掉确认层，留在本屏。 */
  readonly keepEditing: () => void;
  /** 放弃改动：执行被拦下的返回（导航栈）或 `onExit`（Set up later）。 */
  readonly discardChanges: () => void;
}

interface GuardState {
  readonly blocked: boolean;
  readonly pendingAction: NavigationAction | null;
  readonly exitRequested: boolean;
}

export function useUsernameLeaveGuard({
  blocked,
  forceExit,
  onExit,
}: {
  /** 有未保存改动且身份仍有效时才拦；身份失效即强制放行。 */
  readonly blocked: boolean;
  /** 身份已失效：commit 后在 effect 中执行 `onExit`，不弹确认。 */
  readonly forceExit: boolean;
  readonly onExit: () => void;
}): UsernameLeaveGuard {
  const navigation = useNavigation();
  const [state, setState] = useState<GuardState>({
    blocked,
    pendingAction: null,
    exitRequested: false,
  });

  // 与当前 blocked 不同 = 待定返回 / 手动退出请求属于上一段拦截期，作废。
  if (state.blocked !== blocked) {
    setState({ blocked, pendingAction: null, exitRequested: false });
  }
  const pendingAction = state.blocked === blocked ? state.pendingAction : null;
  const exitRequested = state.blocked === blocked ? state.exitRequested : false;

  usePreventRemove(blocked, ({ data }) =>
    setState({ blocked, pendingAction: data.action, exitRequested: false }),
  );

  // 同步原生栈的手势开关：脏态禁用右滑（单测看不见，设备上验证）。
  useLayoutEffect(() => {
    if (!blocked) return;
    navigation.setOptions({ gestureEnabled: false });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [blocked, navigation]);

  const exitRef = useRef(onExit);
  useLayoutEffect(() => {
    exitRef.current = onExit;
  });

  // 身份失效已提交到 UI 之后才导航（effect），不在 render / setState 里同步跳转。
  useEffect(() => {
    if (!forceExit) return;
    exitRef.current();
  }, [forceExit]);

  const requestExit = () => {
    if (forceExit) return;
    if (!blocked) {
      onExit();
      return;
    }
    setState({ blocked, pendingAction: null, exitRequested: true });
  };

  const keepEditing = () => setState({ blocked, pendingAction: null, exitRequested: false });

  const discardChanges = () => {
    if (pendingAction !== null) {
      const action = pendingAction;
      setState({ blocked, pendingAction: null, exitRequested: false });
      navigation.dispatch(action);
      return;
    }
    if (!exitRequested) return;
    setState({ blocked, pendingAction: null, exitRequested: false });
    onExit();
  };

  return {
    discardPromptVisible: !forceExit && blocked && (pendingAction !== null || exitRequested),
    requestExit,
    keepEditing,
    discardChanges,
  };
}
