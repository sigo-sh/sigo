/* eslint-disable no-restricted-syntax -- 纯时间倒计时格式化，Math.floor 只作用于秒数，不涉及金融算术 */
function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatFundingCountdown(countdownSeconds: number): string {
  if (!Number.isFinite(countdownSeconds) || countdownSeconds < 0) return "";

  const hours = Math.floor(countdownSeconds / 3600);
  const minutes = Math.floor((countdownSeconds % 3600) / 60);
  const seconds = countdownSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}
/* eslint-enable no-restricted-syntax -- 配对上方纯时间格式化豁免 */
