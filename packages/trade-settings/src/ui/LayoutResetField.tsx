/**
 * 布局一键复位（「布局」tab，SIGLA-1083）——交易页四条分隔柄尺寸 + 下单区左右回默认。
 *
 * 对齐官方 Layout → Reset：无确认框、即时生效。只管布局几何；配色 / 方向 / 行情版式是显示偏好，
 * 不在此列（那归底栏的「Reset to default」整 tab 复位）。已是默认态时按钮置灰，enabled 由 store 派生。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";

import { resetTradeLayout, useIsTradeLayoutDefault } from "../store/tradeSettingsStore";
import {
  SETTINGS_ROW_CLASS,
  SettingsList,
  SettingsRowText,
  SettingsSection,
} from "./SettingsSection";

export function LayoutResetField(): JSX.Element {
  const isDefault = useIsTradeLayoutDefault();

  return (
    <SettingsSection title={<Trans>Panels</Trans>}>
      <SettingsList>
        <div className={SETTINGS_ROW_CLASS}>
          <SettingsRowText
            label={<Trans>Reset layout</Trans>}
            description={<Trans>Restore panel sizes and order form position</Trans>}
          />
          <Button
            variant="secondary"
            size="small"
            className="shrink-0"
            disabled={isDefault}
            data-testid="trade-settings-reset-layout"
            onClick={resetTradeLayout}
          >
            <Trans>Reset</Trans>
          </Button>
        </div>
      </SettingsList>
    </SettingsSection>
  );
}
