/**
 * Worker 的 cron 表达式（与 wrangler `triggers.crons` 同值，`wranglerConfig.test.ts` 守）：`scheduled` 按 `controller.cron`
 * 分派。
 */
export const BOT_CRONS = {
  /** 每小时第 7 分：HL 红线（SIGLA-1665）+ 托管 provider 预付余额告警（SIGLA-1951）。 */
  hourly: "7 * * * *",
  /** 每 5 分钟：平台软闸判定——托管熔断（SIGLA-1951，ADR-0239 §8）+ 云电脑熔断（SIGLA-2202，ADR-0255 §8）。 */
  budget: "*/5 * * * *",
  /** 每 5 分钟（错开 1 分钟）：桌面节点事故告警（SIGLA-2260，ADR-0271 §4：事故计数 > 0 即告警）。 */
  desktopIncident: "1-56/5 * * * *",
} as const;
