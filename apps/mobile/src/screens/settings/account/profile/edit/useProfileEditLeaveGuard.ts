// 资料编辑的离开护栏（SIGLA-1633 AC4）：只有确有未保存改动时，普通返回（页头返回 / iOS 右滑 /
// Android 返回键）才弹「放弃 / 继续编辑」；无改动直接返回，不自动保存。
//
// 一个 `usePreventRemove` 挡三条路径的「移除」（同 `useFundingLeaveGuard` 的接法：必须用
// expo-router 内置 fork 的那份，它与 @react-navigation/core 不是同一个 context）。
// iOS 右滑手势不读 `preventNativeDismiss`（react-native-screens 会先滑走再弹回），所以脏态同时
// 关掉 `gestureEnabled`；干净即恢复。确认放弃时调回调给的 `repeat`：它先解除本屏拦截再重放被拦下的
// action。🔴 不能直接 `navigation.dispatch(data.action)`——拦截仍生效，会再触发一次 removePrevented、
// 确认层原样弹回，表现为「点 Discard 无效」（SIGLA-2479 M2）。
//
// `blocked` 由 true 落回 false（保存成功 / 身份失效 / 草稿复位）时**作废**待定返回：否则下一次
// 重新变脏（false→true）会把上次没处理的 dialog 又弹出来。这是渲染期同步重置（React 官方的
//「props 变化时调整 state」模式），不放进 effect，避免 commit→passive 的窗口。
import { useLayoutEffect, useState } from "react";
import { useNavigation, usePreventRemove } from "expo-router/react-navigation";

export interface ProfileEditLeaveGuard {
  /** 放弃确认层是否展示。 */
  readonly discardPromptVisible: boolean;
  /** 继续编辑：关掉确认层，留在本屏。 */
  readonly keepEditing: () => void;
  /** 放弃改动：执行被拦下的返回。 */
  readonly discardChanges: () => void;
}

export function useProfileEditLeaveGuard(blocked: boolean): ProfileEditLeaveGuard {
  const navigation = useNavigation();
  const [state, setState] = useState<{
    readonly blocked: boolean;
    /** 解除拦截并重放被拦下的返回（`usePreventRemove` 回调给的 `repeat`）；null = 没有待定返回。 */
    readonly pendingLeave: (() => void) | null;
  }>({ blocked, pendingLeave: null });

  // 与当前 blocked 不同 = 这个待定返回属于上一段拦截期，作废。
  if (state.blocked !== blocked) setState({ blocked, pendingLeave: null });
  const pendingLeave = state.blocked === blocked ? state.pendingLeave : null;

  usePreventRemove(blocked, ({ repeat }) => setState({ blocked, pendingLeave: once(repeat) }));

  // 同步原生栈的手势开关：脏态禁用右滑（单测看不见，设备上验证）。
  useLayoutEffect(() => {
    if (!blocked) return;
    navigation.setOptions({ gestureEnabled: false });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [blocked, navigation]);

  const keepEditing = () => setState({ blocked, pendingLeave: null });
  const discardChanges = () => {
    if (pendingLeave === null) return;
    setState({ blocked, pendingLeave: null });
    pendingLeave();
  };

  return { discardPromptVisible: blocked && pendingLeave !== null, keepEditing, discardChanges };
}

/** 连点「放弃」只重放一次（两次点击可能落在同一帧、读到同一个待定返回）。 */
function once(run: () => void): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    run();
  };
}
