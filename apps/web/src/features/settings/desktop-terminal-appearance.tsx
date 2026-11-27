import { terminalPalette, type TerminalPalette } from "@sigo/design-tokens";
import { useId } from "react";

import {
  saveAppearance,
  TERMINAL_FONT_SIZE,
  terminalFontSchema,
  terminalSchemeSchema,
  type Appearance,
  type TerminalSchemePreference,
} from "../../appearance.ts";
import { TERMINAL_FONTS, terminalFontAvailable } from "../../terminal-appearance.ts";
import {
  cn,
  NativeSelect,
  NativeSelectOption,
  SettingsChoiceCard,
  SettingsChoiceGroup,
  SettingsGroup,
  SettingsRow,
  Slider,
} from "../../ui/index.ts";

// DeskAppearance「终端」分节：字体、字号、配色。只改本机渲染偏好；字号在只读时只缩放本地画面，
// 接管后才按新字宽改电脑上的 PTY 尺寸（见 terminal-observer.tsx）。

const SCHEMES: { value: TerminalSchemePreference; label: string }[] = [
  { value: "sigo", label: "Sigo" },
  { value: "contrast", label: "高对比" },
  { value: "paper", label: "纸张" },
  { value: "theme", label: "跟随主题" },
];

/** 配色卡预览：画板的三行示例输出，绿 / 琥珀取 ANSI green / yellow，第三行用 dim。 */
function SchemeSample({ palette, className }: { palette: TerminalPalette; className?: string }) {
  const [, , green, yellow] = palette.ansi;
  return (
    <samp
      className={cn(
        "block overflow-hidden px-2 py-1.5 font-mono text-caption whitespace-pre",
        className,
      )}
      style={{ background: palette.background, color: palette.foreground }}
    >
      <span style={{ color: green }}>●</span> pnpm check
      {"\n"}
      <span style={{ color: yellow }}>?</span> 推进 done 吗？{"\n"}
      <span style={{ color: palette.dim }}>{"  "}2 先等我测完</span>
    </samp>
  );
}

function SchemePreview({ scheme }: { scheme: TerminalSchemePreference }) {
  if (scheme !== "theme") {
    return (
      <SchemeSample palette={terminalPalette(scheme, "dark")} className="h-14 rounded-control" />
    );
  }
  // 跟随主题：左半深色（Sigo）、右半浅色（纸张）。
  return (
    <span className="flex h-14 overflow-hidden rounded-control">
      <SchemeSample palette={terminalPalette("theme", "dark")} className="flex-1" />
      <SchemeSample palette={terminalPalette("theme", "light")} className="flex-1" />
    </span>
  );
}

export function TerminalAppearance({ appearance }: { appearance: Appearance }) {
  const fontId = useId();
  return (
    <SettingsGroup>
      <SettingsRow label="字体" description="等宽字体，中文按两列对齐" htmlFor={fontId}>
        <NativeSelect
          id={fontId}
          size="sm"
          aria-label="终端字体"
          value={appearance.terminalFont}
          onChange={(event) => {
            const font = terminalFontSchema.safeParse(event.target.value);
            if (font.success) saveAppearance({ terminalFont: font.data });
          }}
        >
          {TERMINAL_FONTS.map(({ value, label }) => {
            const available = terminalFontAvailable(value);
            return (
              <NativeSelectOption key={value} value={value} disabled={!available}>
                {available ? label : `${label}（未安装）`}
              </NativeSelectOption>
            );
          })}
        </NativeSelect>
      </SettingsRow>
      <SettingsRow label="字号" description="只读查看时可单独放大，不改变电脑上的 PTY 尺寸">
        <Slider
          className="w-40"
          min={TERMINAL_FONT_SIZE.min}
          max={TERMINAL_FONT_SIZE.max}
          step={1}
          value={[appearance.terminalFontSize]}
          thumbAriaLabel="终端字号"
          valueSuffix="px"
          onValueChange={([value]) => {
            if (value !== undefined && value !== appearance.terminalFontSize)
              saveAppearance({ terminalFontSize: value });
          }}
        />
        <span className="w-9 text-right font-mono">{appearance.terminalFontSize}px</span>
      </SettingsRow>
      <div className="flex flex-col gap-2.5 px-panel-p py-2.5">
        <span className="text-body font-medium text-foreground">配色</span>
        <SettingsChoiceGroup
          aria-label="终端配色"
          value={appearance.terminalScheme}
          onValueChange={(value) => {
            const scheme = terminalSchemeSchema.safeParse(value);
            if (scheme.success) saveAppearance({ terminalScheme: scheme.data });
          }}
        >
          {SCHEMES.map(({ value, label }) => (
            <SettingsChoiceCard
              key={value}
              value={value}
              preview={<SchemePreview scheme={value} />}
            >
              {label}
            </SettingsChoiceCard>
          ))}
        </SettingsChoiceGroup>
      </div>
    </SettingsGroup>
  );
}
