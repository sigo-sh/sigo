/**
 * Transaction Delay Protection 开关（「设置」tab，SIGLA-1022）。
 * 开（默认）：交易写动作带 `expiresAfter = 签名时刻 + 15s`，网络卡顿 / 排队超时的动作由交易所直接拒掉，
 * 不会在恢复后按旧价上链；关：不带该字段。对齐官方齿轮 → Trading → Transaction Delay Protection。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import {
  setTransactionDelayProtection,
  useTransactionDelayProtection,
} from "../store/tradeSettingsStore";
import { SettingsList, SettingsSection } from "./SettingsSection";
import { SettingToggleRow } from "./SettingToggleRow";

export function TransactionDelayProtectionField(): JSX.Element {
  const enabled = useTransactionDelayProtection();

  return (
    <SettingsSection title={<Trans>Network</Trans>}>
      <SettingsList>
        <SettingToggleRow
          label={<Trans>Transaction Delay Protection</Trans>}
          description={
            <Trans>Reject trading actions not accepted by the exchange within 15 seconds</Trans>
          }
          checked={enabled}
          testId="transaction-delay-protection-toggle"
          onCheckedChange={setTransactionDelayProtection}
        />
      </SettingsList>
    </SettingsSection>
  );
}
