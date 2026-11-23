// 卡片 kind 的登记契约（ADR-0221 §6，ADR-0327 §3）：tool 事实表与 Connector 清单的 `cardKinds` 只能取登记过的值，kind 只做加法、
// 一律带持有方命名空间（`hl.*` / `core.*` / `computer.*` …）。各 tool 包用 {@link registerCardKinds} 登记自己的卡，组合根把登记
// 交给注册表；壳维护 `kind → 组件`，未知 kind（含旧名研究 tool 留在历史线程里的旧 kind）走兜底卡。

export interface CardKindRegistration {
  /** 持有方命名空间（= 名字前缀 `<owner>.`）。 */
  readonly owner: string;
  readonly kinds: readonly string[];
}

export class CardKindError extends Error {
  constructor(message: string) {
    super(`card kinds: ${message}`);
    this.name = "CardKindError";
  }
}

/** 登记一个 tool 包的卡片 kind：每个都须在 `<owner>.` 命名空间、包内不重复。 */
export function registerCardKinds(owner: string, kinds: readonly string[]): CardKindRegistration {
  const seen = new Set<string>();
  for (const kind of kinds) {
    if (!kind.startsWith(`${owner}.`) || kind.length === owner.length + 1) {
      throw new CardKindError(`"${kind}" must be namespaced "${owner}."`);
    }
    if (seen.has(kind)) throw new CardKindError(`duplicate card kind "${kind}"`);
    seen.add(kind);
  }
  return { owner, kinds: [...kinds] };
}

/** 合并各包的登记（同一 kind 被两处登记即抛）。 */
export function cardKindSet(registrations: readonly CardKindRegistration[]): ReadonlySet<string> {
  const known = new Map<string, string>();
  for (const { owner, kinds } of registrations) {
    for (const kind of kinds) {
      const holder = known.get(kind);
      if (holder !== undefined) {
        throw new CardKindError(`"${kind}" is registered by both "${holder}" and "${owner}"`);
      }
      known.set(kind, owner);
    }
  }
  return new Set(known.keys());
}
