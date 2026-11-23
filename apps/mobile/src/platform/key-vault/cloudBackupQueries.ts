// 云备份落点与清单的 React 读口（SIGLA-1486 / ADR-0183）。非 HL 的原生读 ⇒ React Query；`staleTime` 走壳默认 0（回到屏即重读，
// 用户可能刚去系统设置里登录 iCloud / 删了备份）。清单只给恢复入口用（可能拉起云端授权面），后台核对走 `reconcileCloudBackups`。
import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";

import type { CloudBackupProvider } from "@sigla/wallet";

import { keyVault } from "./keyVault";
import { localWalletCommands } from "./localWallets";

export const cloudBackupQueryKeys = {
  availability: ["key-vault", "cloud-backup", "availability"] as const,
  listing: ["key-vault", "cloud-backup", "listing"] as const,
  plan: ["key-vault", "cloud-backup", "plan"] as const,
  cloudOnlyWallets: ["key-vault", "cloud-backup", "cloud-only-wallets"] as const,
};

export function useCloudBackupAvailability() {
  return useQuery({
    queryKey: cloudBackupQueryKeys.availability,
    queryFn: () => keyVault.cloudBackupAvailability(),
  });
}

/** 恢复入口的云端清单。业务拒绝（不可用 / 读不到）作为数据返回，壳按原因引导。 */
export function useCloudBackupListing() {
  return useQuery({
    queryKey: cloudBackupQueryKeys.listing,
    queryFn: () => localWalletCommands.listCloudBackups(),
    retry: false,
  });
}

/**
 * 云端有、本机没有的已备份钱包数（Add account 页「Restore from iCloud」的出现条件与副标题，SIGLA-2077）。
 * 读明文头、不拉起授权面；云不可用 / 读不到 ⇒ `0`（入口不出现，恢复仍可从备份恢复页进）。
 */
export function useCloudOnlyWalletCount(): number {
  const query = useQuery({
    queryKey: cloudBackupQueryKeys.cloudOnlyWallets,
    queryFn: () => localWalletCommands.countCloudOnlyWallets(),
    retry: false,
    gcTime: 0,
  });
  return query.data?.ok === true ? query.data.count : 0;
}

/**
 * 开开关的形态（设定新密码 / 加入云端既有备份）。每次进屏重读：用户可能刚在别的设备打开过、或在系统里删了备份。
 * `gcTime: 0`：形态随云端变，不留旧缓存让下一次进屏先闪出过期的框。
 */
export function useCloudBackupPlan() {
  return useQuery({
    queryKey: cloudBackupQueryKeys.plan,
    queryFn: () => localWalletCommands.cloudBackupPlan(),
    retry: false,
    gcTime: 0,
  });
}

/** 当前落点的用户可见名；还没读到 / 不可用时按 iCloud 叫（iOS 是主平台，文案不留空）。 */
export function useCloudProviderLabel(): string {
  const availability = useCloudBackupAvailability();
  return cloudProviderLabel(
    availability.data?.available === true ? availability.data.provider : "icloud",
  );
}

/** 落点的用户可见名。`debugSimulator` 只在 Debug 模拟器包出现。 */
export function cloudProviderLabel(provider: CloudBackupProvider): string {
  switch (provider) {
    case "icloud":
      return "iCloud";
    case "googleDrive":
      return "Google Drive";
    case "debugSimulator":
      return i18n._(msg`Simulator cloud (debug)`);
  }
}
