// TIF 档位的壳级呈现词汇——perps（`@sigla/perps` 的 `TifSelection`）与 spot（`@sigla/spot` 的
// `TimeInForce`）各自在内核声明了**逐字相同**的三档 union，壳这一侧只需一份表；`TifCode` 是这
// 两个内核类型的结构别名，不是第三个事实源（两边任一改档位，这里的 Record 会当场 tsc 报错）。
export type TifCode = "Gtc" | "Ioc" | "Alo";

export const TIF_LABEL: Readonly<Record<TifCode, string>> = {
  Gtc: "GTC",
  Ioc: "IOC",
  Alo: "ALO",
};

/** sheet 里的列序照稿（`screen-trade.jsx` L2675）：GTC / ALO / IOC。 */
export const TIF_ORDER: readonly TifCode[] = ["Gtc", "Alo", "Ioc"];
