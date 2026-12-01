import { useId, useState } from "react";

import {
  Alert,
  AlertDescription,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  Switch,
} from "../../ui/index.ts";
import { saveTerminalAutoCopy, useTerminalAutoCopy } from "./terminal-keyboard-preferences.ts";

export function ClipboardSettings({ desktop }: { desktop: boolean }) {
  const host = desktop ? "desktop" : "web";
  const switchId = useId();
  const autoCopy = useTerminalAutoCopy(host);
  const [error, setError] = useState<string>();

  function toggle(checked: boolean) {
    const result = saveTerminalAutoCopy(host, checked);
    if (result === "saved") {
      setError(undefined);
    } else if (result === "invalid") {
      setError("现有键盘设置已损坏或版本不受支持，无法保存自动复制设置。");
    } else {
      setError("无法写入本机设置。请确认应用可以保存本地数据后重试。");
    }
  }

  return (
    <SettingsSection title="剪贴板">
      <SettingsGroup>
        <SettingsRow
          label="选中即复制"
          description="开启后，选中终端文本会写入系统剪贴板。此设置仅用于当前浏览器或桌面应用。"
          htmlFor={switchId}
        >
          <Switch id={switchId} checked={autoCopy} onCheckedChange={toggle} />
        </SettingsRow>
      </SettingsGroup>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </SettingsSection>
  );
}
