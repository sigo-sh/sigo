import type { ReactNode } from "react";

import {
  cn,
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
  SettingsChoiceCard,
  SettingsChoiceGroup,
  SettingsGroup,
  SettingsRow,
} from "../../ui/index.ts";
import {
  densitySchema,
  saveAppearance,
  themePreferenceSchema,
  useAppearance,
  type Density,
  type ResolvedTheme,
  type ThemePreference,
} from "./appearance.ts";
import { TerminalAppearance } from "./desktop-terminal-appearance.tsx";

// 桌面「外观」设置页：DeskAppearance 画板。主题（跟随系统 / 深色 / 浅色）、终端（字体、字号、
// 配色，见 desktop-terminal-appearance.tsx）、布局密度、侧栏已完成折叠。

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "跟随系统" },
  { value: "dark", label: "深色" },
  { value: "light", label: "浅色" },
];

const DENSITIES: { value: Density; label: string }[] = [
  { value: "comfortable", label: "舒适" },
  { value: "compact", label: "紧凑" },
];

/** 一种主题下的工作台缩略：侧栏条加两行强调色线；`.dark` / `.light` 作用域取该主题的 token。 */
function ThemeScene({ scheme, className }: { scheme: ResolvedTheme; className?: string }) {
  return (
    <span className={cn(scheme, "flex bg-surface-canvas", className)}>
      <span className="w-7/25 bg-surface-modal" />
      <span className="flex flex-1 flex-col gap-1 p-2">
        <span className="h-1.5 w-7/10 rounded-capsule bg-accent" />
        <span className="h-1.5 w-9/20 rounded-capsule bg-accent opacity-60" />
      </span>
    </span>
  );
}

function ThemePreview({ theme }: { theme: ThemePreference }) {
  if (theme !== "system") return <ThemeScene scheme={theme} className="h-18 rounded-inner" />;
  return (
    <span className="flex h-18 overflow-hidden rounded-inner">
      <ThemeScene scheme="dark" className="flex-1" />
      <ThemeScene scheme="light" className="flex-1" />
    </span>
  );
}

/** 设置页小节：画板的小节标题是 body 600，与「账号与设备」页一致。 */
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2.5">
      <h2 id={id} className="m-0 text-body font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function DesktopAppearance() {
  const appearance = useAppearance();
  return (
    <>
      <Section id="theme-heading" title="主题">
        <SettingsChoiceGroup
          aria-label="主题"
          value={appearance.theme}
          onValueChange={(value) => {
            const theme = themePreferenceSchema.safeParse(value);
            if (theme.success) saveAppearance({ theme: theme.data });
          }}
        >
          {THEMES.map(({ value, label }) => (
            <SettingsChoiceCard key={value} value={value} preview={<ThemePreview theme={value} />}>
              {label}
            </SettingsChoiceCard>
          ))}
        </SettingsChoiceGroup>
      </Section>
      <Section id="terminal-heading" title="终端">
        <TerminalAppearance appearance={appearance} />
      </Section>
      <Section id="layout-heading" title="布局">
        <SettingsGroup>
          <SettingsRow label="密度" description="紧凑会缩小侧栏和标签的行高">
            <SegmentedToggleGroup
              type="single"
              segmentSize="sm"
              aria-label="密度"
              value={appearance.density}
              onValueChange={(value) => {
                const density = densitySchema.safeParse(value);
                if (density.success) saveAppearance({ density: density.data });
              }}
            >
              {DENSITIES.map(({ value, label }) => (
                <SegmentedToggleGroupItem key={value} value={value}>
                  {label}
                </SegmentedToggleGroupItem>
              ))}
            </SegmentedToggleGroup>
          </SettingsRow>
        </SettingsGroup>
      </Section>
    </>
  );
}
