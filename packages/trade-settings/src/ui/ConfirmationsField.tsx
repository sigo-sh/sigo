/**
 * 二次确认设置——下单 / 市价平仓 / 反手 三个确认开关 + Close All 长按提交（「设置」tab）。
 *
 * 与下单流各弹窗「不再提示 / 不再提醒」勾选同源（同一 store 值，天然双向同步）。
 * 注：平仓/反手 store 存「是否 skip」，开关以「是否确认」呈现 → UI 取反（checked = !skip）。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import {
  setHoldToCloseAll,
  setSkipMarketCloseConfirm,
  setSkipReverseConfirm,
  tradeSettingsStore,
  useConfirmBeforeOrder,
  useHoldToCloseAll,
  useSkipMarketCloseConfirm,
  useSkipReverseConfirm,
} from "../store/tradeSettingsStore";
import { SettingsList, SettingsSection } from "./SettingsSection";
import { SettingToggleRow } from "./SettingToggleRow";

export function ConfirmationsField(): JSX.Element {
  const confirmBeforeOrder = useConfirmBeforeOrder();
  const skipMarketClose = useSkipMarketCloseConfirm();
  const skipReverse = useSkipReverseConfirm();
  const holdToCloseAll = useHoldToCloseAll();

  // 行内只说动作（确认语义由分组「二次确认」承载）；平仓/反手 store 存 skip，开关取反呈现。
  return (
    <SettingsSection title={<Trans>Confirmations</Trans>}>
      <SettingsList>
        <SettingToggleRow
          label={<Trans>Order confirmation</Trans>}
          checked={confirmBeforeOrder}
          onCheckedChange={(checked) =>
            tradeSettingsStore.getState().set("confirmBeforeOrder", checked)
          }
        />
        <SettingToggleRow
          label={<Trans>Market close</Trans>}
          checked={!skipMarketClose}
          onCheckedChange={(checked) => setSkipMarketCloseConfirm(!checked)}
        />
        <SettingToggleRow
          label={<Trans>Reverse position</Trans>}
          checked={!skipReverse}
          onCheckedChange={(checked) => setSkipReverseConfirm(!checked)}
        />
        {/* SIGLA-1027：Close All 确认键改长按提交（防误触），正向值无需取反。 */}
        <SettingToggleRow
          label={<Trans>Hold to close all positions</Trans>}
          checked={holdToCloseAll}
          onCheckedChange={setHoldToCloseAll}
        />
      </SettingsList>
    </SettingsSection>
  );
}
