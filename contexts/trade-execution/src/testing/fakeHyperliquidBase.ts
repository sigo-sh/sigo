// HL `/info` 预录替身的公共底座：「此刻」、所有者地址与成交行构造器（`fakeHyperliquid.ts` 与
// `fakeHyperliquidActivity.ts` 共用，单独成文件免得两者互相 import）。

/** 所有预录数据的「此刻」：clearinghouseState.time。按时间窗读的夹具都相对它摆放。 */
export const FAKE_HL_NOW = 1_792_774_532_113;
export const FAKE_HL_USER = "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303";

export function fill(
  coin: string,
  side: "B" | "A",
  px: string,
  sz: string,
  fee: string,
  closedPnl: string,
  tid: number,
  time: number,
) {
  return {
    coin,
    px,
    sz,
    side,
    time,
    startPosition: "0.0",
    dir: side === "B" ? "Open Long" : "Close Long",
    closedPnl,
    hash: `0x${tid.toString(16).padStart(64, "0")}`,
    oid: tid,
    crossed: true,
    fee,
    tid,
    feeToken: "USDC",
  };
}
