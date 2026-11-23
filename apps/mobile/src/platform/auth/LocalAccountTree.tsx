// 本地账户树（ADR-0013 + ADR-0058 + ADR-0182）—— 读身份 bridge + `MobileAccountProvider`，只认本机已保存账户
// + 金库。归一逻辑（单一活跃身份）在纯函数 resolveReadIdentity；类型 / context / 消费 hook 在
// readIdentityContext.ts。**仅读身份不签名**。
import { useSyncExternalStore, type ReactNode } from "react";

import { useAccountSwitchState } from "./accountSwitch";
import { activeAccountStore } from "./activeAccountStore";
import { MobileAccountProvider } from "./MobileAccountProvider";
import { ReadIdentityContext } from "./readIdentityContext";
import { resolveReadIdentity } from "./resolveReadIdentity";

// 把活跃账户归一成 ReadIdentity。
function ReadIdentityBridge({ children }: { children: ReactNode }) {
  const switching = useAccountSwitchState().phase === "switching";
  // 活跃账户（已保存账户列表）：冷启首帧由模块求值期的同步读供给（ADR-0141 决策 1 / ADR-0173 决策 2），
  // 之后随账户切换命令的入列 / 切换 / 删除实时更新。
  const active = useSyncExternalStore(activeAccountStore.subscribe, activeAccountStore.read);
  const value = resolveReadIdentity(active, { switching });
  return <ReadIdentityContext.Provider value={value}>{children}</ReadIdentityContext.Provider>;
}

/** 本地账户树：读身份 + AuthSession。 */
export function LocalAccountTree({ children }: { children: ReactNode }) {
  return (
    <ReadIdentityBridge>
      <MobileAccountProvider>{children}</MobileAccountProvider>
    </ReadIdentityBridge>
  );
}
