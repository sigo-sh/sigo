// Skill 编辑器的离开护栏（SIGLA-2495，SIGLA-2479 M2）：有未保存改动时，页头返回 / Android 返回键弹系统破坏性确认（`useConfirmDestructive`，
// 不在长表单底部内联确认——用户看不见）；确认放弃调 `usePreventRemove` 回调给的 `repeat`（先解除拦截再重放被拦下的返回）。🔴 不能直接
// `navigation.dispatch(data.action)`：拦截仍生效，会被再拦一次，表现为「点 Discard 无效」。iOS 右滑不读拦截（先滑走再弹回），脏态关掉手势。
import { useLayoutEffect } from "react";
import { useLingui } from "@lingui/react/macro";
import { useNavigation, usePreventRemove } from "expo-router/react-navigation";

import { useConfirmDestructive } from "../../../ui";

export function useSkillEditorLeaveGuard(blocked: boolean): void {
  const { t } = useLingui();
  const navigation = useNavigation();
  const confirmDestructive = useConfirmDestructive();

  usePreventRemove(blocked, ({ repeat }) =>
    confirmDestructive({
      title: t`Discard changes?`,
      message: t`Leave without saving? Your changes to this skill will be lost.`,
      confirmLabel: t`Discard changes`,
      onConfirm: repeat,
    }),
  );

  // 同步原生栈的手势开关：脏态禁用右滑（单测只断言调用，设备上验证）。
  useLayoutEffect(() => {
    if (!blocked) return;
    navigation.setOptions({ gestureEnabled: false });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [blocked, navigation]);
}
