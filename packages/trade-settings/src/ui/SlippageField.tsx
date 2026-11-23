/**
 * 市价单最大滑点设置（「设置」tab）——对齐官方「Adjust Max Slippage」：
 * 只作用于**下单区普通即时市价单**；平仓固定 8%，独立 Stop/Take Market、attached TP/SL
 * 与 position TP/SL 固定 10%，均不受影响。
 *
 * 输入按百分比（官方口径两位小数），编辑期即时夹取，落库按 bps。失焦/回车提交。
 * 下单区页脚另有就地弹窗 `MaxSlippageDialog`（显式 Confirm），两处读写同一 store 值、共用作用范围说明。
 */
import { useState, type JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  maxSlippageBpsToPercent,
  normalizeMaxSlippagePercentInput,
  percentToMaxSlippageBps,
} from "@sigla/trading-kernel";
import { FlatInputGroup } from "@sigla/uikit/ui/flat";
import { InputGroupAddon, InputGroupInput, InputGroupText } from "@sigla/uikit/ui/input-group";

import { setMaxSlippageBps, useMaxSlippageBps } from "../store/tradeSettingsStore";
import { MaxSlippageScopeText } from "./MaxSlippageScopeText";
import {
  SETTINGS_ROW_CLASS,
  SettingsList,
  SettingsRowText,
  SettingsSection,
} from "./SettingsSection";

export function SlippageField(): JSX.Element {
  const { t } = useLingui();
  const maxSlippageBps = useMaxSlippageBps();
  // 编辑期允许中间态（"" / "8."），故用本地串；提交/放弃时都回到 store 值。
  const [draft, setDraft] = useState<string | null>(null);

  const commit = (): void => {
    if (draft !== null) {
      const bps = percentToMaxSlippageBps(draft);
      if (bps !== null) setMaxSlippageBps(bps);
    }
    setDraft(null);
  };

  return (
    <SettingsSection title={<Trans>Slippage</Trans>}>
      <SettingsList>
        <div className={SETTINGS_ROW_CLASS}>
          <SettingsRowText
            label={<Trans>Max slippage</Trans>}
            description={<MaxSlippageScopeText />}
          />
          <FlatInputGroup className="w-28 shrink-0">
            <InputGroupInput
              inputMode="decimal"
              aria-label={t`Max slippage`}
              data-testid="max-slippage-input"
              className="px-2 text-right"
              value={draft ?? maxSlippageBpsToPercent(maxSlippageBps)}
              onChange={(e) => {
                const normalized = normalizeMaxSlippagePercentInput(e.target.value);
                if (normalized !== null) setDraft(normalized);
              }}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupText>%</InputGroupText>
            </InputGroupAddon>
          </FlatInputGroup>
        </div>
      </SettingsList>
    </SettingsSection>
  );
}
