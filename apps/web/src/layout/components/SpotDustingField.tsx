/**
 * 交易设置抽屉的 Trading 段：Spot Dusting 开关（SIGLA-1023）。协议与落点对齐官方齿轮 → Trading →
 * Spot Dusting；面向用户的标题 / 说明用白话（官方仍写 Spot Dusting、无副标题）。
 *
 * 账户级**服务端**设置：值读 HL（`@sigla/spot` 的 `useSpotDusting`），切换发 agent 签名的
 * `spotUser.toggleSpotDusting`，不落本机存储；故经 `TradeSettingsTrigger` 的 `accountSettings` 注入，
 * 而非住进 `@sigla/trade-settings` 的偏好 store。未连接钱包时整段不出现（无账户可读）。
 * 失败透出清洗后的 HL 原因，开关由 hook 回落到服务端值。
 */
import type { JSX } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";

import { useMasterAddress } from "@sigla/account";
import type { Address } from "@sigla/shared-kernel";
import { useSpotDusting } from "@sigla/spot";
import { SettingsList, SettingsSection, SettingToggleRow } from "@sigla/trade-settings/web";
import { formatWriteError } from "@sigla/trading-kernel/headless";

import { runWithWriteFeedback } from "@/account/components/account-activity/writeFeedback";

export function SpotDustingField(): JSX.Element | null {
  const address = useMasterAddress();
  return address === undefined ? null : <SpotDustingSection address={address} />;
}

function SpotDustingSection({ address }: { readonly address: Address }): JSX.Element {
  const { i18n } = useLingui();
  const dusting = useSpotDusting(address);
  const enabled = dusting.enabled ?? false;

  const toggle = (next: boolean): void => {
    void runWithWriteFeedback(dusting.actionFor(next), {
      success: next
        ? i18n._(msg`Enabled auto-convert dust`)
        : i18n._(msg`Disabled auto-convert dust`),
      error: (error) => formatWriteError(error, i18n, msg`Couldn't update auto-convert dust`),
    });
  };

  return (
    <SettingsSection title={<Trans>Trading</Trans>}>
      <SettingsList>
        <SettingToggleRow
          label={<Trans>Auto-convert dust</Trans>}
          description={<Trans>Daily convert unsellable small spot balances to USDC (≤ $1)</Trans>}
          checked={enabled}
          disabled={dusting.disabled}
          testId="spot-dusting-toggle"
          onCheckedChange={toggle}
        />
      </SettingsList>
    </SettingsSection>
  );
}
