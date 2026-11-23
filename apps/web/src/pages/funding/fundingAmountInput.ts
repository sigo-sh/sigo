import BigNumber from "bignumber.js";

export interface FundingAmountPreset {
  /** 稿 chip 文案：`25%` / `50%` / `Max`。 */
  readonly label: string;
  /** 填入输入框的金额（十进制字符串，已按资产精度向下截断）。 */
  readonly amount: string;
}

const PRESET_RATIOS = [
  ["25%", "0.25"],
  ["50%", "0.5"],
] as const;

/**
 * 金额井的百分比预设（稿 `pc/deposit-modal.jsx` 的 25% / 50% / Max）。
 * 比例值按 `decimals` 向下截断，`Max` 直接给全精度上限（与旧 MAX 钮同值，不因预设改变可提上限）。
 */
export function fundingAmountPresets(
  max: BigNumber,
  decimals: number,
  maxLabel: string,
): readonly FundingAmountPreset[] {
  return [
    ...PRESET_RATIOS.map(([label, ratio]) => ({
      label,
      // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- 按**资产精度** decimals（USDC 6 位）量化后原样填进输入框，不是四门的定长 2dp 展示；方向同 FLOOR 三门（向上会超出可提上限）
      amount: max.times(ratio).decimalPlaces(decimals, BigNumber.ROUND_DOWN).toFixed(),
    })),
    { label: maxLabel, amount: max.toFixed() },
  ];
}

/** 当前输入正好等于哪个预设（chip 选中态判据）；空输入 / 非法输入恒 null。 */
export function activeFundingAmountPreset(
  value: string,
  presets: readonly FundingAmountPreset[],
): FundingAmountPreset | null {
  if (value.trim() === "") return null;
  const current = new BigNumber(value);
  if (current.isNaN()) return null;
  return presets.find((preset) => current.isEqualTo(preset.amount)) ?? null;
}
