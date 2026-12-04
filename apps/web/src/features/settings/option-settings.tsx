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
  native: "Both sides native",
  leftAlt: "Left side only as Alt",
  rightAlt: "Right side only as Alt",
  bothAlt: "Both sides as Alt",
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
          ? "Existing keyboard settings are corrupted or use an unsupported version, so Option settings could not be saved."
          : "Could not save local Option settings. Confirm the app can write local data and try again.",
    );
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-2">
        <section aria-labelledby={title} className="flex flex-col gap-2">
          <h2 id={title} className="m-0 text-body font-semibold">
            Option key
          </h2>
          <p id={help} className="m-0 text-body-sm text-fg-muted">
            Native mode types characters and accents using the keyboard layout. When set to Alt,
            that side's Option key sends terminal Alt combinations. If the layout character cannot
            be confirmed, native input is kept.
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
              The current host cannot yet tell left and right Option apart. Press and release left
              and right Option separately in the terminal input area. Until confirmed, you can only
              choose both sides native or both sides as Alt.
            </p>
          )}
          {active !== mode && (
            <p id={saved} className="m-0 text-body-sm text-fg-muted">
              Saved "{options[mode]}". Both sides are currently treated as native; the choice is
              restored once side-specific support returns.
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
