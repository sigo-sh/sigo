/**
 * PR 9 S9 — Network 切换 section。
 *
 * 渲染 mainnet / testnet RadioGroup，选中即调 `useSwitchNetwork().switchTo`。
 * 注意：HL testnet 仅供用户练手（ADR §决策 §8），工程不在 testnet 跑 QA；切到
 * testnet 后业务连续性不保证，section 顶部加红字提示。
 */
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";

import type { Network } from "@sigla/shared-kernel";
import { SettingsGroup, SettingsSection } from "@sigla/uikit";
import { RadioGroup, RadioGroupItem } from "@sigla/uikit/ui/radio-group";

import { useSwitchNetwork } from "./useSwitchNetwork";

const OPTIONS: { value: Network; label: string; hintId: ReturnType<typeof msg> }[] = [
  {
    value: "mainnet",
    label: "Mainnet",
    hintId: msg`Hyperliquid mainnet (real funds)`,
  },
  {
    value: "testnet",
    label: "Testnet",
    hintId: msg`Hyperliquid testnet (practice only, no continuity guarantees)`,
  },
];

export function NetworkSection() {
  const { i18n } = useLingui();
  const { current, switchTo } = useSwitchNetwork();

  return (
    <SettingsSection title={<Trans>Network</Trans>} data-testid="settings-network-section">
      <SettingsGroup className="p-4">
        <RadioGroup
          value={current}
          onValueChange={(v: string) => switchTo(v as Network)}
          className="gap-3"
        >
          {OPTIONS.map((opt) => (
            <label
              key={opt.value}
              htmlFor={`network-${opt.value}`}
              className="hover:bg-fill rounded-control flex cursor-pointer items-start gap-3 p-2"
            >
              <RadioGroupItem
                value={opt.value}
                id={`network-${opt.value}`}
                data-testid={`settings-network-option-${opt.value}`}
                className="mt-1"
              />
              <div className="flex flex-col gap-0.5">
                <span className="text-foreground text-body-lg font-medium">{opt.label}</span>
                <span className="text-muted-foreground text-label">{i18n._(opt.hintId)}</span>
              </div>
            </label>
          ))}
        </RadioGroup>
        <p className="text-muted-foreground text-label mt-3">
          <Trans>
            Switching networks clears the cache and reloads the page — make sure you have no pending
            orders / transfers.
          </Trans>
        </p>
      </SettingsGroup>
    </SettingsSection>
  );
}
