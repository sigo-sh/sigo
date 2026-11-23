import type { HlBookGroupingPreferenceStore } from "../hl-acl/order-book/HlOrderBook";

/** Module Interface 测试用 memory storage adapter。 */
export class MemoryHlBookGroupingPreferenceStore implements HlBookGroupingPreferenceStore {
  private readonly values: Map<string, string>;

  constructor(initial: Readonly<Record<string, string>> = {}) {
    this.values = new Map(Object.entries(initial));
  }

  loadGrouping(key: string): Promise<string | null> {
    return Promise.resolve(this.values.get(key) ?? null);
  }

  saveGrouping(key: string, descriptorId: string): Promise<void> {
    this.values.set(key, descriptorId);
    return Promise.resolve();
  }

  get(key: string): string | undefined {
    return this.values.get(key);
  }
}
