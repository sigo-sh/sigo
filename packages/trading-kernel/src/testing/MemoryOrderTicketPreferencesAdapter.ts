import type { OrderTicketPreferencesAdapter } from "../order-ticket";

export interface MemoryOrderTicketPreferencesAdapter<
  Preferences extends object,
> extends OrderTicketPreferencesAdapter<Preferences> {
  /** 当前持久化值。 */
  readonly current: () => Preferences;
  /** ticket 经 `write` 发布过的每一笔 patch。 */
  readonly writes: () => ReadonlyArray<Partial<Preferences>>;
  /** 模拟其它入口改了持久化值（如盘口切单位、hydration 落地）。 */
  readonly replace: (patch: Partial<Preferences>) => void;
}

/** 内存 adapter：测试与无持久化环境用；写入与外部替换都会通知订阅者，与真实 store 同形。 */
export function createMemoryOrderTicketPreferencesAdapter<Preferences extends object>(
  initial: Preferences,
): MemoryOrderTicketPreferencesAdapter<Preferences> {
  let value = initial;
  const writes: Array<Partial<Preferences>> = [];
  const listeners = new Set<() => void>();
  const assign = (patch: Partial<Preferences>): void => {
    value = { ...value, ...patch };
    for (const listener of listeners) listener();
  };
  return {
    read: () => value,
    write: (patch) => {
      writes.push(patch);
      assign(patch);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    current: () => value,
    writes: () => writes,
    replace: assign,
  };
}
