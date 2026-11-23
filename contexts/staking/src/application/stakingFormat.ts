/**
 * staking 展示格式化器(application 边界)。
 *
 * 取整方向逐项照抄官方(见 ADR-0107 D3)——**它们不一致,不许统一**：
 *  - 头部 Total Staked / Your Stake、验证人表 Stake 列 → floor
 *  - 验证人表 Your Stake 列、Portfolio 统计卡 Staking Account 行 → round
 *  - Staking Balance 四行、Reward 金额 → 8 位小数原样
 *  - Action History 金额 → 保留官方 wire 精度,去尾零显示
 * 入参为已归一化的金融字符串;所有算术全程 BigNumber(safeBN),不用 Number。
 */
import BigNumber from "bignumber.js";

import { formatPercent, relocalizeIntlNumber, safeBN, withThousands } from "@sigla/shared-kernel";

import { HYPE_WEI_DECIMALS } from "../domain/Staking";

/** 官方 `N/A` —— 样本不齐位时 uptime / APR 的展示值。 */
export const STAT_UNAVAILABLE = "N/A";

/** 官方 "-" —— 该 validator 无用户委托。 */
export const NO_VALUE = "-";

/** Staking Balance 四行与 reward 金额的口径：8 位小数 + 千分位。 */
export function formatHypeAmount(hype: string): string {
  return withThousands(safeBN(hype).toFixed(HYPE_WEI_DECIMALS));
}

export function formatHypeActionAmount(hype: string): string {
  return withThousands(safeBN(hype).toFixed());
}

/** 整数展示(千分位),取整方向由调用方按官方逐项指定。 */
export function formatHypeInteger(
  hype: string,
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- HYPE 是 token 数量不是 quote 金额；方向按官方逐列不同（见本文件头注），刻意不统一
  rounding: BigNumber.RoundingMode = BigNumber.ROUND_FLOOR,
): string {
  // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 同上：token 整数列，不属 ADR-0132 四门
  return withThousands(safeBN(hype).integerValue(rounding).toFixed(0));
}

/**
 * 验证人表 Your Stake 列:整数、**四舍五入**(官方),与 Stake 列 / 头部卡的 floor 刻意不同(ADR-0107 D3)。
 * 两壳(web 表格 / mobile 详情)共用,取整方向不散落到壳里。
 */
export function formatYourStakeHype(hype: string): string {
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- HYPE 是 token 数量不是 quote 金额；方向按官方 Your Stake 列（round）
  return formatHypeInteger(hype, BigNumber.ROUND_HALF_UP);
}

/**
 * Portfolio 统计卡 Staking Account 行:整数、**四舍五入**、千分位。官方 `toLocaleString`
 * `maximumFractionDigits: 0`(Intl 默认 halfExpand,非负数即 ROUND_HALF_UP),testnet 0.1 → `0`。
 */
export function formatStakingAccountHype(hype: string): string {
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- HYPE 是 token 数量不是 quote 金额；方向按官方 Portfolio 统计卡（round）
  return formatHypeInteger(hype, BigNumber.ROUND_HALF_UP);
}

/**
 * 百分比字符串(已 ×100)→ "3.71%";null = 样本不齐位 → "N/A"。
 * 官方用 Intl percent 固定 2 位小数,这里同口径。
 */
export function formatStakingPercent(pct: string | null): string {
  return pct === null ? STAT_UNAVAILABLE : `${withThousands(formatPercent(pct, 2))}%`;
}

/**
 * 剩余时长 → `2d 03:14:15`;负数归零。
 * 时间量不是金融值;先夹到非负,`Math.trunc` 即向下取整(vaults `vaultDiscoveryMapper` 同款)。
 */
export function formatStakingCountdown(remainingMs: number): string {
  const totalSeconds = Math.trunc(Math.max(0, remainingMs) / 1000);
  const days = Math.trunc(totalSeconds / 86_400);
  const hours = Math.trunc((totalSeconds % 86_400) / 3600);
  const minutes = Math.trunc((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const clock = [hours, minutes, seconds].map((v) => String(v).padStart(2, "0")).join(":");
  return days > 0 ? `${days}d ${clock}` : clock;
}

/**
 * 7 天提取队列的倒计时(官方每秒刷)。「已完成」两条判据任一成立 → null(壳改显 Completed):
 * 已被同额 finalized 配对掉,或本地时间已过 `completionMs`。
 */
export function stakingTransferCountdown(
  transfer: { readonly completionMs: number; readonly isSettled: boolean },
  nowMs: number,
): string | null {
  if (transfer.isSettled || nowMs >= transfer.completionMs) return null;
  return formatStakingCountdown(transfer.completionMs - nowMs);
}

// Intl 格式化器按 locale 建一次:选择器每行都会调(react-doctor js-hoist-intl)。
const compactFormatters = new Map<string, Intl.NumberFormat>();

function compactFormatter(locale: string): Intl.NumberFormat {
  const cached = compactFormatters.get(locale);
  if (cached) return cached;
  // eslint-disable-next-line quote-format-gate/no-raw-number-grouping -- compact 后缀跟语言只有 Intl 给得出；分隔符由调用处 relocalizeIntlNumber 换回偏好
  const formatter = new Intl.NumberFormat(locale, { notation: "compact" });
  compactFormatters.set(locale, formatter);
  return formatter;
}

/**
 * validator 选择器右侧的紧凑量(官方同款 `notation: "compact"`)。
 * `Number()` 只发生在**展示边界**——输入已是内核算好的十进制字符串,不参与任何后续算术。
 * 后缀固定小写(官方 `100m`/`7m`),不跟随 Intl 在当前 locale 下的大小写产出。
 */
export function formatCompactHype(hype: string, locale: string): string {
  return relocalizeIntlNumber(compactFormatter(locale).format(Number(hype)), locale).toLowerCase();
}
