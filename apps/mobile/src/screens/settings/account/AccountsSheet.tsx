// 账户 sheet（ADR-0286 §3-1 2026-11-20 第三次修订；取代原全屏 Accounts 页 SIGLA-1527 / SIGLA-1546 / ADR-0182 决策 3）——
// 账户切换与管理的唯一入口，对齐 X：抽屉 ⋯、Settings 身份卡、个人页顶栏账户名都弹这同一只 sheet。
//
// 版式：平铺账户列表（无助记词组头；行上标来源类型，当前打勾）→ 底部唯一入口「Add account」。点行即切换，
// 行尾 ⋮ 进账户详情（改名 / 导出 / 隐藏 / 删除）。账户多过 `SEARCH_THRESHOLD` 才出搜索框（名字或地址），sheet 升到
// large 档，免得过滤时高度跳动。不显示余额。隐藏账户不进列表（ADR-0182 决策 4，SIGLA-1547），但仍占已保存账户上限。
//
// 切换前置闸（SIGLA-1437，裁决归切换命令 `gate()`，这里只呈现）：有在途写动作 ⇒ 行与添加入口不可点并说明原因；
// 有本机活跃 Chase ⇒ 本 sheet 关闭完成后先拉「将停止 N 个 Chase」确认 sheet，取消即什么都不动。
//
// 🔒 body 纯视觉（ADR-0063）：选择只交出出口值，切换 / 导航由 `useAccountsSheet` 在原生关闭完成后执行——
// Chase 确认 sheet 在本 sheet 离场之后才呈现，切换命令收起账户面（`dismissAllSheets`）时也不会撞上本 sheet。
import { useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { Href } from "expo-router";

import type { SavedAccount } from "@sigla/account";
import { SAVED_ACCOUNT_RULES, visibleSavedAccounts } from "@sigla/account/shell";
import type { Address } from "@sigla/shared-kernel";

import { useAccountSwitchGate, useAccountSwitchState } from "../../../platform/auth/accountSwitch";
import { useSavedAccounts } from "../../../platform/auth/useActiveSavedAccount";
import { hapticSelection } from "../../../platform/haptics/haptics";
import {
  Button,
  Callout,
  EmptyState,
  SearchField,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  useSheet,
} from "../../../ui";
import { returnToChatsHome } from "../../navigation/returnToChatsHome";
import { AccountRow } from "./AccountRow";
import { StopChaseSheet } from "./StopChaseSheet";
import { useAccountDisplayName } from "./useAccountDisplayName";
import { useAccountSwitchRequest } from "./useAccountSwitchRequest";

/** 账户多过这个数才出搜索框：大多数人 1–3 个账户，常驻搜索框只是噪音（上限 50）。 */
export const SEARCH_THRESHOLD = 6;

/** 账户 sheet 的出口：在原生关闭完成后据此切换 / 导航。 */
export type AccountsSheetExit =
  | { readonly kind: "switch"; readonly account: SavedAccount }
  | { readonly kind: "add" }
  | { readonly kind: "details"; readonly address: Address };

export function AccountsSheetBody({
  onExit,
  onClose,
}: {
  readonly onExit: (exit: AccountsSheetExit) => void;
  readonly onClose: () => void;
}) {
  const { i18n, t } = useLingui();
  const { height } = useWindowDimensions();
  const { accounts, activeAddress } = useSavedAccounts();
  const switchState = useAccountSwitchState();
  const switchingTo = switchState.phase === "switching" ? switchState.to : undefined;
  const isSwitching = switchState.phase === "switching";
  // body 只读闸来呈现（置灰 / 说明），请求归持有者。
  const gate = useAccountSwitchGate();
  const blocked = gate.kind === "blocked";
  const { limit } = SAVED_ACCOUNT_RULES;
  const atLimit = accounts.length >= limit;
  const [query, setQuery] = useState("");
  const insets = useSafeAreaInsets();

  const displayNameOf = useAccountDisplayName();
  const visible = visibleSavedAccounts(accounts);
  const searchable = visible.length > SEARCH_THRESHOLD;
  const needle = searchable ? query.trim().toLowerCase() : "";
  const rows =
    needle === ""
      ? visible
      : visible.filter(
          (account) =>
            displayNameOf(account).toLowerCase().includes(needle) ||
            account.address.toLowerCase().includes(needle),
        );
  const noMatch = rows.length === 0 && needle !== "";

  return (
    <View testID="accounts-sheet" className={searchable ? "flex-1" : undefined}>
      <SheetHeader title={t`Accounts`} />
      <SheetScrollView
        underHeader
        style={searchable ? { flex: 1 } : { maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[10px] px-gutter pb-2"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {searchable && (
          <SearchField
            testID="accounts-search"
            clearTestID="accounts-search-clear"
            value={query}
            onChangeText={setQuery}
            placeholder={t`Search name or address`}
          />
        )}
        {blocked && (
          <Callout testID="accounts-blocked" tone="warning" alert>
            {t`An order or other action is still being submitted. Switch accounts once it finishes.`}
          </Callout>
        )}
        {noMatch && (
          <EmptyState
            testID="accounts-empty"
            icon="search-outline"
            text={i18n._(
              msg({
                message: `No accounts match “${ph({ query: query.trim() })}”`,
                comment: "Empty state of the Accounts search when nothing matches.",
              }),
            )}
          />
        )}
        {rows.map((account) => (
          <AccountRow
            key={account.address}
            account={account}
            displayName={displayNameOf(account)}
            isActive={account.address === activeAddress && !isSwitching}
            isPending={account.address === switchingTo}
            isDisabled={isSwitching || blocked}
            onPress={() =>
              account.address === activeAddress ? onClose() : onExit({ kind: "switch", account })
            }
            onOpenDetails={() => onExit({ kind: "details", address: account.address })}
          />
        ))}
      </SheetScrollView>
      <View
        className="gap-2 px-gutter pb-2 pt-3"
        // large 档 sheet 铺到屏底，`Sheet` 不补底边（content 档才补 8pt），底栏自己让出 Home 条安全区，否则按钮被圆角裁掉。
        style={searchable ? { paddingBottom: Math.max(insets.bottom, 8) } : undefined}
      >
        <Button
          testID="accounts-add-account"
          size="large"
          variant="secondary"
          full
          disabled={atLimit || isSwitching || blocked}
          onPress={() => onExit({ kind: "add" })}
        >
          {t`Add account`}
        </Button>
        {atLimit && (
          <Text className="font-normal text-center text-label text-text-3">
            {i18n._(
              msg({
                message: `You can save up to ${ph({ limit })} accounts on this device. Remove one to add another.`,
                comment:
                  "Shown under the disabled Add account button when the saved-account list is full.",
              }),
            )}
          </Text>
        )}
      </View>
    </View>
  );
}

/**
 * 账户 sheet 的持有者接线：`open()` 弹 sheet，结局在原生关闭完成后落——切换走前置闸（`useAccountSwitchRequest`），
 * 添加 / 详情经 `navigate` 推页（抽屉传的是「推完再归位」的 push）。持有者渲染 `<AccountsSheetHost controls={…} />`。
 * 切换成功给一次 selection 触感（触觉白名单：非交易写「切换账户成功」），然后关抽屉回到 Chats 根。
 * 已是活跃账户不算切换成功。
 */
export function useAccountsSheet({ navigate }: { readonly navigate: (href: Href) => void }) {
  const sheet = useSheet<AccountsSheetExit>();
  const { gate, request, stopChaseSheet } = useAccountSwitchRequest({
    // 一次用户动作只震一次（触觉白名单铁律 2）。sheet 与 Chase 确认此刻都已离场。
    onSwitched: (outcome) => {
      if (outcome !== "switched") return;
      hapticSelection();
      returnToChatsHome();
    },
    onAdd: () => navigate("/wallet/add"),
  });

  const open = async () => {
    const outcome = await sheet.present();
    if (outcome.status !== "confirmed") return;
    const exit = outcome.value;
    if (exit.kind === "details") {
      navigate({ pathname: "/account-detail", params: { address: exit.address } });
      return;
    }
    void request(exit);
  };

  const searchable = visibleSavedAccounts(useSavedAccounts().accounts).length > SEARCH_THRESHOLD;
  return { open, gate, sheet, stopChaseSheet, searchable };
}

export type AccountsSheetControls = ReturnType<typeof useAccountsSheet>;

export function AccountsSheetHost({ controls }: { readonly controls: AccountsSheetControls }) {
  const { sheet, stopChaseSheet, gate, searchable } = controls;
  return (
    <>
      <Sheet
        controller={sheet}
        testID="accounts-native-sheet"
        size={searchable ? "large" : "content"}
      >
        <AccountsSheetBody onExit={sheet.confirm} onClose={sheet.cancel} />
      </Sheet>
      <StopChaseSheet
        controller={stopChaseSheet}
        chaseCount={gate.kind === "confirmStopChase" ? gate.chaseCount : 0}
      />
    </>
  );
}
