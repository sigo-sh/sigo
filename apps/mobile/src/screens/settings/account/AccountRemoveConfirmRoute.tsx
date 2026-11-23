// 「从本设备移除此账户」确认 overlay 路由（ADR-0173 决策 6，SIGLA-1438；ADR-0181 决策 3 收窄）——只服务非派生、非导入私钥账户
// （社交 / 外部 / 关联桌面）；派生账户随钱包删、导入私钥走删除钱包屏。
// 原生 transparentModal route 而非 bottom sheet：confirm 类用居中对话框（destructive 确认的平台惯例）；原生 modal
// route 由 UINavigationController 呈现，构造上盖在所有 native-stack 屏之上。
// 注册在 root _layout（presentation:"transparentModal"）。
//
// 删除 = 本机遗忘（编排归账户切换命令 `remove`）：结束本机会话、删本机 agent key、移出列表；删活跃账户则落到
// 最近使用的另一个；最后一个账户不可移除（命令层 `lastAccount` 拒绝，入口同步禁用）。**不在链上撤销 agent**。会动到活跃会话的删除过切换前置闸：
// 在途写动作 ⇒ 确认键置灰并说明；本机活跃 Chase ⇒ 文案说明将一并停止，确认即停。
// 移除账户不改变 Bot 的所有者状态（SIGLA-1664）：可签账户另提示一句 Bot 仍在云端运行、去 Bot 设置停用或删除。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { AccountSwitchError, classifyWalletError } from "@sigla/account/shell";
import { shortenAddress } from "@sigla/shared-kernel";

import { accountSwitcher, useAccountRemovalGate } from "../../../platform/auth/accountSwitch";
import { useSavedAccounts } from "../../../platform/auth/useActiveSavedAccount";
import { notify } from "../../../platform/feedback/feedback";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Blockie, Button, Card, IconHero } from "../../../ui";
import { parseAccountAddressParam } from "./accountAddressParam";

export function AccountRemoveConfirmRoute() {
  const colors = useThemeColors();
  const { t } = useLingui();
  const router = useRouter();
  const params = useLocalSearchParams<{ address?: string | string[] }>();
  const address = parseAccountAddressParam(params.address);
  const gate = useAccountRemovalGate(address);
  const { accounts } = useSavedAccounts();
  const sourceKind = accounts.find(
    (account) => account.address.toLowerCase() === address?.toLowerCase(),
  )?.source.kind;
  // 派生账户随钱包删、导入私钥走删除钱包屏：深链 / 过期路由直达这里时同样不给确认（命令层也会拒绝）。
  const notRemovableHere = sourceKind === "localSeed" || sourceKind === "importedKey";
  const isLast = accounts.length <= 1;
  const blocked = gate.kind === "blocked";
  // 只提交一次：连点第二下时账户已不在列表，会报一个假的「移除失败」。
  const [submitted, setSubmitted] = useState(false);

  const cancel = () => router.back();
  const confirm = () => {
    if (address === undefined || submitted || isLast || notRemovableHere) return;
    setSubmitted(true);
    accountSwitcher
      .remove(address, { stopChaseSessions: gate.kind === "confirmStopChase" })
      .catch((error: unknown) => {
        // 已经不在列表（别处先删了）= 目的已达成；用户在系统认证面上取消 = 什么都没变。
        if (error instanceof AccountSwitchError && error.reason === "unknownAccount") return;
        if (classifyWalletError(error) === "userRejected") return;
        // 入口已禁用，这里兜并发（别处刚把另一个账户删了）：说清原因而不是泛泛的失败。
        if (error instanceof AccountSwitchError && error.reason === "lastAccount") {
          notify(t`Add another account first.`, "error");
          return;
        }
        notify(
          error instanceof AggregateError
            ? t`Account removed, but some of its data on this device couldn’t be cleared.`
            : t`Couldn’t remove this account. Try again.`,
          "error",
        );
      });
    // 弹掉 confirm + account-detail 回到 tabs：删活跃账户时读身份随即转骨架、再落到下一个账户（或未登录）。
    router.dismissAll();
  };

  return (
    <View className="flex-1 justify-center px-6" style={{ backgroundColor: colors.scrim }}>
      {/* scrim：点击空白处取消（铺满、置于卡片之下）。 */}
      <Pressable
        onPress={cancel}
        style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
      />
      <Card pad="xl" radius="sheet">
        <View className="items-center pt-1">
          <IconHero
            icon="trash-outline"
            tone="short"
            title={t`Remove this account from this device?`}
            meta={
              <View className="flex-row items-center gap-2 rounded-md bg-fill-2 px-3 py-2.5">
                <Blockie address={address ?? ""} size={22} />
                <Text className="text-body font-semibold tabular-nums text-foreground">
                  {address === undefined ? "—" : shortenAddress(address)}
                </Text>
              </View>
            }
          >
            {t`Sigla will forget this account on this device and delete its local trading key. Your assets stay where they are, and the account’s trading permission on Hyperliquid is not revoked. You can add it again at any time.`}
          </IconHero>
          {gate.kind === "confirmStopChase" && (
            <Text
              testID="account-remove-chase-notice"
              className="font-normal mt-2.5 text-center text-body leading-[19px] text-warning"
            >
              <Plural
                value={gate.chaseCount}
                one="This also stops # running Chase order on this device."
                other="This also stops # running Chase orders on this device."
              />
            </Text>
          )}
          {sourceKind !== undefined && (
            <Text
              testID="account-remove-bot-notice"
              className="font-normal mt-2.5 text-center text-body leading-[19px] text-text-3"
            >
              {t`Bot keeps running in the cloud. You can stop it or delete its data in Bot settings.`}
            </Text>
          )}
          {isLast && (
            <Text
              testID="account-remove-last"
              className="font-normal mt-2.5 text-center text-body leading-[19px] text-warning"
            >
              {t`Add another account first.`}
            </Text>
          )}
          {blocked && (
            <Text
              testID="account-remove-blocked"
              accessibilityRole="alert"
              className="font-normal mt-2.5 text-center text-body leading-[19px] text-warning"
            >
              {t`An order or other action is still being submitted. Remove the account once it finishes.`}
            </Text>
          )}
        </View>
        <View className="mt-5 flex-row gap-2.5">
          <Button variant="secondary" size="large" full style={{ flex: 1 }} onPress={cancel}>
            {t`Cancel`}
          </Button>
          <Button
            testID="account-remove-confirm"
            variant="sell"
            size="large"
            full
            style={{ flex: 1 }}
            disabled={address === undefined || blocked || submitted || isLast || notRemovableHere}
            onPress={confirm}
          >
            {t`Remove`}
          </Button>
        </View>
      </Card>
    </View>
  );
}
