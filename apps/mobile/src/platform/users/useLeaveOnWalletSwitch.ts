import { useEffect, useRef, useState } from "react";
import { useIsFocused } from "expo-router/react-navigation";

import { useUserWalletScope } from "@sigla/users";

import { isAccountScopedLeaveSuppressed } from "../navigation/accountSwitchLeave";

/**
 * 账户切换即作废旧流程（SIGLA-1631 决策 Q20）——**按 `walletEpoch`，不按地址比较**。
 *
 * A→B→A 回到同一地址时地址相等，但页面已经不属于同一次流程；进入时记下 epoch，任何实际
 * 绑定变化都会让它不同。返回 `switched` 供页面在导航返回前先撤掉旧身份投影（避免一帧
 * 「新地址 + 旧资料」）；回到前台时强制 `onLeave()`，不被未保存草稿等拦截。
 * 账户 sheet 切换成功自己回 Chats 时，这次不调用 `onLeave()`。
 */
export function useLeaveOnWalletSwitch(onLeave: () => void): boolean {
  const { walletEpoch } = useUserWalletScope();
  const focused = useIsFocused();
  const [enteredEpoch] = useState(walletEpoch);
  const left = useRef(false);
  const switched = walletEpoch !== enteredEpoch;

  useEffect(() => {
    if (!focused || !switched || left.current) return;
    left.current = true;
    // 账户 sheet 这条路径自己回 Chats。这里再退一层会把首页弹掉。
    if (isAccountScopedLeaveSuppressed()) return;
    onLeave();
  }, [focused, onLeave, switched]);

  return switched;
}
