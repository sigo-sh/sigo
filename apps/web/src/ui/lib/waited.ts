/** 「等你回复 · N 分钟」里的时长；不到一分钟写「刚刚」，满一小时按小时。窗格等你回复条和请求卡片共用。 */
export function waitedLabel(since: number | null, now: number): string {
  if (since === null) return "";
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)} 小时`;
}
