// 滑块下方等分刻度值（稿 `screen-trade.jsx:885-909`）—— 逐字对齐稿公式
// `[1,2,3,4].reduce((a,i)=>a.concat(round(maxLev*i/4)),[1])`：起点恒 1x，其余四档按 max 的 1/4 递增取整。
// 杠杆是配置整数（非金融金额），普通 number 运算即可（金融算术硬规则不覆盖配置量，同
// `LeverageSheetView` 的 pct↔lev 映射）。
export function leverageTickValues(maxLeverage: number): number[] {
  // maxLeverage < 4 时四舍五入会把某个内部档算到 0（如 maxLeverage=1 时 round(1×1/4)=0）——
  // 杠杆没有 0x，夹到 1 起步；相邻档因此可能撞值（稿公式本身在极小 maxLeverage 下就没打算防这个）。
  return [1, 2, 3, 4].reduce<number[]>(
    (acc, i) => [...acc, Math.max(1, Math.round((maxLeverage * i) / 4))],
    [1],
  );
}
