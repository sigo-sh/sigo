/**
 * 下单偏好 port（ADR-0107 决策 1 / ADR-0103 附录 A）：偏好进出草稿只有这一条通道。
 *
 * - 恢复：adapter 的持久化值经 ticket 的 `restorePreferences` intent 进草稿；被拒的部分草稿保持原样，
 *   且**不回写**偏好（多为暂时缺行情，不该覆盖用户持久化的选择，下次恢复再试）。
 * - 发布：ticket 先原子完成换算（SIGLA-377），再把**已裁决**后变化的偏好字段写给 adapter；
 *   被拒或无变化的 intent 不改草稿，自然不写。
 *
 * 壳只提供 adapter（web / mobile 背后是各自的 trade-settings 持久化，测试用内存版），不再有
 * 「偏好 ⇄ 草稿」的同步 effect。
 */

/** 盘口与数量框共用的持久化数量单位；`margin` 只活在草稿里、不进偏好。 */
export type OrderTicketSizeUnit = "base" | "quote";

export interface OrderTicketPreferencesAdapter<Preferences extends object> {
  /** 当前持久化偏好（不支持的取值由 adapter 按本市场能力回退，回退值不反写）。 */
  readonly read: () => Preferences;
  /** 只收 ticket 已裁决后变化的字段。 */
  readonly write: (patch: Partial<Preferences>) => void;
  /** 持久化侧变化（hydration / 其它入口写入）时通知；ticket 自己的写入由 connector 去回环。 */
  readonly subscribe: (listener: () => void) => () => void;
}

export interface OrderTicketPreferencesBinding<Preferences extends object> {
  /** 把偏好恢复进草稿。 */
  readonly restore: (preferences: Preferences) => void;
  /**
   * 草稿里可发布的偏好快照前后值；快照里缺席的字段（如 `margin` 档的数量单位）不发布。
   */
  readonly subscribe: (
    listener: (next: Partial<Preferences>, previous: Partial<Preferences>) => void,
  ) => () => void;
}

function changedPreferences<Preferences extends object>(
  next: Partial<Preferences>,
  previous: Partial<Preferences>,
): Partial<Preferences> | null {
  const patch: Partial<Preferences> = {};
  let changed = false;
  for (const key of Object.keys(next) as Array<keyof Preferences>) {
    if (next[key] === undefined || next[key] === previous[key]) continue;
    patch[key] = next[key];
    changed = true;
  }
  return changed ? patch : null;
}

export function connectOrderTicketPreferences<Preferences extends object>(
  binding: OrderTicketPreferencesBinding<Preferences>,
  adapter: OrderTicketPreferencesAdapter<Preferences>,
): () => void {
  // 恢复期间的草稿变化不回写；写入期间 adapter 的回声不再恢复。
  let syncing = false;
  const restore = (): void => {
    if (syncing) return;
    syncing = true;
    try {
      binding.restore(adapter.read());
    } finally {
      syncing = false;
    }
  };
  restore();
  const stopAdapter = adapter.subscribe(restore);
  const stopTicket = binding.subscribe((next, previous) => {
    if (syncing) return;
    const patch = changedPreferences(next, previous);
    if (patch === null) return;
    syncing = true;
    try {
      adapter.write(patch);
    } finally {
      syncing = false;
    }
  });
  return () => {
    stopTicket();
    stopAdapter();
  };
}
