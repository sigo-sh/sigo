import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import {
  beatCanaryVerdict,
  beatDelta,
  beatDirection,
  projectCryptoWindow,
  windowOutcome,
} from "./CryptoWindow";

/** 一个 5m 窗口。 */
const WINDOW_END = 1784617200000;
const base = { windowEndMs: WINDOW_END, nowMs: WINDOW_END - 60_000 };

describe("projectCryptoWindow — 四态判据（全部来自服务端字段）", () => {
  it("🔴 `openPrice: null` → **未开始**，不是错误（下注此时是开放的）", () => {
    // 实测的未来窗口响应：{"openPrice":null,"closePrice":null,"completed":false,"incomplete":true}
    // 本仓前科：`/book` 的 404 被一把 catch 归为 error ⇒ 已结算市场显示「取数失败 + 永远点不成功的
    // Retry」。同形状会在这里重演——把「未开始」渲成错误态就等于挡住用户下单。
    const window = projectCryptoWindow({
      openPrice: null,
      closePrice: null,
      completed: false,
      ...base,
    });
    expect(window.phase).toBe("pending");
    expect(window.openPrice).toBeNull();
  });

  it("起始价有值 + 未完成 + 窗口未过 → 直播", () => {
    // 实测：{"openPrice":65869.34813,"closePrice":null,"completed":false,"incomplete":true}
    const window = projectCryptoWindow({
      openPrice: 65869.34813,
      closePrice: null,
      completed: false,
      ...base,
    });
    expect(window.phase).toBe("live");
    expect(window.openPrice!.toFixed()).toBe("65869.34813");
  });

  it("起始价有值 + 未完成 + **窗口已过** → 已到期未结算（曲线冻结、等链上结算）", () => {
    const window = projectCryptoWindow({
      openPrice: 65869.34813,
      closePrice: null,
      completed: false,
      windowEndMs: WINDOW_END,
      nowMs: WINDOW_END + 30_000,
    });
    expect(window.phase).toBe("awaiting");
  });

  it("`completed: true` → 已结算（终局价落地）", () => {
    // 实测：{"openPrice":65866.56833103154,"closePrice":65866.45271609367,"completed":true,"incomplete":false}
    const window = projectCryptoWindow({
      openPrice: 65866.56833103154,
      closePrice: 65866.45271609367,
      completed: true,
      ...base,
    });
    expect(window.phase).toBe("settled");
    expect(window.closePrice!.toFixed()).toBe("65866.45271609367");
  });

  it("`completed` 优先于时钟——服务端说完成了就是完成了，哪怕窗口看着还没过", () => {
    const window = projectCryptoWindow({
      openPrice: 1,
      closePrice: 2,
      completed: true,
      windowEndMs: WINDOW_END,
      nowMs: WINDOW_END - 120_000,
    });
    expect(window.phase).toBe("settled");
  });

  it("非有限数值被当作缺省，不让 NaN 流进图轴", () => {
    const window = projectCryptoWindow({
      openPrice: Number.NaN,
      closePrice: Number.POSITIVE_INFINITY,
      completed: false,
      ...base,
    });
    expect(window.openPrice).toBeNull();
    expect(window.phase).toBe("pending");
  });
});

describe("beatDelta / beatDirection", () => {
  const bn = (n: string) => new BigNumber(n);

  it("差值走 BigNumber，不丢精度", () => {
    const delta = beatDelta(bn("65519.04911"), bn("65301.4767428257"));
    expect(delta!.toFixed()).toBe("217.5723671743");
  });

  it("现价高于 beat → up；低于 → down", () => {
    expect(beatDirection(beatDelta(bn("100"), bn("90")))).toBe("up");
    expect(beatDirection(beatDelta(bn("90"), bn("100")))).toBe("down");
  });

  it("🔴 恰好等于 beat → `flat`，不并进 up", () => {
    // 这一页的语义是「有没有**越过**起点线」——「正好在线上」既不是越过也不是没越过，
    // 染成涨色会误导用户以为已经赢了。
    expect(beatDirection(beatDelta(bn("100"), bn("100")))).toBe("flat");
  });

  it("任一侧缺 → null（壳显 `—`，**不显 0**，US 25）", () => {
    expect(beatDelta(null, bn("100"))).toBeNull();
    expect(beatDelta(bn("100"), null)).toBeNull();
    expect(beatDirection(null)).toBeNull();
  });
});

describe("beatCanaryVerdict — WS 语义金丝雀（PRD D-E 第 ② 层）", () => {
  const START = 1784616300000;
  const pt = (timestampMs: number, price: string) => ({
    timestampMs,
    price: new BigNumber(price),
  });

  it("回填盖到窗口起始秒且两源一致 → match（健康）", () => {
    const points = [pt(START, "65301.4767428257"), pt(START + 1000, "65302.1")];
    expect(beatCanaryVerdict(points, START, new BigNumber("65301.4767428257"))).toBe("match");
  });

  it("🔴 盖到了但背离 → diverged（换源漂移，契约测试抓不到）", () => {
    // 实测两源背离量级是 $50–85（Chainlink vs BTCUSDT）。
    const points = [pt(START, "65301.47")];
    expect(beatCanaryVerdict(points, START, new BigNumber("65370.00"))).toBe("diverged");
  });

  it("回填没盖到起始秒 → no-coverage（绝大多数情况，无信息、不误报）", () => {
    const points = [pt(START + 30_000, "65301.47")];
    expect(beatCanaryVerdict(points, START, new BigNumber("65301.47"))).toBe("no-coverage");
  });

  it("回填点的浮点表示误差不误报（容差比真实漂移小四个数量级）", () => {
    // 回填点没有 e18 定点串、只有有损浮点 ⇒ 末位可能差一点点，这不是漂移。
    const points = [pt(START, "65301.476742825")];
    expect(beatCanaryVerdict(points, START, new BigNumber("65301.4767428257"))).toBe("match");
  });

  it("没有 beat 价可比 → no-coverage（不当成 diverged 误报）", () => {
    expect(beatCanaryVerdict([pt(START, "1")], START, null)).toBe("no-coverage");
  });
});

describe("windowOutcome — 这一页的全部语义", () => {
  const settled = (open: number, close: number) =>
    projectCryptoWindow({
      openPrice: open,
      closePrice: close,
      completed: true,
      ...base,
    });

  it("终局价越过起始价 → up", () => {
    expect(windowOutcome(settled(65866.5, 65900.1))).toBe("up");
  });

  it("终局价跌破起始价 → down", () => {
    // 实测的已结算窗口：open 65866.56833103154 / close 65866.45271609367（跌 0.11）。
    expect(windowOutcome(settled(65866.56833103154, 65866.45271609367))).toBe("down");
  });

  it("恰好持平 → flat（既没越过也没跌破，不渲成任何一方赢）", () => {
    expect(windowOutcome(settled(65866.5, 65866.5))).toBe("flat");
  });

  it("未结算 → null（不猜结果）", () => {
    const live = projectCryptoWindow({
      openPrice: 65866.5,
      closePrice: null,
      completed: false,
      ...base,
    });
    expect(windowOutcome(live)).toBeNull();
  });

  it("已结算但终局价缺失 → null（态是 settled，但没价可判）", () => {
    expect(
      windowOutcome(
        projectCryptoWindow({ openPrice: 65866.5, closePrice: null, completed: true, ...base }),
      ),
    ).toBeNull();
  });
});
