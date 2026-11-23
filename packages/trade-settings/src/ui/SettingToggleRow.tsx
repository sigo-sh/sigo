/**
 * 「设置」tab 的开关行——左侧标签(+可选说明)，右侧 uikit Switch。
 * 提示音 / 下单确认 / 隐藏盈亏 等共用此行；放在 `SettingsList` 描边框里。
 */
import { useId, type JSX, type ReactNode } from "react";

import { Switch } from "@sigla/uikit/ui/switch";

import { SETTINGS_ROW_CLASS, SettingsRowText } from "./SettingsSection";

interface SettingToggleRowProps {
  readonly label: ReactNode;
  readonly description?: ReactNode;
  readonly checked: boolean;
  /** 值未到 / 写入中等不可操作态（账户级行由壳注入时用到）。 */
  readonly disabled?: boolean;
  readonly testId?: string;
  readonly onCheckedChange: (checked: boolean) => void;
}

export function SettingToggleRow({
  label,
  description,
  checked,
  disabled,
  testId,
  onCheckedChange,
}: SettingToggleRowProps): JSX.Element {
  const labelId = useId();

  return (
    <div className={SETTINGS_ROW_CLASS}>
      <SettingsRowText id={labelId} label={label} description={description} />
      <Switch
        aria-labelledby={labelId}
        data-testid={testId}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}
