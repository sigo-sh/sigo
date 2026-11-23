import { createHlOrderBook, hlBookMarketIdentityKey } from "./HlOrderBook";
import type { CreateHlOrderBookOptions, HlOrderBook } from "./HlOrderBook.types";

export interface HlOrderBookRegistry<Market, Snapshot> {
  forMarket(market: Market | undefined): HlOrderBook<Market, Snapshot>;
  retain(market: Market): () => void;
}

interface RegistryEntry<Market, Snapshot> {
  readonly book: HlOrderBook<Market, Snapshot>;
  consumers: number;
}

class DefaultHlOrderBookRegistry<Market, Snapshot> implements HlOrderBookRegistry<
  Market,
  Snapshot
> {
  private readonly entries = new Map<string, RegistryEntry<Market, Snapshot>>();
  private readonly empty: HlOrderBook<Market, Snapshot>;
  private readonly dependencies: CreateHlOrderBookOptions<Market, Snapshot>;

  constructor(dependencies: CreateHlOrderBookOptions<Market, Snapshot>) {
    this.dependencies = dependencies;
    this.empty = this.createBook();
  }

  forMarket(market: Market | undefined): HlOrderBook<Market, Snapshot> {
    return market === undefined ? this.empty : this.entryFor(market).book;
  }

  retain(market: Market): () => void {
    const entry = this.entryFor(market);
    entry.consumers += 1;
    entry.book.setMarket(market);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.consumers -= 1;
      // 同一 commit 的重挂载先接回租约，避免同身份 metadata 更新制造退订空窗。
      if (entry.consumers === 0)
        queueMicrotask(() => {
          if (entry.consumers === 0) entry.book.setMarket(null);
        });
    };
  }

  private entryFor(market: Market): RegistryEntry<Market, Snapshot> {
    const key = hlBookMarketIdentityKey(this.dependencies.policy.describe(market).identity);
    let entry = this.entries.get(key);
    if (entry === undefined) {
      entry = { book: this.createBook(), consumers: 0 };
      this.entries.set(key, entry);
    }
    return entry;
  }

  private createBook(): HlOrderBook<Market, Snapshot> {
    return createHlOrderBook(this.dependencies);
  }
}

export function createHlOrderBookRegistry<Market, Snapshot>(
  dependencies: CreateHlOrderBookOptions<Market, Snapshot>,
): HlOrderBookRegistry<Market, Snapshot> {
  return new DefaultHlOrderBookRegistry(dependencies);
}
