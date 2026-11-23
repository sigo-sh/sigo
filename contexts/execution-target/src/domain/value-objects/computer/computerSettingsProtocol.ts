// 云电脑设置在 Bot 设置里的视图（SIGLA-2206 / 2207，ADR-0254 §7 / ADR-0256 §7 / ADR-0258 §2，规格 `docs/bot/computer.md` §9.5）：
// 所有者级、名下 bot 共用一台。三态对外只有 运行中 / 待机（Asleep）/ 还没有电脑——`starting` 是瞬时态，并入运行中；
// 最近一次重置取自所有者级审计（`computer_reset`），运营封禁取自 `BotComputer` 存储（`computer_banned` 只写审计），
// 两者都就地渲染在设置区（规格里的 Bot 活动视图现无此视图，见票面偏差）。
//
// 零运行时依赖：本文件经 `.` 门进两壳、经 `/server` 门进 apps/bot。

export const COMPUTER_SETTINGS_STATUSES = ["running", "idle", "none"] as const;
export type ComputerSettingsStatus = (typeof COMPUTER_SETTINGS_STATUSES)[number];

/** 触发重置的客户端（= 会话签发端，ADR-0197 §2）。 */
export const COMPUTER_RESET_CLIENTS = ["mobile", "web", "desktop"] as const;
export type ComputerResetClient = (typeof COMPUTER_RESET_CLIENTS)[number];

export interface ComputerSettingsView {
  readonly status: ComputerSettingsStatus;
  /** 最近一次重置的时刻（ISO）；从没重置过 = null。 */
  readonly lastResetAt: string | null;
  /** 最近一次重置的触发端；从没重置过 = null。 */
  readonly lastResetBy: ComputerResetClient | null;
  /**
   * 运营封禁时刻（ISO，SIGLA-2207，ADR-0256 §7）：非 null 时整块按「已停用」渲染（状态 Turned off + 原因横幅 + 重置置灰）。
   * 理由码只在审计 / 运营侧，用户侧统一文案（设计稿 `web-bot-settings` · computer=banned）。
   */
  readonly bannedAt: string | null;
}

/**
 * 机器状态 → 设置区三态：`starting` 并入 `running`（冷启动是瞬时态，设置页不给它单独一档），`standby` → `idle`，
 * 没有存储 = `none`（ADR-0254 §3「没有电脑」不是状态）。
 */
export function computerSettingsStatusOf(
  status: "starting" | "running" | "standby" | "none",
): ComputerSettingsStatus {
  if (status === "none") return "none";
  return status === "standby" ? "idle" : "running";
}

/** 组装视图：最近一次 `computer_reset` 审计的 `at` / `detail.by`，加 `BotComputer` 存储里的封禁时刻（SIGLA-2207）。 */
export function computerSettingsViewOf(
  status: "starting" | "running" | "standby" | "none",
  lastReset: { readonly at: string; readonly detail: Readonly<Record<string, unknown>> } | null,
  bannedAt: string | null = null,
): ComputerSettingsView {
  const by = lastReset === null ? undefined : lastReset.detail["by"];
  return {
    status: computerSettingsStatusOf(status),
    lastResetAt: lastReset?.at ?? null,
    lastResetBy: COMPUTER_RESET_CLIENTS.find((client) => client === by) ?? null,
    bannedAt,
  };
}
