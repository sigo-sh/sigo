// 云备份清单核对的根部常驻件（SIGLA-1486）：App 每回到前台核对一次云端清单，记着有云备份、清单里却没有的钱包回退备份状态
// （`cloudBackupLost`，可能让收款硬门重新关上），并提示一次。核对不拉起任何授权面；读不到（离线 / 没登录 iCloud /
// Android 缺授权）什么都不回退——读不到不等于没有。没有任何本地钱包记着云备份时不读云端。
import { useEffect } from "react";
import { useLingui } from "@lingui/react/macro";

import { hasCloudBackedWallet } from "@sigla/wallet/shell";

import { notify } from "../feedback/feedback";
import { useIsAppActive } from "../navigation/appForeground";
import { reconcileCloudBackups, useLocalWallets } from "./localWallets";

export function CloudBackupReconciler() {
  const { t } = useLingui();
  const active = useIsAppActive();
  const wallets = useLocalWallets();
  const watching = hasCloudBackedWallet(wallets);

  // 同步外部系统（云端清单）：回到前台 / 出现需要核对的钱包时跑一次。
  useEffect(() => {
    if (!active || !watching) return;
    void reconcileCloudBackups().then((lost) => {
      if (lost.length === 0) return;
      notify(
        t`Your cloud backup was not found. Your wallet’s backup status has been updated — back it up again.`,
        "warning",
      );
    });
  }, [active, watching, t]);

  return null;
}
