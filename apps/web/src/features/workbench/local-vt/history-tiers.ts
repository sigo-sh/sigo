// 本地历史档位（ADR-0028）：可见与最近访问的终端在解析引擎里留 10000 行历史（recent），其余后台常挂的终端
// 留 2000 行（background），几十个常挂终端的内存才压得住。档位按挂载在数据通道 worker 里决定，变化时
// `engine.setHistory`。Companion 挂载时重放的历史行数按同一档位（可见挂载 recent，后台挂载 background）。
import type { HistoryTier } from "@sigo/terminal-vt/engine";

/** 转到后台后仍按 recent 留历史的最近访问终端个数（与远程挂载策略留的最近访问数一致）。 */
export const RECENT_VISITS = 8;

export class HistoryTiers {
  readonly #visible = new Set<number>();
  /** 看过的终端，最近看的在前。 */
  readonly #visits: number[] = [];
  readonly #tiers = new Map<number, HistoryTier>();

  /** 挂上一个终端，给出它的初始档位。 */
  mount(id: number, visible: boolean): HistoryTier {
    if (visible) this.#visit(id);
    const tier = this.#tierOf(id);
    this.#tiers.set(id, tier);
    return tier;
  }

  unmount(id: number): void {
    this.#visible.delete(id);
    this.#tiers.delete(id);
    const index = this.#visits.indexOf(id);
    if (index >= 0) this.#visits.splice(index, 1);
  }

  tier(id: number): HistoryTier | undefined {
    return this.#tiers.get(id);
  }

  /** 可见性变了：返回档位因此变化的终端（按挂载顺序）。 */
  visibility(id: number, visible: boolean): Map<number, HistoryTier> {
    if (!this.#tiers.has(id)) return new Map();
    if (visible) this.#visit(id);
    else this.#visible.delete(id);
    const changes = new Map<number, HistoryTier>();
    for (const [mounted, previous] of this.#tiers) {
      const next = this.#tierOf(mounted);
      if (next === previous) continue;
      this.#tiers.set(mounted, next);
      changes.set(mounted, next);
    }
    return changes;
  }

  #visit(id: number) {
    this.#visible.add(id);
    const index = this.#visits.indexOf(id);
    if (index >= 0) this.#visits.splice(index, 1);
    this.#visits.unshift(id);
  }

  #tierOf(id: number): HistoryTier {
    if (this.#visible.has(id)) return "recent";
    const rank = this.#visits.indexOf(id);
    return rank >= 0 && rank < RECENT_VISITS ? "recent" : "background";
  }
}
