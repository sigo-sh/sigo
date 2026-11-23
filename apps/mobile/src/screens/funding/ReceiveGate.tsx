// 资金入口硬门的壳侧呈现（SIGLA-1483）：`receiveAccess` 的非「开」分支在这里统一渲染——未备份 ⇒ 换成备份屏，
// 元数据未读回 ⇒ 等，本机没有钱包 ⇒ 说明。收款屏与 Deposit 屏（交易页等入口直达）共用，任一入口都绕不过门。
import type { ReactNode } from "react";
import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { Redirect } from "expo-router";

import type { ReceiveAccess } from "@sigla/account";

import { LoadingPanel } from "../../ui";
import { useReceiveAccess } from "./useReceiveAccess";

/** 非「开」分支的呈现。 */
export function ReceiveGateFallback({
  access,
}: {
  readonly access: Exclude<ReceiveAccess, { kind: "open" }>;
}) {
  const { t } = useLingui();
  switch (access.kind) {
    case "pending":
      return <LoadingPanel />;
    case "backupRequired":
      // 硬门：未备份不展示任何收款地址，直接换成备份屏（返回不回到这里）。
      return (
        <Redirect
          href={{
            pathname: "/wallet/backup",
            params: { vaultId: access.vaultId, next: "receive" },
          }}
        />
      );
    case "walletMissing":
      return (
        <Text
          testID="receive-wallet-missing"
          className="font-normal px-6 py-16 text-center text-body text-muted-foreground"
        >
          {t`This wallet’s keys aren’t on this device, so deposits are unavailable here.`}
        </Text>
      );
  }
}

/** 门开才渲染 `children`（Deposit 屏用）。 */
export function ReceiveGate({ children }: { readonly children: ReactNode }) {
  const access = useReceiveAccess();
  if (access === null || access.kind === "open") return children;
  return <ReceiveGateFallback access={access} />;
}
