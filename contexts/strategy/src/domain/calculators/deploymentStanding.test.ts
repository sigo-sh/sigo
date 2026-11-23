import { describe, expect, it } from "vitest";

import type { DeploymentEvent, PauseReason } from "../entities/deployment";
import {
  dailyPnlSummary,
  deploymentStanding,
  marketDataWait,
  positionDriftComparison,
  resumeGate,
  signedPosition,
} from "./deploymentStanding";

// 部署页顶部的数（SIGLA-1882 / SIGLA-1884）：权益相对初始资金的收益、相对启动以来最高收盘权益的回撤、回撤占上限多少。
// 期望值用十进制独立算出（python Decimal）。

describe("deploymentStanding", () => {
  it("收益、自峰值回撤、回撤占上限的比例，百分比 4 位小数", () => {
    expect(
      deploymentStanding({
        initialCapital: "10000",
        equity: "10482.10",
        peakEquity: "10615.80",
        maxDrawdownPct: "20",
      }),
    ).toEqual({
      returnPct: "4.8210",
      returnAbs: "482.1",
      drawdownPct: "1.2594",
      capUsedPct: "6.2972",
      stopEquity: "8492.64",
    });
  });

  it("权益高过记下的峰值（峰值只按收盘更新）：回撤记 0，不出负数", () => {
    expect(
      deploymentStanding({
        initialCapital: "10000",
        equity: "10700",
        peakEquity: "10615.80",
        maxDrawdownPct: "20",
      }),
    ).toEqual({
      returnPct: "7.0000",
      returnAbs: "700",
      drawdownPct: "0.0000",
      capUsedPct: "0.0000",
      stopEquity: "8560",
    });
  });

  it("不设上限：没有占比；跳空越过上限：占比如实超过 100（画条时由壳截到满格）", () => {
    const base = { initialCapital: "10000", equity: "7900", peakEquity: "10000" };
    expect(deploymentStanding({ ...base, maxDrawdownPct: null })).toEqual({
      returnPct: "-21.0000",
      returnAbs: "-2100",
      drawdownPct: "21.0000",
      capUsedPct: null,
      stopEquity: null,
    });
    expect(deploymentStanding({ ...base, maxDrawdownPct: "20" }).capUsedPct).toBe("105.0000");
  });
});

describe("deploymentStanding · 边界", () => {
  it("峰值与权益都是 0（上游缺数）：回撤记 0，不把 NaN 交给界面", () => {
    expect(
      deploymentStanding({
        initialCapital: "10000",
        equity: "0",
        peakEquity: "0",
        maxDrawdownPct: "20",
      }),
    ).toEqual({
      returnPct: "-100.0000",
      returnAbs: "-10000",
      drawdownPct: "0.0000",
      capUsedPct: "0.0000",
      stopEquity: null,
    });
  });
});

describe("resumeGate", () => {
  // 服务端恢复时看的是当下状况（结果不明的单子、委托、偏差），不看当初的暂停原因：原因只决定先走哪条路和提醒什么，不把按钮锁死
  it("暂停原因决定先走哪条路、要不要提醒（spec §11.5 / §11.6）", () => {
    const paused = (pauseReason: PauseReason) => resumeGate({ status: "paused", pauseReason });
    expect(paused("user")).toEqual({ kind: "resume", caution: null });
    expect(paused("errors")).toEqual({ kind: "resume", caution: null });
    expect(paused("dormant")).toEqual({ kind: "resume", caution: null });
    expect(paused("rejections")).toEqual({ kind: "resume", caution: null });
    expect(paused("drift")).toEqual({ kind: "review_drift" });
    expect(paused("delegation_expiring")).toEqual({
      kind: "resume",
      caution: "delegation_expiring",
    });
    expect(paused("delegation_revoked")).toEqual({ kind: "resume", caution: "delegation_revoked" });
    expect(paused("unknown")).toEqual({ kind: "resume", caution: "unknown" });
  });

  it("没在暂停：没有恢复这回事", () => {
    expect(resumeGate({ status: "running", pauseReason: null })).toEqual({ kind: "none" });
    expect(resumeGate({ status: "stopped", pauseReason: null })).toEqual({ kind: "none" });
  });
});

describe("marketDataWait", () => {
  // SIG-220：等主 K 线超过阈值时记一条 waiting 的 bars_missing；游标推进到它等的那根或更晚即解除
  const waiting: DeploymentEvent = {
    kind: "bars_missing",
    time: 5_000,
    from: 3_000,
    to: 4_000,
    waiting: true,
  };
  const skipped: DeploymentEvent = { kind: "bars_missing", time: 6_000, from: 3_000, to: 4_000 };

  it("运行中、游标还没到等的那根：在等，给出那根的开盘时刻", () => {
    expect(marketDataWait({ status: "running", cursor: 2_000 }, [waiting])).toEqual({
      from: 3_000,
    });
  });

  it("游标到了等的那根或更晚：不再等", () => {
    expect(marketDataWait({ status: "running", cursor: 3_000 }, [waiting])).toBeNull();
  });

  it("只看最近一条 bars_missing：之后已跨过去接着推进，不算在等", () => {
    expect(marketDataWait({ status: "running", cursor: 2_000 }, [skipped, waiting])).toBeNull();
  });

  it("暂停 / 停止的部署不提示", () => {
    expect(marketDataWait({ status: "paused", cursor: 2_000 }, [waiting])).toBeNull();
    expect(marketDataWait({ status: "stopped", cursor: 2_000 }, [waiting])).toBeNull();
  });
});

describe("dailyPnlSummary", () => {
  it("最好、最差的一天与上涨天数（0 不算上涨）", () => {
    const day = (pnl: string, index: number) => ({ day: index * 86_400_000, pnl });
    expect(dailyPnlSummary(["18.4", "-22.8", "0", "61.2"].map(day))).toEqual({
      best: "61.2",
      worst: "-22.8",
      upDays: 2,
      days: 4,
    });
  });

  it("还没有一天：最好最差都没有", () => {
    expect(dailyPnlSummary([])).toEqual({ best: null, worst: null, upDays: 0, days: 0 });
  });
});

describe("signedPosition", () => {
  it("有符号数量（多正空负）→ 方向与数量；0 = 没有仓位", () => {
    expect(signedPosition("0.052")).toEqual({ direction: "long", size: "0.052" });
    expect(signedPosition("-1.25")).toEqual({ direction: "short", size: "1.25" });
    expect(signedPosition("0")).toEqual({ direction: null, size: "0" });
  });
});

describe("deploymentStanding · 金额", () => {
  it("绝对收益 = 权益 − 初始资金；触发停止的权益线 = 峰值 × (1 − 上限%)", () => {
    const standing = deploymentStanding({
      initialCapital: "10000",
      equity: "10482.10",
      peakEquity: "10615.80",
      maxDrawdownPct: "20",
    });
    expect(standing.returnAbs).toBe("482.1");
    expect(standing.stopEquity).toBe("8492.64");
  });

  it("亏损为负；不设上限没有停止线", () => {
    const standing = deploymentStanding({
      initialCapital: "10000",
      equity: "7900",
      peakEquity: "10000",
      maxDrawdownPct: null,
    });
    expect(standing.returnAbs).toBe("-2100");
    expect(standing.stopEquity).toBeNull();
  });
});

describe("positionDriftComparison：仓位偏差 sheet 的对比与说明行（SIGLA-2053，稿 mobile-deployment-sheet-drift）", () => {
  it("策略之外加仓：数量、开仓价不同，方向一样；说明 = 买入了差额", () => {
    expect(
      positionDriftComparison(
        { size: "0.052", entryPrice: "98420" },
        { size: "0.08", entryPrice: "99105.3" },
      ),
    ).toEqual({
      recorded: { direction: "long", size: "0.052" },
      actual: { direction: "long", size: "0.08" },
      differs: { side: false, size: true, entryPrice: true },
      change: { kind: "bought", size: "0.028" },
    });
  });

  it("策略之外部分平仓：开仓价数值相同（写法不同也算相同）；说明 = 卖出了差额", () => {
    expect(
      positionDriftComparison(
        { size: "0.052", entryPrice: "98420" },
        { size: "0.02", entryPrice: "98420.0" },
      ),
    ).toMatchObject({
      differs: { side: false, size: true, entryPrice: false },
      change: { kind: "sold", size: "0.032" },
    });
  });

  it("从空仓被开了仓、空单被买回一部分：都是买入", () => {
    expect(
      positionDriftComparison(
        { size: "0", entryPrice: null },
        { size: "0.01", entryPrice: "86000" },
      ),
    ).toMatchObject({
      differs: { side: true, size: true, entryPrice: true },
      change: { kind: "bought", size: "0.01" },
    });
    expect(
      positionDriftComparison(
        { size: "-0.5", entryPrice: "3400" },
        { size: "-0.2", entryPrice: "3400" },
      ),
    ).toMatchObject({ change: { kind: "bought", size: "0.3" } });
  });

  it("反手到空单：方向不同，数量按绝对值比；说明 = 卖出了差额", () => {
    expect(
      positionDriftComparison(
        { size: "0.05", entryPrice: "98000" },
        { size: "-0.05", entryPrice: "97000" },
      ),
    ).toMatchObject({
      differs: { side: true, size: false, entryPrice: true },
      change: { kind: "sold", size: "0.1" },
    });
  });

  it("策略之外全平：三项都不同；说明 = 全平，数量 = 部署记录的仓位", () => {
    expect(
      positionDriftComparison(
        { size: "-1.25", entryPrice: "3400" },
        { size: "0", entryPrice: null },
      ),
    ).toEqual({
      recorded: { direction: "short", size: "1.25" },
      actual: { direction: null, size: "0" },
      differs: { side: true, size: true, entryPrice: true },
      change: { kind: "closed", size: "1.25" },
    });
  });
});
