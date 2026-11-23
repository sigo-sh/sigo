// 账户页（设置重构 v2，SIGLA-2075，稿 `mobile-account`；前身账户详情屏 ADR-0173 决策 7 / SIGLA-1439）——单个账户唯一的一页：
// 头部身份 + 短地址复制 · Account mode / Fees · Access（链上能替它下单的全部 key，逐个可撤，见 `access/AccessGroup`）·
// 导出私钥 / 隐藏 / 移除。取代原先分散的 Bot 交易 / API wallets / Devices 三处入口。
// 从切换账户 sheet 的账户行 kebab 进
// （`?address=`，任一[已保存账户]，SIGLA-1438）；头部身份块直接弹切换 sheet，不再直达本屏（SIGLA-1442）。
// Blockie + 可编辑昵称（仅本机，清空回落默认显示名）+ 短地址复制（复制的是完整 checksum 地址）+
// Account mode（复用 AccountTypeSheet 现有流程）+
// 「从本设备移除」（非派生账户，ADR-0181 决策 3；确认走独立 transparentModal route）/「Hide account」（派生账户，
// ADR-0182 决策 4，SIGLA-1547；原位确认，见 `HideAccountButton`）。
// 非活跃账户只显示它自己的身份、昵称、「切换到此账户」与移除入口（Account mode / Fees / Access 是活跃账户的事）。
// 移除入口用「点按 + 确认框」而非隐藏的长按手势：确认框本身就是销毁动作的防误触闸，且对读屏可发现。
// 返回栏走屏内 Header，root native-stack 仅保留边缘侧滑返回。
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View, type ScrollViewInstance } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import type { SavedAccount } from "@sigla/account";
import { checksumAddress, shortenAddress, type Address } from "@sigla/shared-kernel";

import { useAuthedWalletIdentity, useAuthGateBranch } from "../../../platform/auth/AuthGate";
import { deriveWalletDisplayName } from "../../../platform/auth/loginIdentity";
import { useSavedAccounts } from "../../../platform/auth/useActiveSavedAccount";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  Header,
  Icon,
  LoadingPanel,
  Screen,
  SettingsGroup,
  SettingsRow,
  useCopy,
  useSheet,
} from "../../../ui";
import { AccessGroup } from "./access/AccessGroup";
import { parseAccountAddressParam } from "./accountAddressParam";
import { AccountIdentity } from "./AccountIdentity";
import { AccountKeyRows } from "./AccountKeyRows";
import { HideAccountButton } from "./HideAccountButton";
import { AccountTypeSheet } from "./preferences/AccountTypeSheet";
import { useCurrentAccountTypeLabel } from "./preferences/useCurrentAccountTypeLabel";
import { SwitchToAccountButton } from "./SwitchToAccountButton";

export function AccountDetailScreen() {
  const params = useLocalSearchParams<{ address?: string | string[] }>();
  const requested = parseAccountAddressParam(params.address);
  const { accounts, activeAddress } = useSavedAccounts();
  const requestedAccount =
    requested === undefined
      ? undefined
      : accounts.find((account) => account.address.toLowerCase() === requested.toLowerCase());
  // 非活跃账户：只看它自己的身份 + 移除入口。
  const isOther =
    requested !== undefined && requested.toLowerCase() !== activeAddress?.toLowerCase();
  if (isOther) return <SavedAccountDetail account={requestedAccount} />;
  return <ActiveAccountDetail account={accounts.find((a) => a.address === activeAddress)} />;
}

function ActiveAccountDetail({ account }: { readonly account: SavedAccount | undefined }) {
  const branch = useAuthGateBranch();
  const authedIdentity = useAuthedWalletIdentity();
  const router = useRouter();
  const { i18n, t } = useLingui();

  // 移除后 read-identity 转 unauthenticated → 兜底退回（确认 route 已 dismissAll，此为安全网）。
  useEffect(() => {
    if (branch.kind === "guest") router.back();
  }, [branch.kind, router]);

  if (branch.kind !== "authed" || authedIdentity === undefined) {
    return <DetailLoading />;
  }

  const { address } = branch;

  return (
    <DetailShell>
      {({ onHideConfirmOpen }) => (
        <>
          <AccountIdentity
            address={address}
            account={account}
            displayName={deriveWalletDisplayName(i18n, { nickname: account?.nickname }, address)}
            defaultName={deriveWalletDisplayName(i18n, {}, address)}
          />

          <AddressCopyLine address={address} />

          <View className="mt-6 gap-6">
            <SettingsGroup>
              <AccountModeRow />
              <SettingsRow
                testID="account-detail-fees-row"
                label={t`Fees`}
                chevron
                onPress={() => router.push("/fees")}
              />
            </SettingsGroup>
            <AccessGroup wallet={address} />
          </View>

          <AccountKeyRows account={account} />

          <HideAccountButton account={account} onConfirmOpen={onHideConfirmOpen} />

          <RemoveAccountButton address={address} account={account} />
        </>
      )}
    </DetailShell>
  );
}

/**
 * 非活跃的已保存账户：它自己的身份 + 昵称 +「切换到此账户」（mobile 已不支持的来源不给）+ 移除入口。
 * 条目被移除（确认 route 已 dismissAll）⇒ 兜底退回。
 */
function SavedAccountDetail({ account }: { readonly account: SavedAccount | undefined }) {
  const router = useRouter();
  const { i18n } = useLingui();

  useEffect(() => {
    if (account === undefined) router.back();
  }, [account, router]);

  if (account === undefined) return <DetailLoading />;

  return (
    <DetailShell>
      {({ onHideConfirmOpen }) => (
        <>
          <AccountIdentity
            address={account.address}
            account={account}
            displayName={deriveWalletDisplayName(
              i18n,
              { nickname: account.nickname },
              account.address,
            )}
            defaultName={deriveWalletDisplayName(i18n, {}, account.address)}
          />

          <AddressCopyLine address={account.address} />

          <SwitchToAccountButton address={account.address} />

          <AccountKeyRows account={account} />

          <HideAccountButton account={account} onConfirmOpen={onHideConfirmOpen} />

          <RemoveAccountButton address={account.address} account={account} />
        </>
      )}
    </DetailShell>
  );
}

function DetailShell({
  children,
}: {
  readonly children: (api: { readonly onHideConfirmOpen: () => void }) => ReactNode;
}) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  // 确认面 onLayout → 只 bump state；滚屏放 layout effect，避免 render prop 把读 ref 的回调交下去。
  const [hideConfirmScroll, setHideConfirmScroll] = useState(0);
  useLayoutEffect(() => {
    if (hideConfirmScroll === 0) return;
    scrollRef.current?.scrollToEnd?.({ animated: true });
  }, [hideConfirmScroll]);
  return (
    <Screen surface="grouped" underHeader>
      <Header border={false} />
      <ScrollView
        ref={scrollRef}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="px-gutter pb-8 pt-2"
        keyboardShouldPersistTaps="handled"
      >
        {children({ onHideConfirmOpen: () => setHideConfirmScroll((n) => n + 1) })}
      </ScrollView>
    </Screen>
  );
}

function DetailLoading() {
  return (
    <Screen surface="grouped">
      <Header border={false} />
      <LoadingPanel fill />
    </Screen>
  );
}

/** 短地址 + 复制（稿）：显示 `0x7fea…d824`，复制的是完整 EIP-55 checksum 地址；复制后图标转勾号。 */
function AddressCopyLine({ address }: { readonly address: Address }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const { copy, isCopied } = useCopy();
  const value = checksumAddress(address);
  const copied = isCopied(value);
  return (
    <Pressable
      testID="account-detail-copy-address"
      accessibilityRole="button"
      accessibilityLabel={copied ? t`Address copied` : t`Copy address`}
      hitSlop={10}
      onPress={() => copy(value)}
      className="-mt-2 flex-row items-center gap-1.5 self-center"
    >
      <Text className={`font-mono text-body ${copied ? "text-primary" : "text-text-3"}`}>
        {shortenAddress(address)}
      </Text>
      <Icon
        name={copied ? "checkmark" : "copy-outline"}
        size={14}
        color={copied ? colors.primary : colors.text3}
      />
    </Pressable>
  );
}

/**
 * Account mode：复用 Preferences 同一个 AccountTypeSheet（`userSetAbstraction` 流程原样，行为不变），
 * 右侧显示当前权威模式（未回来前不猜，留空）。只对活跃账户出现——切模式是该账户 master 亲签的动作。
 */
function AccountModeRow() {
  const { t } = useLingui();
  const accountTypeLabel = useCurrentAccountTypeLabel();
  const accountTypeSheet = useSheet();
  return (
    <>
      <SettingsRow
        testID="account-detail-account-mode"
        label={t`Account mode`}
        value={accountTypeLabel ?? ""}
        chevron
        last={false}
        onPress={() => void accountTypeSheet.present()}
      />
      <AccountTypeSheet controller={accountTypeSheet} />
    </>
  );
}

/**
 * 移除入口（ADR-0181 决策 3，SIGLA-1529）：
 * - 助记词派生账户（`localSeed`）没有入口——只随助记词整组删，同一位置换成「Hide account」（`HideAccountButton`），命令层同样拒绝；
 * - 非派生账户「Remove from this device」；
 * - 导入私钥账户的地址就是整个本地钱包（SIGLA-1485）：同一入口进带前置备份检查的删除屏（确认 → 手抄抽查 → user presence），
 *   其余进移除确认 route（原生 transparentModal 居中对话框，见该 route 文件头）；
 * - 移除会使列表为空（只剩这一个账户）⇒ 禁用并提示先添加另一个账户。
 */
function RemoveAccountButton({
  address,
  account,
}: {
  readonly address: string;
  readonly account: SavedAccount | undefined;
}) {
  const router = useRouter();
  const { t } = useLingui();
  const { accounts } = useSavedAccounts();
  if (account?.source.kind === "localSeed") return null;
  const importedKey = account?.source.kind === "importedKey" ? account.source : undefined;
  const isLast = accounts.length <= 1;
  const label = t`Remove account`;
  const onRemove = () =>
    importedKey === undefined
      ? router.push({ pathname: "/account-remove-confirm", params: { address } })
      : router.push({ pathname: "/wallet/delete", params: { vaultId: importedKey.vaultId } });
  return (
    <View className="mt-6">
      <SettingsGroup footer={t`Removes it from this device. Your funds stay on Hyperliquid.`}>
        <SettingsRow
          testID="account-detail-remove"
          label={label}
          destructive
          accessibilityRole="button"
          accessibilityState={{ disabled: isLast }}
          {...(isLast ? {} : { onPress: onRemove })}
        />
      </SettingsGroup>
      {isLast && (
        <Text
          testID="account-detail-remove-last"
          className="font-normal mt-2.5 text-center text-label text-text-3"
        >
          {t`Add another account first.`}
        </Text>
      )}
    </View>
  );
}
