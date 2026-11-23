// 新建本地助记词钱包（ADR-0177，SIGLA-1483 · 原型场景 ①②③）：密钥金库原生生成 → 立即进备份选择；iCloud 备份开关开着时
// 秘密已静默排进上传队列，不进备份选择、直接回到来处（ADR-0183 决策 3，SIGLA-1551）。
// 不再起名（ADR-0181，SIGLA-1528）：钱包名由 wallet 自起「Wallet N」、账户名自起「Account 1」，改名在 Backup & recovery → 助记词详情 / 账户详情里原地改。
// 生成经账户切换命令（`accountSwitcher.createLocalWallet`，唯一编排点）：过闸、判满额之后才让金库生成；成功即入列成为
// 活跃账户，屏 `replace` 到备份屏（返回不再回到这里，免得重复生成）。设备无锁屏密码 ⇒ 金库零写入，本屏换成引导面。
// 建号后接一次原生确认完成 Sigla 登录（ADR-0362，不再有独立登录引导页）。
// 完成落点默认 dismissTo 账户列表（SIGLA-1567）；onboarding 等入口传 `returnTo=previous`，并透传到 backup。
import { useState } from "react";
import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import type { CreateLocalWalletOutcome } from "@sigla/account";
import { AccountSwitchError, classifyWalletError } from "@sigla/account/shell";

import { accountSwitcher } from "../../platform/auth/accountSwitch";
import { signInAfterAccountCreation } from "../../platform/users/signInAfterAccountCreation";
import { BottomActionBar, Button, FieldError, FormScrollView, Header, Screen } from "../../ui";
import { useReportAccountSwitchRejection } from "../portfolio/useReportAccountSwitchRejection";
import { DeviceNotSecureNotice } from "./DeviceNotSecureNotice";
import { leaveAfterAccountFlow } from "./leaveAfterAccountFlow";

type Rejection = Exclude<CreateLocalWalletOutcome, { outcome: "added" }>;

export function CreateWalletScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  const reportGateRejection = useReportAccountSwitchRejection();
  const [creating, setCreating] = useState(false);
  const [rejection, setRejection] = useState<Rejection | null>(null);
  const [failed, setFailed] = useState(false);
  const returnParams = returnTo === "previous" ? { returnTo: "previous" as const } : {};

  const create = () => {
    if (creating) return;
    setCreating(true);
    setFailed(false);
    accountSwitcher
      .createLocalWallet()
      .then(async (result) => {
        if (result.outcome === "added") {
          // 建号即登录（ADR-0362）：只等那一次原生确认换预授权；登录放后台、不挡导航，任何失败安静降级，Chats 门兜底
          await signInAfterAccountCreation(result.address, "confirm");
          // iCloud 开关开着：秘密已静默排进上传队列（ADR-0183 决策 3），不进备份选择；上传结果由根部同步件提示，
          // 收款等上传成功才解锁（硬门只认结果）
          if (result.backupQueued) leaveAfterAccountFlow(router, returnTo);
          else
            router.replace({
              pathname: "/wallet/backup",
              params: { vaultId: result.vaultId, ...returnParams },
            });
          return;
        }
        setRejection(result);
      })
      .catch((error: unknown) => {
        // 用户在系统认证面上取消：什么都没变，不打扰。
        if (classifyWalletError(error) === "userRejected") return;
        // 前置闸拒绝（在途写动作 / 切换中）走切换命令的统一报错；其余是金库失败。
        if (error instanceof AccountSwitchError) reportGateRejection(error);
        else setFailed(true);
      })
      .finally(() => setCreating(false));
  };

  if (rejection?.outcome === "rejected") {
    return (
      <Screen surface="plain">
        <Header title={t`Create wallet`} />
        <DeviceNotSecureNotice
          reason={rejection.reason}
          onRetry={() => {
            setRejection(null);
            create();
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen surface="plain" underHeader>
      <Header title={t`Create wallet`} />
      <FormScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-4 p-gutter"
      >
        <Text className="font-normal text-body leading-5 text-muted-foreground">
          {t`A new recovery phrase is generated and kept in this device’s secure storage. It never leaves the device, and Sigla can’t see or recover it.`}
        </Text>
        {rejection?.outcome === "limitReached" && (
          <FieldError testID="create-wallet-limit" size="lg">
            {t`Account limit reached. Remove an account to add another.`}
          </FieldError>
        )}
        {failed && (
          <FieldError testID="create-wallet-error" size="lg">
            {t`Couldn’t create the wallet. Try again.`}
          </FieldError>
        )}
      </FormScrollView>
      <BottomActionBar variant="stack">
        <Button
          loading={creating}
          testID="create-wallet-submit"
          variant="primary"
          size="large"
          full
          onPress={create}
        >
          {t`Create wallet`}
        </Button>
      </BottomActionBar>
    </Screen>
  );
}
