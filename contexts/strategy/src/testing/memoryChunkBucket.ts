import type { ChunkBucket } from "../infrastructure/archive/chunkFormat";

// 内存版分块存储（R2 的测试替身）：存的是 JSON 文本，读写都过一遍序列化，与 R2 一样不共享对象引用。

export interface MemoryChunkBucket extends ChunkBucket {
  /** 当前全部键（升序）。 */
  keys(): string[];
  /** 直接改写某个对象（测试里模拟「归档被写坏」之类的场景）。 */
  overwrite(key: string, value: unknown): void;
}

export function createMemoryChunkBucket(seed?: ReadonlyMap<string, unknown>): MemoryChunkBucket {
  const objects = new Map<string, string>();
  for (const [key, value] of seed ?? []) objects.set(key, JSON.stringify(value));
  return {
    get: (key) => {
      const text = objects.get(key);
      return Promise.resolve(text === undefined ? null : (JSON.parse(text) as unknown));
    },
    firstKey: (prefix) =>
      Promise.resolve([...objects.keys()].sort().find((key) => key.startsWith(prefix)) ?? null),
    put: (key, value) => {
      objects.set(key, JSON.stringify(value));
      return Promise.resolve();
    },
    keys: () => [...objects.keys()].sort(),
    overwrite: (key, value) => {
      objects.set(key, JSON.stringify(value));
    },
  };
}
