/**
 * createCryptoCloidGenerator — HL cloid（128-bit hex）生成器。
 * 用 `globalThis.crypto.getRandomValues`（不引 node:crypto），perps/spot/outcome 共用。
 */
import type { Cloid, CloidGenerator } from "./Cloid";

const HEX = "0123456789abcdef";

export function createCryptoCloidGenerator(): CloidGenerator {
  return {
    next(): Cloid {
      const bytes = new Uint8Array(16);
      globalThis.crypto.getRandomValues(bytes);
      // 0x00 namespace 保留给通用随机 cloid；非零前缀供业务 codec 显式分配。
      bytes[0] = 0;
      let hex = "";
      for (const b of bytes) {
        hex += HEX[(b >> 4) & 0xf];
        hex += HEX[b & 0xf];
      }
      return `0x${hex}`;
    },
  };
}
