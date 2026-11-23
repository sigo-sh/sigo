/**
 * 涨跌配色——方向（冷暖涨跌轴）+ 配色档（三档），对齐设计稿 `screen-colors.jsx`。
 *
 * 两轴严格正交（ADR-0139 决策③）：任何档位都能翻方向，蓝橙档不做特例；方向选项的文案随
 * 当前档变（蓝橙档里既没有红也没有绿，写「Green up」是错的）。行尾涨跌示例直接吃 `colors.ts`
 * 解析出的填充口径 hex——预览的是**该选项选中后**的颜色，不能走 `var(--long)`（那是当前生效值）。
 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import { cn } from "@sigla/uikit/lib/utils";
import { RadioGroup, RadioGroupItem } from "@sigla/uikit/ui/radio-group";

import { resolveFillTones } from "../colors";
import {
  setColorPreference,
  setUpTone,
  useColorPreference,
  useUpTone,
  type ColorPreference,
  type UpTone,
} from "../store/tradeSettingsStore";
import { SettingsSection } from "./SettingsSection";

/** 单选列表外框（稿：描边圆角 + 行间细线）；RadioGroup 基座自带 grid gap，这里清掉。 */
const RADIO_LIST_CLASS =
  "border-border divide-border flex flex-col gap-0 divide-y overflow-hidden rounded-lg border";

interface PresetCopy {
  readonly id: ColorPreference;
  readonly title: ReactNode;
  readonly description: ReactNode;
}

const PRESETS: readonly PresetCopy[] = [
  {
    id: "classic",
    title: <Trans>Classic</Trans>,
    description: <Trans>Standard market green and red</Trans>,
  },
  {
    id: "brand",
    title: <Trans>Brand</Trans>,
    description: <Trans>Sigla teal against red</Trans>,
  },
  {
    id: "colorblind",
    title: <Trans>Colorblind-safe</Trans>,
    description: <Trans>Blue and orange — readable with red-green color vision deficiency</Trans>,
  },
];

/** 方向选项的标题按档给——同一根冷暖轴，说法随该档真实用到的颜色变。 */
const DIRECTION_TITLES: Readonly<Record<ColorPreference, Readonly<Record<UpTone, ReactNode>>>> = {
  classic: {
    cool: <Trans>Green up · Red down</Trans>,
    warm: <Trans>Red up · Green down</Trans>,
  },
  brand: {
    cool: <Trans>Teal up · Red down</Trans>,
    warm: <Trans>Red up · Teal down</Trans>,
  },
  colorblind: {
    cool: <Trans>Blue up · Orange down</Trans>,
    warm: <Trans>Orange up · Blue down</Trans>,
  },
};

const DIRECTION_DESCRIPTIONS: Readonly<Record<UpTone, ReactNode>> = {
  cool: <Trans>Common outside Greater China</Trans>,
  warm: <Trans>Common in Greater China markets</Trans>,
};

const UP_TONE_OPTIONS: readonly UpTone[] = ["cool", "warm"];

/**
 * 行尾涨跌示例（稿 +2.41% / −1.83%），取该选项选中后会生效的**填充口径**色值——与 K线蜡烛、
 * 实心按钮同口径（ADR-0366 起文字口径也同值，仍按语义引用 fill 槽）。
 */
function ToneSample({
  preference,
  upTone,
}: {
  readonly preference: ColorPreference;
  readonly upTone: UpTone;
}): JSX.Element {
  const { long, short } = resolveFillTones(preference, upTone);
  return (
    <span
      aria-hidden
      className="flex shrink-0 flex-col items-end gap-0.5 text-xs leading-4 tabular-nums"
    >
      <span style={{ color: long }}>+2.41%</span>
      <span style={{ color: short }}>−1.83%</span>
    </span>
  );
}

/** 单选行：左圆点 + 标题/描述 + 右涨跌示例，整行可点（label 包裹 radio item）；选中行铺 fill 底。 */
function PreferenceRow({
  value,
  active,
  title,
  description,
  sample,
}: {
  readonly value: string;
  readonly active: boolean;
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly sample: ReactNode;
}): JSX.Element {
  return (
    <label
      className={cn(
        "hover:bg-fill flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors",
        active && "bg-fill",
      )}
    >
      <RadioGroupItem value={value} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-foreground text-xs leading-4">{title}</span>
        <span className="text-muted-foreground text-xs leading-4 text-pretty">{description}</span>
      </span>
      {sample}
    </label>
  );
}

export function ColorPreferenceField(): JSX.Element {
  const colorPreference = useColorPreference();
  const upTone = useUpTone();

  // 两个 section（方向 / 配色档）以 fragment 平铺，间距交给父容器 gap-5。
  return (
    <>
      <SettingsSection title={<Trans>Direction</Trans>}>
        <RadioGroup
          value={upTone}
          onValueChange={(v) => setUpTone(v as UpTone)}
          className={RADIO_LIST_CLASS}
        >
          {UP_TONE_OPTIONS.map((tone) => (
            <PreferenceRow
              key={tone}
              value={tone}
              active={upTone === tone}
              title={DIRECTION_TITLES[colorPreference][tone]}
              description={DIRECTION_DESCRIPTIONS[tone]}
              sample={<ToneSample preference={colorPreference} upTone={tone} />}
            />
          ))}
        </RadioGroup>
      </SettingsSection>

      <SettingsSection title={<Trans>Palette</Trans>}>
        <RadioGroup
          value={colorPreference}
          onValueChange={(v) => setColorPreference(v as ColorPreference)}
          className={RADIO_LIST_CLASS}
        >
          {PRESETS.map((preset) => (
            <PreferenceRow
              key={preset.id}
              value={preset.id}
              active={colorPreference === preset.id}
              title={preset.title}
              description={preset.description}
              sample={<ToneSample preference={preset.id} upTone={upTone} />}
            />
          ))}
        </RadioGroup>
      </SettingsSection>
    </>
  );
}
