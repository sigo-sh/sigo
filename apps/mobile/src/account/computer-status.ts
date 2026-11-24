/** 「我的电脑」行的状态文字：在线走中继、端到端加密；离线按最近在线时间粗略显示。 */
export function computerStatus(
  computer: { online: boolean; lastSeenAt: Date | null },
  now: number,
): string {
  if (computer.online) return "在线 · 中继 · 端到端加密";
  if (!computer.lastSeenAt) return "离线";
  const minutes = Math.floor((now - computer.lastSeenAt.getTime()) / 60_000);
  if (minutes < 1) return "离线";
  if (minutes < 60) return `离线 ${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `离线 ${hours} 小时`;
  return `离线 ${Math.floor(hours / 24)} 天`;
}
