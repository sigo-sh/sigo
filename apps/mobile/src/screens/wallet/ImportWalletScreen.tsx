// 导入本地钱包（ADR-0177，SIGLA-1485 · 原型场景 ⑦）：页顶分段控件切助记词 / 私钥，`?kind=mnemonic | privateKey` 决定初始段（缺省助记词）。
// 助记词 / 私钥只在原生输入 view 里（`SecretInputView`：关联想 / 输入法学习、只留粘贴、截屏得空白），本屏只收「空 / 格式合法」
// 两个布尔；提交时 view 把输入交给原生暂存并清空，换回一次性句柄，再经账户切换命令（`importLocalWallet`，唯一编排点）导入。
// - 导入助记词 = 用户手里本就有这份助记词 ⇒ 视为已手抄，直接回账户列表（SIGLA-1567）；导入私钥 = 本机可能是唯一副本 ⇒ 立即进备份流程。
// - 地址已在列表 ⇒ 命令已切过去，提示「已在列表」。设备无锁屏 ⇒ 金库零写入，换成引导面。
// - onboarding 等入口传 `returnTo=previous` 仍 back，并透传到 backup。
import { useRef, useState } from "react";
import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import type { ImportLocalWalletOutcome } from "@sigla/account";
import { AccountSwitchError, classifyWalletError } from "@sigla/account/shell";
import { WALLET_NAME_MAX_LENGTH } from "@sigla/wallet/shell";

import { SecretInputView, type SecretInputViewHandle } from "../../../modules/sigla-key-vault/src";
import { accountSwitcher } from "../../platform/auth/accountSwitch";
import { notify } from "../../platform/feedback/feedback";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { signInAfterAccountCreation } from "../../platform/users/signInAfterAccountCreation";
import {
  BottomActionBar,
  Button,
  Field,
  FieldError,
  FormScrollView,
  Header,
  Screen,
  Segmented,
} from "../../ui";
import { useReportAccountSwitchRejection } from "../portfolio/useReportAccountSwitchRejection";
import { DeviceNotSecureNotice } from "./DeviceNotSecureNotice";
import { leaveAfterAccountFlow } from "./leaveAfterAccountFlow";

type ImportKind = "mnemonic" | "privateKey";
type Rejection =
  | { readonly outcome: "limitReached" }
  | {
      readonly outcome: "rejected";
      readonly reason: Exclude<
        Extract<ImportLocalWalletOutcome, { outcome: "rejected" }>["reason"],
        "invalidName"
      >;
    };

export function ImportWalletScreen() {
  const { kind: kindParam, returnTo } = useLocalSearchParams<{
    kind?: string;
    returnTo?: string;
  }>();
  const [kind, setKind] = useState<ImportKind>(
    kindParam === "privateKey" ? "privateKey" : "mnemonic",
  );
  const { t } = useLingui();
  const walletNameMaxLength = WALLET_NAME_MAX_LENGTH;
  const router = useRouter();
  const colors = useThemeColors();
  const reportGateRejection = useReportAccountSwitchRejection();
  const input = useRef<SecretInputViewHandle | null>(null);
  const [inputState, setInputState] = useState({ empty: true, valid: false });
  // 钱包名（仅助记词；导入私钥没有钱包名，账户自动命名「Imported Account N」）
  const [walletName, setWalletName] = useState("");
  const [importing, setImporting] = useState(false);
  const [rejection, setRejection] = useState<Rejection | null>(null);
  const [failed, setFailed] = useState(false);
  const mnemonic = kind === "mnemonic";
  const title = mnemonic ? t`Import recovery phrase` : t`Import private key`;
  const returnParams = returnTo === "previous" ? { returnTo: "previous" as const } : {};

  // 切段 = 换一个原生输入 view（`key={kind}` 重挂）：旧输入由原生侧随 view 销毁，JS 不经手秘密；本屏的派生态一并复位。
  const switchKind = (next: string) => {
    if (importing || next === kind) return;
    setKind(next === "privateKey" ? "privateKey" : "mnemonic");
    setInputState({ empty: true, valid: false });
    setFailed(false);
  };

  const submit = async () => {
    const field = input.current;
    if (field === null) return;
    // 交出后原生即清空输入框：这一次之后的失败都要重新输入，秘密不在本机多停留。
    const handle = await field.stage();
    const result = await accountSwitcher.importLocalWallet({
      kind,
      handle,
      ...(mnemonic && walletName.trim() !== "" ? { walletName } : {}),
    });
    if (result.outcome === "added") {
      // 建号即登录（ADR-0362）：只等那一次原生确认换预授权；登录放后台、不挡导航，任何失败安静降级，Chats 门兜底
      await signInAfterAccountCreation(result.address, "confirm");
      if (result.backupRequired) {
        router.replace({
          pathname: "/wallet/backup",
          params: { vaultId: result.vaultId, ...returnParams },
        });
      } else {
        leaveAfterAccountFlow(router, returnTo);
      }
      return;
    }
    if (result.outcome === "existing") {
      notify(t`This account is already on this device. Switched to it.`, "info");
      leaveAfterAccountFlow(router, returnTo);
      return;
    }
    // 输入框已卡 24 字、空白不传，`invalidName` 不会出现；当作通用失败，别把它喂给设备安全提示
    if (result.outcome === "rejected") {
      if (result.reason === "invalidName") setFailed(true);
      else setRejection({ outcome: "rejected", reason: result.reason });
      return;
    }
    setRejection(result);
  };

  const importWallet = () => {
    if (importing || !inputState.valid) return;
    setImporting(true);
    setFailed(false);
    submit()
      .catch((error: unknown) => {
        // 用户在系统认证面上取消：什么都没变，不打扰。
        if (classifyWalletError(error) === "userRejected") return;
        if (error instanceof AccountSwitchError) reportGateRejection(error);
        else setFailed(true);
      })
      .finally(() => setImporting(false));
  };

  if (rejection?.outcome === "rejected") {
    return (
      <Screen surface="plain">
        <Header title={title} />
        <DeviceNotSecureNotice reason={rejection.reason} onRetry={() => setRejection(null)} />
      </Screen>
    );
  }

  return (
    <Screen surface="plain" underHeader>
      <Header title={title} />
      <FormScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-4 p-gutter"
      >
        <Segmented
          accessibilityRole="tab"
          testID="import-wallet-kind"
          value={kind}
          onChange={switchKind}
          options={[
            { value: "mnemonic", label: t`Recovery phrase` },
            { value: "privateKey", label: t`Private key` },
          ]}
        />
        <Text className="font-normal text-body leading-5 text-muted-foreground">
          {mnemonic
            ? t`Enter or paste your 12 or 24-word recovery phrase, with a space between words. It stays in this device’s secure storage and never leaves the device.`
            : t`Enter or paste the 64-character private key. It stays in this device’s secure storage and never leaves the device.`}
        </Text>
        <SecretInputView
          key={kind}
          testID="import-wallet-secret"
          ref={input}
          kind={kind}
          placeholder={mnemonic ? t`Recovery phrase` : t`Private key`}
          textColor={colors.foreground}
          placeholderColor={colors.text3}
          surfaceColor={colors.fill2}
          revealLabel={t`Show what you typed`}
          concealLabel={t`Hide what you typed`}
          onInputState={(event) => setInputState(event.nativeEvent)}
          style={{ height: mnemonic ? 148 : 104 }}
        />
        {!inputState.empty && !inputState.valid && (
          <Text
            testID="import-wallet-invalid"
            className="font-normal text-body text-muted-foreground"
          >
            {mnemonic
              ? t`Not a valid recovery phrase yet. Check the spelling and order of each word.`
              : t`Not a valid private key yet. It should be 64 hexadecimal characters.`}
          </Text>
        )}
        {mnemonic && (
          <Field
            testID="import-wallet-name"
            label={t`Wallet name (optional)`}
            value={walletName}
            onChangeText={setWalletName}
            maxLength={walletNameMaxLength}
            mono={false}
            size="auth"
            returnKeyType="done"
            onSubmitEditing={importWallet}
          />
        )}
        {rejection?.outcome === "limitReached" && (
          <FieldError testID="import-wallet-limit" size="lg">
            {t`Account limit reached. Remove an account to add another.`}
          </FieldError>
        )}
        {failed && (
          <FieldError testID="import-wallet-error" size="lg">
            {t`Couldn’t import the wallet. Enter it again and retry.`}
          </FieldError>
        )}
      </FormScrollView>
      <BottomActionBar variant="stack">
        <Button
          loading={importing}
          testID="import-wallet-submit"
          variant="primary"
          size="large"
          full
          disabled={!inputState.valid}
          onPress={importWallet}
        >
          {t`Import`}
        </Button>
      </BottomActionBar>
    </Screen>
  );
}
