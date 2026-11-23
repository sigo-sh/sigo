// 交易设置面 sheet 容器（SIGLA-522）—— 唯一职责：把共享 `@sigla/trade-settings` 的读写接到纯视觉 body 上。
// 零新建 store / schema / storage key：`orderEntryMode` / `maxSlippageBps` / `transactionDelayProtection` / `displayVerboseErrors` /
// `skipMarketCloseConfirm` / `skipReverseConfirm` / `holdToCloseAll` 都已住在双壳共享 store，
// Mobile 的 AsyncStorage adapter 与 boot hydration 门早已就位（src/platform/trade-settings/）。
// 改上述偏好不触发任何签名或提交。唯一例外是 Spot Dusting（SIGLA-1023）：它是 HL 账户级**服务端**设置，
// 值从 `@sigla/spot` 读、切换发 agent 签名的 `spotUser.toggleSpotDusting`；未连接钱包时不渲染该段。
// toast 盖在 sheet 上立即发布（`whileSheetOpen: "show"`）——切完 sheet 仍开着，延后到关 sheet 才报就失去对应关系。
//
// 🔒 **skip → confirm 的取反只此一处**（SIGLA-527）：store 存的是「跳过确认吗」，设置面按 web 同款
// 正向语义「确认开着吗」呈现，故 `checked = !skip`、写回 `set(!on)`。取反散到 body 或各 sheet 里，
// 就会出现「同一个值两处呈现相反」这类只能靠肉眼发现的偏差。
import { useLingui } from "@lingui/react/macro";

import { useMasterAddress } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";
import { useSpotDusting } from "@sigla/spot";
import {
  setConfirmBeforeOrder,
  setDisplayVerboseErrors,
  setHoldToCloseAll,
  setMaxSlippageBps,
  setOrderEntryMode,
  setSkipMarketCloseConfirm,
  setSkipReverseConfirm,
  setTransactionDelayProtection,
  useConfirmBeforeOrder,
  useDisplayVerboseErrors,
  useHoldToCloseAll,
  useMaxSlippageBps,
  useOrderEntryMode,
  useSkipMarketCloseConfirm,
  useSkipReverseConfirm,
  useTransactionDelayProtection,
} from "@sigla/trade-settings";
import { formatReject } from "@sigla/trading-kernel/headless";

import { notify } from "../../platform/feedback/feedback";
import { hapticError, hapticSuccess } from "../../platform/haptics/haptics";
import { TradeSettingsSheetView, type SpotDustingSetting } from "./TradeSettingsSheetView";

export function TradeSettingsSheet() {
  const spotDusting = useSpotDustingSetting(useMasterAddress());
  const orderEntryMode = useOrderEntryMode();
  const maxSlippageBps = useMaxSlippageBps();
  const confirmBeforeOrder = useConfirmBeforeOrder();
  const skipMarketCloseConfirm = useSkipMarketCloseConfirm();
  const skipReverseConfirm = useSkipReverseConfirm();
  const holdToCloseAll = useHoldToCloseAll();
  const transactionDelayProtection = useTransactionDelayProtection();
  const displayVerboseErrors = useDisplayVerboseErrors();
  return (
    <TradeSettingsSheetView
      orderEntryMode={orderEntryMode}
      onSelectOrderEntryMode={setOrderEntryMode}
      confirmBeforeOrder={confirmBeforeOrder}
      onChangeConfirmBeforeOrder={setConfirmBeforeOrder}
      confirmMarketClose={!skipMarketCloseConfirm}
      onChangeConfirmMarketClose={(on) => {
        setSkipMarketCloseConfirm(!on);
      }}
      confirmReverse={!skipReverseConfirm}
      onChangeConfirmReverse={(on) => {
        setSkipReverseConfirm(!on);
      }}
      holdToCloseAll={holdToCloseAll}
      onChangeHoldToCloseAll={setHoldToCloseAll}
      maxSlippageBps={maxSlippageBps}
      onCommitMaxSlippageBps={setMaxSlippageBps}
      transactionDelayProtection={transactionDelayProtection}
      onChangeTransactionDelayProtection={setTransactionDelayProtection}
      displayVerboseErrors={displayVerboseErrors}
      onChangeDisplayVerboseErrors={setDisplayVerboseErrors}
      spotDusting={spotDusting}
    />
  );
}

function useSpotDustingSetting(address: Address | undefined): SpotDustingSetting | undefined {
  const { i18n, t } = useLingui();
  const dusting = useSpotDusting(address);
  if (address === undefined) return undefined;
  const enabled = dusting.enabled ?? false;

  const onChange = (next: boolean): void => {
    dusting
      .actionFor(next)
      .run()
      .then(
        (outcome) => {
          // 门挡下（差授权）时 action 已拉起 Enable Trading 流程，这里不再叠 toast。
          if (!outcome.ran) return;
          notify(next ? t`Enabled auto-convert dust` : t`Disabled auto-convert dust`, "success", {
            whileSheetOpen: "show",
          });
          hapticSuccess();
        },
        (error: unknown) => {
          const raw = error instanceof Error ? error.message : "";
          const detail = raw === "" ? "" : formatReject(raw, i18n).trim();
          notify(detail === "" ? t`Couldn't update auto-convert dust` : detail, "error", {
            whileSheetOpen: "show",
          });
          hapticError();
        },
      );
  };

  return { enabled, disabled: dusting.disabled, onChange };
}
