/**
 * 票据 × 未决写尝试（ADR-0204 决策 3 及其修订）：回执 `unknown` 后同票据（市场 × 方向）锁死、异票据
 * 不锁；不后台静默解锁——只有显式重查（按原 cloid 跑 `recoverSpotTicket`）得出结论才解锁，且与直接
 * 受理同一条收尾（清草稿）。
 *
 * 测试面 = 成品写动作的 verdict（`disabled` / `reason`）与 `run()`；写口 / 权威读是桩，提交编排与
 * 裁决走真实现（`createSpotTicketExecutor` + `SpotOrderTicketRuntime`）。
 */
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UnresolvedWriteAttempts } from "@sigla/account/testing";
import { L1ActionError, type Cloid } from "@sigla/shared-kernel";
import { ChaseStartupUnconfirmedError } from "@sigla/trading-kernel";

import { SpotMarket } from "../../../domain/entities/SpotMarket";
import type { SpotOrderAuthority } from "../../../domain/order/SpotOrderAuthority";
import type {
  PlaceSpotOrderResult,
  PlaceSpotScaleResult,
  PlaceSpotTwapResult,
  SpotExchangeRepository,
} from "../../../infrastructure/SpotExchangeRepository";
import { createSpotChaseUnknownResolver } from "../spotChaseAuthority";
import type { SpotOrderDraft } from "../SpotOrderAssessment";
import {
  readSpotOrderTicketDraft,
  seedSpotOrderTicketDraft,
  spotOrderTicketState,
} from "../spotOrderTicketState";
import { spotTicketWriteTarget } from "../spotUnresolvedAttempt";
import { createSpotTicketExecutor } from "../submitSpotTicket";
import { SpotOrderTicketRuntime } from "./SpotOrderTicketRuntime";

function spotMarket(name: string, assetIndex: number): SpotMarket {
  return new SpotMarket({
    name,
    tokenIdx: assetIndex,
    assetIndex,
    wsCoin: `@${assetIndex}`,
    szDecimals: 2,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
    isCanonical: false,
    isStrict: false,
  });
}

const HYPE = spotMarket("HYPE", 1035);
const PURR = spotMarket("PURR", 1036);
const CLOID = "0x00000000000000000000000000000001" as Cloid;

/** account 的真账本（身份语义另有自测，ADR-0215）+ 快照别名。 */
function ledgerStub() {
  const ledger = new UnresolvedWriteAttempts(undefined);
  return Object.assign(ledger, { snapshot: () => ledger.getSnapshot() });
}

type Placement = PlaceSpotOrderResult | PlaceSpotScaleResult | PlaceSpotTwapResult;

/** 可控的权威读：每次调用排队，测试按序给出结论。 */
function authorityQueue() {
  const pending: Array<(authority: SpotOrderAuthority) => void> = [];
  const read = vi.fn(() => new Promise<SpotOrderAuthority>((resolve) => pending.push(resolve)));
  const answer = async (authority: SpotOrderAuthority) => {
    await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0));
    pending.shift()?.(authority);
  };
  return { read, answer };
}

let stops: Array<() => void> = [];
afterEach(() => {
  stops.forEach((stop) => stop());
  stops = [];
});

function harness(
  options: {
    readonly market?: SpotMarket;
    readonly draft?: Partial<SpotOrderDraft>;
    readonly ledger?: ReturnType<typeof ledgerStub>;
    readonly submit?: () => Promise<Placement>;
    readonly read?: (cloid: Cloid) => Promise<SpotOrderAuthority>;
  } = {},
) {
  const market = options.market ?? HYPE;
  const ledger = options.ledger ?? ledgerStub();
  const submit = vi.fn(
    options.submit ?? (() => Promise.resolve<Placement>({ cloid: CLOID, status: "unknown" })),
  );
  const repo = {
    submitOrder: submit,
    submitScale: submit,
    submitTwap: submit,
    signerAddress: () => Promise.resolve("0x00000000000000000000000000000000000000aa"),
  } as unknown as SpotExchangeRepository;
  const executor = createSpotTicketExecutor({
    repo,
    runner: null,
    readAuthority: options.read ?? (() => Promise.resolve({ status: "unknown" })),
    isOnline: () => true,
    unresolved: ledger,
  });
  const runtime = new SpotOrderTicketRuntime({
    identity: `unresolved-probe:${market.wsCoin}`,
    unresolved: ledger,
    subscribeInputs: (listener) => ledger.subscribe(listener),
    read: () => ({
      market,
      availableBase: new BigNumber(100),
      availableQuote: new BigNumber(1000),
      maxSlippageBps: 800,
      mid: "20",
      // 与 headless `useSpotOrderTicket` 同一折法：两侧各读本票据写目标。
      unresolved: {
        buy: ledger.isUnresolved(spotTicketWriteTarget(market, "buy")),
        sell: ledger.isUnresolved(spotTicketWriteTarget(market, "sell")),
      },
    }),
    isWriterReady: () => true,
    execute: executor.execute,
    recheck: (side) => executor.recheck(market, side),
  });
  stops.push(runtime.activate());
  seedSpotOrderTicketDraft(
    { orderType: "limit", price: "20", sizeInput: "1", ...options.draft },
    market.wsCoin,
  );
  spotOrderTicketState.setState({ priceSource: { kind: "user" } });
  const action = (side: "buy" | "sell") =>
    runtime.createAction(
      { side, confirmBeforeOrder: false, requestConfirmation: async () => true },
      { gateKind: "Ready", guard: () => true },
    );
  return { runtime, ledger, action, submit };
}

const LOCKED = {
  disabled: false,
  reason: { kind: "action", reason: { focus: "form", issue: { code: "unresolvedAttempt" } } },
};

describe("unknown 后同票据锁、异票据不锁（ADR-0204 决策 3）", () => {
  it("单腿 unknown：同市场同方向锁死且不再发请求；反方向 / 其他市场照常可提交", async () => {
    const ledger = ledgerStub();
    const probe = harness({ ledger });

    expect(await probe.action("buy").run()).toMatchObject({
      result: { status: "unknown", code: "spot.unknown" },
    });

    expect(probe.action("buy")).toMatchObject(LOCKED);
    // 锁死 = 点击只给原因，不发第二次请求。
    expect(await probe.action("buy").run()).toMatchObject({
      reason: { reason: { issue: { code: "unresolvedAttempt" } } },
    });
    expect(probe.submit).toHaveBeenCalledTimes(1);

    expect(probe.action("sell").reason).toBeUndefined();
    // 编辑器是单例：另一市场的票据接管后再读（同一本账）。
    const other = harness({ ledger, market: PURR });
    expect(other.action("buy").reason).toBeUndefined();
  });

  it("成品写动作附该侧解除控制：「我已核实」resolve 后同侧解锁、只解本侧", async () => {
    const probe = harness();
    expect(probe.action("buy").unresolved.isUnresolved).toBe(false);
    await probe.action("buy").run();
    expect(probe.action("buy").unresolved.isUnresolved).toBe(true);
    expect(probe.action("sell").unresolved.isUnresolved).toBe(false);

    probe.action("sell").unresolved.resolve();
    expect(probe.action("buy")).toMatchObject(LOCKED);

    probe.action("buy").unresolved.resolve();
    expect(probe.action("buy").unresolved.isUnresolved).toBe(false);
    expect(probe.action("buy").reason).toBeUndefined();
  });

  it("锁压过草稿问题：改成非法输入也仍报 unresolvedAttempt", async () => {
    const probe = harness();
    await probe.action("buy").run();
    seedSpotOrderTicketDraft({ orderType: "limit", price: "20", sizeInput: "" }, HYPE.wsCoin);
    expect(probe.runtime.read().buy.reason?.code).toBe("unresolvedAttempt");
    expect(probe.action("buy")).toMatchObject(LOCKED);
    // 反方向同一草稿照常报草稿自身的问题。
    expect(probe.runtime.read().sell.reason?.code).toBe("missingSize");
  });

  it.each<[string, Partial<SpotOrderDraft>, Placement, string]>([
    [
      "Scale 不明",
      {
        orderType: "scale",
        scaleStartPrice: "19",
        scaleEndPrice: "18",
        scaleTotalOrders: "2",
        sizeInput: "10",
      },
      {
        kind: "scale",
        outcome: "unknown",
        results: [
          { index: 0, cloid: CLOID, price: "19", size: "1", status: "resting" },
          { index: 1, cloid: CLOID, price: "18", size: "1", status: "unknown" },
        ],
      },
      "spot.scaleUnknown",
    ],
    [
      "TWAP 不明",
      { orderType: "twap", sizeInput: "10", twapRunningMinutes: "30" },
      { kind: "twap", status: "unknown" },
      "spot.twapUnknown",
    ],
  ])("%s 同样登记", async (_case, draft, placement, code) => {
    const probe = harness({ draft, submit: () => Promise.resolve(placement) });
    expect(await probe.action("buy").run()).toMatchObject({ result: { code } });
    expect(probe.action("buy")).toMatchObject(LOCKED);
  });

  it("写口抛 ambiguous（无订单身份）同样登记", async () => {
    const probe = harness({ submit: () => Promise.reject(new TypeError("fetch failed")) });
    expect(await probe.action("buy").run()).toMatchObject({ result: { status: "unknown" } });
    expect(probe.action("buy")).toMatchObject(LOCKED);
  });

  it.each<[string, () => Promise<Placement>]>([
    ["受理", () => Promise.resolve({ cloid: CLOID, status: "resting" })],
    ["拒单", () => Promise.resolve({ cloid: CLOID, status: "error", error: "x" })],
    ["未发出", () => Promise.reject(new L1ActionError("preDispatch", "sign failed"))],
  ])("%s 不登记", async (_case, submit) => {
    const probe = harness({ submit });
    await probe.action("buy").run();
    expect(probe.ledger.snapshot().size).toBe(0);
    expect(probe.action("buy")).not.toMatchObject(LOCKED);
  });
});

describe("只经显式重查解锁（ADR-0204 修订）", () => {
  const OPEN: SpotOrderAuthority = {
    status: "existing",
    orderStatus: "open",
    oid: 7,
    remainingSize: "1",
  };

  it("提交内回读仍不明 ⇒ 登记且留锁：权威源随后已能读到订单也不后台解锁", async () => {
    const read = vi.fn<(cloid: Cloid) => Promise<SpotOrderAuthority>>();
    read.mockResolvedValueOnce({ status: "unknown" });
    read.mockResolvedValue(OPEN);
    const probe = harness({ read });
    expect(await probe.action("buy").run()).toMatchObject({ result: { status: "unknown" } });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(read).toHaveBeenCalledTimes(1);
    expect(probe.action("buy")).toMatchObject(LOCKED);
    expect(readSpotOrderTicketDraft()).toMatchObject({ price: "20", sizeInput: "1" });
  });

  it("显式重查读到订单 ⇒ 解锁且与受理同一条收尾（清草稿），只发出一次提交", async () => {
    const authority = authorityQueue();
    const probe = harness({ read: authority.read });
    const run = probe.action("buy").run();
    await authority.answer({ status: "unknown" }); // 提交内的那次回读
    await run;
    expect(probe.action("buy")).toMatchObject(LOCKED);

    const recheck = probe.runtime.controller.runtime.recoverUnknownOrder();
    expect(probe.runtime.recoveryStatus.getState().isPending).toBe(true);
    await authority.answer(OPEN);

    await expect(recheck).resolves.toMatchObject({ status: "accepted" });
    expect(authority.read).toHaveBeenLastCalledWith(CLOID);
    expect(probe.runtime.recoveryStatus.getState().isPending).toBe(false);
    expect(probe.action("buy").unresolved.isUnresolved).toBe(false);
    // 草稿已清：剩下的只是空草稿自身的问题，不再是未决锁。
    expect(probe.runtime.read().buy.reason?.code).not.toBe("unresolvedAttempt");
    expect(readSpotOrderTicketDraft()).toMatchObject({ sizeInput: "" });
    expect(probe.submit).toHaveBeenCalledTimes(1);
  });

  it("显式重查读到拒单 ⇒ 同样解锁（草稿保留，可改后重提）", async () => {
    const authority = authorityQueue();
    const probe = harness({ read: authority.read });
    const run = probe.action("buy").run();
    await authority.answer({ status: "unknown" });
    await run;

    const recheck = probe.runtime.controller.runtime.recoverUnknownOrder("buy");
    await authority.answer({ status: "rejected", reason: "Insufficient balance" });

    await expect(recheck).resolves.toMatchObject({ status: "rejected" });
    expect(probe.ledger.snapshot().size).toBe(0);
    expect(readSpotOrderTicketDraft()).toMatchObject({ sizeInput: "1" });
  });

  it("显式重查仍不明 ⇒ 留锁", async () => {
    const probe = harness();
    await probe.action("buy").run();

    await expect(probe.runtime.controller.runtime.recoverUnknownOrder()).resolves.toMatchObject({
      status: "unknown",
    });
    expect(probe.action("buy")).toMatchObject(LOCKED);
  });

  it("迟到的旧重查不解除同一票据上后来又登记的另一次未决", async () => {
    const second = "0x00000000000000000000000000000002" as Cloid;
    let cloid = CLOID;
    let calls = 0;
    let lateAnswer: (authority: SpotOrderAuthority) => void = () => undefined;
    // 第 1 次 = 第一笔提交内回读；第 2 次 = 第一笔的显式重查（挂起，由测试迟到地放行）；其余 = unknown。
    const read = vi.fn((_cloid: Cloid) => {
      calls += 1;
      if (calls !== 2) return Promise.resolve<SpotOrderAuthority>({ status: "unknown" });
      return new Promise<SpotOrderAuthority>((resolve) => {
        lateAnswer = resolve;
      });
    });
    const probe = harness({ read, submit: () => Promise.resolve({ cloid, status: "unknown" }) });
    await probe.action("buy").run();

    const stale = probe.runtime.controller.runtime.recoverUnknownOrder();
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    // 重查在途时用户「我已核实」并再交一笔，又落 unknown（登记的是第二笔的 cloid）。
    probe.action("buy").unresolved.resolve();
    cloid = second;
    seedSpotOrderTicketDraft({ orderType: "limit", price: "20", sizeInput: "1" }, HYPE.wsCoin);
    expect(await probe.action("buy").run()).toMatchObject({ result: { status: "unknown" } });
    expect(probe.action("buy")).toMatchObject(LOCKED);

    lateAnswer(OPEN); // 第一笔的重查迟到地读到了订单
    await expect(stale).resolves.toMatchObject({ status: "accepted" });

    expect(probe.action("buy")).toMatchObject(LOCKED);
    expect(probe.ledger.latestCloid(spotTicketWriteTarget(HYPE, "buy"))).toBe(second);
    expect(probe.submit).toHaveBeenCalledTimes(2);
  });

  it("写口抛 ambiguous（无订单身份）⇒ 重查 withheld，不发读、锁不动", async () => {
    const read = vi.fn(() => Promise.resolve<SpotOrderAuthority>({ status: "unknown" }));
    const probe = harness({ submit: () => Promise.reject(new TypeError("fetch failed")), read });
    await probe.action("buy").run();

    await expect(probe.runtime.controller.runtime.recoverUnknownOrder()).resolves.toEqual({
      status: "withheld",
    });
    expect(read).not.toHaveBeenCalled();
    expect(probe.action("buy")).toMatchObject(LOCKED);
  });

  it("Scale 多腿：重查读全部原 cloid，任一腿仍不明即留锁", async () => {
    const second = "0x00000000000000000000000000000002" as Cloid;
    const read = vi.fn((cloid: Cloid) =>
      Promise.resolve<SpotOrderAuthority>(cloid === CLOID ? OPEN : { status: "unknown" }),
    );
    const probe = harness({
      draft: {
        orderType: "scale",
        scaleStartPrice: "19",
        scaleEndPrice: "18",
        scaleTotalOrders: "2",
        sizeInput: "10",
      },
      submit: () =>
        Promise.resolve({
          kind: "scale",
          outcome: "unknown",
          results: [
            { index: 0, cloid: CLOID, price: "19", size: "1", status: "unknown" },
            { index: 1, cloid: second, price: "18", size: "1", status: "unknown" },
          ],
        }),
      read,
    });
    await probe.action("buy").run();
    read.mockClear();

    await expect(probe.runtime.controller.runtime.recoverUnknownOrder()).resolves.toMatchObject({
      status: "unknown",
      code: "spot.scaleUnknown",
    });
    expect(read.mock.calls.map(([cloid]) => cloid)).toEqual([CLOID, second]);
    expect(probe.action("buy")).toMatchObject(LOCKED);
  });

  it("提交内回读已得出结论 ⇒ 回执不是 unknown，从不上锁", async () => {
    const probe = harness({
      read: () =>
        Promise.resolve({ status: "existing", orderStatus: "filled", oid: 7, remainingSize: "0" }),
    });
    expect(await probe.action("buy").run()).toMatchObject({ result: { status: "accepted" } });
    expect(probe.ledger.snapshot().size).toBe(0);
  });

  it("TWAP 无 cloid：重查 withheld，留锁待用户核实", async () => {
    const read = vi.fn(() => Promise.resolve<SpotOrderAuthority>({ status: "unknown" }));
    const probe = harness({
      draft: { orderType: "twap", sizeInput: "10", twapRunningMinutes: "30" },
      submit: () => Promise.resolve({ kind: "twap", status: "unknown" }),
      read,
    });
    await probe.action("buy").run();
    await expect(probe.runtime.controller.runtime.recoverUnknownOrder()).resolves.toEqual({
      status: "withheld",
    });
    expect(read).not.toHaveBeenCalled();
    expect(probe.action("buy")).toMatchObject(LOCKED);
  });

  it("Chase 孤儿腿：启动不明即锁，看守读到权威结论即解锁", async () => {
    const ledger = ledgerStub();
    const { execute } = createSpotTicketExecutor({
      repo: undefined,
      runner: {
        start: () =>
          Promise.reject(
            new ChaseStartupUnconfirmedError("Chase order could not be confirmed.", CLOID),
          ),
      },
      readAuthority: () => Promise.resolve({ status: "unknown" }),
      isOnline: () => true,
      unresolved: ledger,
    });
    const chase = {
      kind: "chase",
      market: HYPE,
      side: "buy",
      size: "1",
      reduceOnly: false,
      boundaryPrice: null,
    } as unknown as Parameters<typeof execute>[0];
    expect(await execute(chase)).toMatchObject({ status: "unknown", code: "spot.unknown" });
    expect(ledger.isUnresolved(spotTicketWriteTarget(HYPE, "buy"))).toBe(true);

    const resolver = createSpotChaseUnknownResolver({
      address: "0x00000000000000000000000000000000000000bb" as never,
      session: { confirmOpen: vi.fn() } as never,
      read: () =>
        Promise.resolve({ status: "existing", orderStatus: "open", oid: 9, remainingSize: "1" }),
      onConcluded: (cloid) => ledger.concludeCloid(cloid),
    });
    await resolver.resolve(HYPE, CLOID);
    expect(ledger.snapshot().size).toBe(0);
  });
});
