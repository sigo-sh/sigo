// 验收 6：模拟策略求值 / 回测的纯计算负载（无 import，Node 侧也能直接加载做基线）。
// 信号层用 JS number；账本层用调用方传入的 BigNumber（对齐 ADR-0226 的精度分层）。

// 确定性伪随机（LCG），生成合成 K 线；沙箱里没有 Math.random
export function genBars(n, seed) {
  let s = seed >>> 0 || 1;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const open = new Float64Array(n);
  const high = new Float64Array(n);
  const low = new Float64Array(n);
  const close = new Float64Array(n);
  let px = 60000;
  for (let i = 0; i < n; i++) {
    const o = px;
    const c = o * (1 + (rnd() - 0.5) * 0.01);
    open[i] = o;
    close[i] = c;
    high[i] = Math.max(o, c) * (1 + rnd() * 0.003);
    low[i] = Math.min(o, c) * (1 - rnd() * 0.003);
    px = c;
  }
  return { open, high, low, close };
}

export function sma(src, len) {
  const out = new Float64Array(src.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < src.length; i++) {
    sum += src[i];
    if (i >= len) sum -= src[i - len];
    if (i >= len - 1) out[i] = sum / len;
  }
  return out;
}

export function ema(src, len) {
  const out = new Float64Array(src.length).fill(NaN);
  const k = 2 / (len + 1);
  let prev = NaN;
  for (let i = 0; i < src.length; i++) {
    prev = Number.isNaN(prev) ? src[i] : src[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

// Wilder RSI（Pine ta.rsi 口径：RMA 平滑）
export function rsi(src, len) {
  const out = new Float64Array(src.length).fill(NaN);
  let up = 0;
  let down = 0;
  for (let i = 1; i < src.length; i++) {
    const ch = src[i] - src[i - 1];
    const u = ch > 0 ? ch : 0;
    const d = ch < 0 ? -ch : 0;
    if (i <= len) {
      up += u / len;
      down += d / len;
    } else {
      up = (up * (len - 1) + u) / len;
      down = (down * (len - 1) + d) / len;
    }
    if (i >= len) out[i] = down === 0 ? 100 : 100 - 100 / (1 + up / down);
  }
  return out;
}

// 单次求值：对整段历史（默认 1000 根）重算 SMA / EMA / RSI，判断交叉，账本层按权益 50% 换算数量
export function evaluateOnce(input, BigNumber) {
  const { close, state } = input;
  const n = close.length;
  const s = sma(close, 20);
  const e = ema(close, 50);
  const r = rsi(close, 14);
  const crossUp = s[n - 2] <= e[n - 2] && s[n - 1] > e[n - 1];
  const crossDown = s[n - 2] >= e[n - 2] && s[n - 1] < e[n - 1];
  const equity = new BigNumber(state?.equity ?? "10000");
  const qty = equity
    .times("0.5")
    .div(close[n - 1])
    .decimalPlaces(4, BigNumber.ROUND_DOWN);
  const fee = qty
    .times(close[n - 1])
    .times("0.00045")
    .decimalPlaces(6, BigNumber.ROUND_UP);
  return {
    last: { sma: s[n - 1], ema: e[n - 1], rsi: r[n - 1] },
    signal: crossUp ? "entry" : crossDown ? "close" : "none",
    qty: qty.toString(),
    fee: fee.toString(),
    // state 原样往返，量 64KB state 的序列化开销
    state: state ?? null,
  };
}

// 单次回测：逐根增量指标 + 简单 SMA/EMA 交叉策略 + 止损 + BigNumber 账本（每根盯市、每 4 根收一次资金费）
export function backtest(input, BigNumber) {
  const { open, low, close } = input;
  const n = close.length;
  const kE = 2 / 51;
  let sum20 = 0;
  let emaPrev = NaN;
  let up = 0;
  let down = 0;
  let prevS = NaN;
  let prevE = NaN;
  let equity = new BigNumber("10000");
  let qty = new BigNumber(0);
  let entry = new BigNumber(0);
  let stop = 0;
  let pendingEntry = false;
  let trades = 0;
  let peak = 10000;
  let maxDd = 0;
  const feeRate = new BigNumber("0.00045");
  const fundingRate = new BigNumber("0.0000125");

  for (let i = 0; i < n; i++) {
    const c = close[i];
    // 上一根收盘发出的市价单按本根开盘价成交
    if (pendingEntry) {
      const px = new BigNumber(open[i]);
      qty = equity.times("0.5").div(px).decimalPlaces(4, BigNumber.ROUND_DOWN);
      entry = px;
      equity = equity.minus(qty.times(px).times(feeRate));
      stop = open[i] * 0.97;
      pendingEntry = false;
      trades += 1;
    }
    // 止损按最低价触发、按触发价成交
    if (qty.gt(0) && low[i] <= stop) {
      const px = new BigNumber(stop);
      equity = equity.plus(qty.times(px.minus(entry))).minus(qty.times(px).times(feeRate));
      qty = new BigNumber(0);
    }
    // 资金费：15m K 线每 4 根跨一次整点
    if (qty.gt(0) && i % 4 === 0) equity = equity.minus(qty.times(c).times(fundingRate));

    // 增量指标
    sum20 += c;
    if (i >= 20) sum20 -= close[i - 20];
    const s = i >= 19 ? sum20 / 20 : NaN;
    emaPrev = Number.isNaN(emaPrev) ? c : c * kE + emaPrev * (1 - kE);
    if (i > 0) {
      const ch = c - close[i - 1];
      const u = ch > 0 ? ch : 0;
      const d = ch < 0 ? -ch : 0;
      if (i <= 14) {
        up += u / 14;
        down += d / 14;
      } else {
        up = (up * 13 + u) / 14;
        down = (down * 13 + d) / 14;
      }
    }
    const r = i >= 14 ? (down === 0 ? 100 : 100 - 100 / (1 + up / down)) : NaN;

    // 收盘求值
    if (!Number.isNaN(prevS)) {
      if (prevS <= prevE && s > emaPrev && r < 70 && qty.isZero()) pendingEntry = true;
      if (prevS >= prevE && s < emaPrev && qty.gt(0)) {
        const px = new BigNumber(c);
        equity = equity.plus(qty.times(px.minus(entry))).minus(qty.times(px).times(feeRate));
        qty = new BigNumber(0);
      }
    }
    prevS = s;
    prevE = emaPrev;

    // 盯市权益 → 最大回撤（报告层用 number 足够）
    const mtm = qty.gt(0) ? equity.plus(qty.times(new BigNumber(c).minus(entry))) : equity;
    const eqNum = mtm.toNumber();
    if (eqNum > peak) peak = eqNum;
    const dd = (peak - eqNum) / peak;
    if (dd > maxDd) maxDd = dd;
  }
  return { bars: n, trades, equity: equity.toFixed(6), maxDd };
}
