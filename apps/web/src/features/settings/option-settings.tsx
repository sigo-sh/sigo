import { terminalOptionModeSchema, webKeyboardHost, type TerminalOptionMode } from "@sigo/keymap";
import { useId, useState, useSyncExternalStore } from "react";

import {
  Alert,
  AlertDescription,
  Card,
  CardContent,
  RadioGroup,
  RadioGroupRow,
} from "../../ui/index.ts";
import {
  canIdentifyOptionSides,
  effectiveOptionMode,
  subscribeOptionSideCapability,
} from "../workbench/terminal-option-keys.ts";
import { saveTerminalOptionMode, useTerminalOptionMode } from "./terminal-keyboard-preferences.ts";

const options: Record<TerminalOptionMode, string> = {
  native: "两侧均原生",
  leftAlt: "仅左侧作为 Alt",
  rightAlt: "仅右侧作为 Alt",
  bothAlt: "两侧均作为 Alt",
};

export function OptionSettings({ host }: { host: "desktop" | "web" }) {
  if (webKeyboardHost(navigator.userAgent).platform !== "macos") return null;
  return <MacOptionSettings host={host} />;
}

function MacOptionSettings({ host }: { host: "desktop" | "web" }) {
  const title = useId();
  const help = useId();
  const limitation = useId();
  const saved = useId();
  const mode = useTerminalOptionMode(host);
  const capable = useSyncExternalStore(subscribeOptionSideCapability, () =>
    canIdentifyOptionSides(host),
  );
  const active = effectiveOptionMode(mode, capable);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  async function change(value: string) {
    if (saving) return;
    const parsed = terminalOptionModeSchema.safeParse(value);
    if (!parsed.success || effectiveOptionMode(parsed.data, capable) !== parsed.data) return;
    setSaving(true);
    const result = await saveTerminalOptionMode(host, parsed.data);
    setSaving(false);
    setError(
      result === "saved"
        ? undefined
        : result === "invalid"
          ? "现有键盘设置已损坏或版本不受支持，无法保存 Option 设置。"
          : "无法保存本机 Option 设置。请确认应用可以写入本地数据后重试。",
    );
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-2">
        <section aria-labelledby={title} className="flex flex-col gap-2">
          <h2 id={title} className="m-0 text-body font-semibold">
            Option 键
          </h2>
          <p id={help} className="m-0 text-body-sm text-fg-muted">
            原生模式使用键盘布局输入字符和重音。设为 Alt 后，该侧 Option 用于发送终端 Alt
            组合。布局字符无法确认时保留原生输入。
          </p>
          <RadioGroup
            aria-labelledby={title}
            aria-describedby={[help, !capable && limitation, active !== mode && saved]
              .filter(Boolean)
              .join(" ")}
            value={active}
            aria-busy={saving}
            onValueChange={(value) => void change(value)}
            className="gap-0.5"
          >
            {terminalOptionModeSchema.options.map((value) => (
              <RadioGroupRow
                key={value}
                value={value}
                disabled={effectiveOptionMode(value, capable) !== value}
                onClick={
                  value === "native" && active !== mode ? () => void change("native") : undefined
                }
              >
                {options[value]}
              </RadioGroupRow>
            ))}
          </RadioGroup>
          {!capable && (
            <p id={limitation} className="m-0 text-body-sm text-fg-muted">
              当前宿主还未确认左右 Option。可在终端输入区分别按下并松开左右
              Option。确认前只能选择两侧均原生或两侧均作为 Alt。
            </p>
          )}
          {active !== mode && (
            <p id={saved} className="m-0 text-body-sm text-fg-muted">
              已保存「{options[mode]}」。当前按两侧原生处理，重新支持侧别后恢复该选择。
            </p>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
