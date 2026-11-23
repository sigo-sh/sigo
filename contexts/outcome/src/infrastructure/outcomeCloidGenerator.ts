/**
 * Outcome 下单 cloid 生成器。
 *
 * ⚠️ 与 kernel `createCryptoCloidGenerator` 差一处：未把首字节置 0（kernel 保留 0x00 namespace
 * 给通用随机 cloid、非零前缀留给业务 codec）。切到 kernel 版会改变 outcome 下单 wire 的 `c` 取值分布，
 * 属下单行为变化，须 testnet 跑通后再收敛，故暂留本地实现。
 */
import type { Cloid, CloidGenerator } from "@sigla/shared-kernel";

const HEX = "0123456789abcdef";

export function createCryptoCloidGenerator(): CloidGenerator {
  return {
    next(): Cloid {
      const bytes = new Uint8Array(16);
      globalThis.crypto.getRandomValues(bytes);
      let hex = "";
      for (const b of bytes) {
        hex += HEX[(b >> 4) & 0xf];
        hex += HEX[b & 0xf];
      }
      return `0x${hex}`;
    },
  };
}
