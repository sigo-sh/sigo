/**
 * Referral Code 输入归一化（Enter Code / Create Code 两个弹窗共用）。
 * 对齐官方 EnterModal：只收 `[A-Za-z0-9]`、≤20、自动转大写；非法输入整体拒绝而非逐字符剔除
 * （官方 `onChange` 里正则或长度不过就不 `setState`，输入框保持上一个合法值）。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/referrals
 */
export const REFERRAL_CODE_MAX_LENGTH = 20;

const REFERRAL_CODE_PATTERN = /^[A-Za-z0-9]*$/;

/** 下一个输入值；非法（含非字母数字或超长）返回 `current`，合法则大写。 */
export function nextReferralCodeInput(current: string, next: string): string {
  if (!REFERRAL_CODE_PATTERN.test(next) || next.length > REFERRAL_CODE_MAX_LENGTH) return current;
  return next.toLocaleUpperCase();
}

/** 可提交 = 非空（长度 / 字符集由 {@link nextReferralCodeInput} 在输入层已保证）。 */
export function isSubmittableReferralCode(code: string): boolean {
  return (
    code.length > 0 && code.length <= REFERRAL_CODE_MAX_LENGTH && REFERRAL_CODE_PATTERN.test(code)
  );
}
