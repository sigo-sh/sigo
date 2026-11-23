// @vitest-environment jsdom
/**
 * usePredictionAccount + 账户解析 service —— 本票的新接合（ADR-0051 集成层）。
 *
 * 真 runtime + 真 application service + 真 domain 推导；只把**链上**换成可编程 fake reader
 * （照 `usePredictionOrderBook.integration.test.ts` 模板：Provider 只注入可编程 runtime，
 * `createPredictionRuntime` 走真的）。**不采用** funds 侧的 `vi.mock("viem")` 整包
 * 替换风格——那是另一套 seam 打法，跨 context 抄会引入第二种风格。
 *
 * 推导本身已被黄金向量单测钉死（`domain/calculators/polymarketWallets.test.ts`），此处不重复；
 * 这里测的是**接合**：地址推导 → 链上读 → 账户集合 → 官方规则裁决，以及「零签名」这条不变量。
 *
 * fixture 用 findings §3.2 的**真实链上状态**（大佬钱包：Safe 10.00 + UUPS 1.91 并存）。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { PolymarketChainReader } from "../../../application/PolymarketChainReader";
import {
  deriveBeaconDepositWallet,
  deriveSafeWallet,
  deriveUupsDepositWallet,
} from "../../../domain/calculators/account/polymarketWallets";
import { CommentTransport } from "../../../infrastructure/realtime/CommentTransport";
import { CryptoPriceTransport } from "../../../infrastructure/realtime/CryptoPriceTransport";
import { EventTradeTransport } from "../../../infrastructure/realtime/EventTradeTransport";
import type {
  PolymarketSocket,
  PolymarketSocketFactory,
} from "../../../infrastructure/realtime/polymarketSocket";
import { PolymarketTransport } from "../../../infrastructure/realtime/PolymarketTransport";
import { createPredictionRuntime, type PredictionRuntime } from "../../runtime/predictionRuntime";
import { PredictionRuntimeProvider } from "../../runtime/PredictionRuntimeProvider";
import { usePredictionAccount } from "./usePredictionAccount";

/** ⭐ findings §3.2 的真实钱包：Safe 10.00 pUSD + legacy UUPS 1.91 pUSD 同时已激活。 */
const MULTI_ACCOUNT: Address = "0x7FEA6971Eb1663623690Edbb779a05DD9440d824";
/** findings §9.1 的全新 EOA（B 档真钱靶子）：四候选全未部署。 */
const FRESH: Address = "0xf3C8F1547d59eAc81a679d834301A3E2ad5e9Ed0";

/** 本套测试不碰实时面，socket 只为把真 runtime 装起来。 */
class NoopSocket implements PolymarketSocket {
  onopen: (() => void) | null = null;
  onmessage: ((data: string) => void) | null = null;
  onclose: (() => void) | null = null;
  send(): void {
    // 本套测试不发帧。
  }
  close(): void {
    // 本套测试不关连接。
  }
}

let runtime: PredictionRuntime;

/** 可编程链上替身：按地址给「是否部署 / pUSD 原始单位余额」，并记录被问了哪些地址。 */
function fakeReader(
  state: Record<string, { deployed?: boolean; pusd?: bigint }>,
): PolymarketChainReader & { asked: string[] } {
  const asked: string[] = [];
  const lookup = (address: Address) => state[address.toLowerCase()] ?? {};
  return {
    asked,
    areDeployed(addresses) {
      asked.push(...addresses.map((a) => a.toLowerCase()));
      return Promise.resolve(addresses.map((a) => lookup(a).deployed ?? false));
    },
    readPusdBalances(addresses) {
      return Promise.resolve(addresses.map((a) => lookup(a).pusd ?? 0n));
    },
    hasMissingTradingApprovals() {
      return Promise.resolve(false);
    },
  };
}

function makeRuntime(reader: PolymarketChainReader): void {
  const createSocket: PolymarketSocketFactory = () => new NoopSocket();
  runtime = createPredictionRuntime({
    transport: new PolymarketTransport({ createSocket }),
    cryptoPriceTransport: new CryptoPriceTransport({ createSocket }),
    commentTransport: new CommentTransport({ createSocket }),
    eventTradeTransport: new EventTradeTransport({ createSocket }),
    fetchBook: () => Promise.reject(new Error("本套测试不打盘口")),
    chainReader: reader,
  });
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return createElement(
    QueryClientProvider,
    { client },
    createElement(PredictionRuntimeProvider, { deps: { createRuntime: () => runtime } }, children),
  );
}

const render = (owner: Address | undefined) =>
  renderHook(() => usePredictionAccount({ owner }), { wrapper });

beforeEach(() => {
  makeRuntime(fakeReader({}));
});

describe("usePredictionAccount —— 身份门", () => {
  it("owner 未就绪（未登录）→ 不发请求（idle）", async () => {
    const reader = fakeReader({});
    makeRuntime(reader);

    const { result } = render(undefined);

    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(reader.asked).toEqual([]);
  });

  it("🔴 只要一个地址就能解析 —— 全程零签名（ADR-0013 读身份侧）", async () => {
    // 本条是「充值零签名」这条决策的锁：hook 的入参里**没有** signer/TradingSigner，
    // 若哪天有人往这条路上加签名依赖，接口先炸。
    makeRuntime(fakeReader({}));
    const { result } = render(FRESH);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.owner).toBe(FRESH);
  });
});

describe("usePredictionAccount —— ⭐ 账户是复数（findings §3.2 实证回归锁）", () => {
  const state = {
    [deriveUupsDepositWallet(MULTI_ACCOUNT).toLowerCase()]: { deployed: true, pusd: 1_910_000n },
    [deriveSafeWallet(MULTI_ACCOUNT).toLowerCase()]: { deployed: true, pusd: 10_000_000n },
  };

  it("active = 已部署的 legacy UUPS（官方 resolveRequestedWallet 顺序）", async () => {
    makeRuntime(fakeReader(state));
    const { result } = render(MULTI_ACCOUNT);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.active?.address).toBe(deriveUupsDepositWallet(MULTI_ACCOUNT));
    expect(result.current.data?.active?.pusdBalance.toFixed(2)).toBe("1.91");
  });

  it("🔴 Safe 里的 10.00 pUSD 必须出现在 otherFunded —— 官方默认解析看不见它", async () => {
    // 若这条挂了，这位用户登录 Sigla 会看到 1.91、而他实际有 11.91，他会认为 Sigla 弄丢了他的钱。
    makeRuntime(fakeReader(state));
    const { result } = render(MULTI_ACCOUNT);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const other = result.current.data?.otherFunded ?? [];
    expect(other).toHaveLength(1);
    expect(other[0]?.wallet.kind).toBe("gnosis-safe");
    expect(other[0]?.address).toBe(deriveSafeWallet(MULTI_ACCOUNT));
    expect(other[0]?.pusdBalance.toFixed(2)).toBe("10.00");
  });

  it("全部 5 个候选都被问过链上状态（检测便宜 ⇒ 选项 C 成立的前提）", async () => {
    const reader = fakeReader(state);
    makeRuntime(reader);
    const { result } = render(MULTI_ACCOUNT);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(reader.asked).toHaveLength(5);
    expect(reader.asked).toContain(MULTI_ACCOUNT.toLowerCase());
    expect(reader.asked).toContain(deriveSafeWallet(MULTI_ACCOUNT).toLowerCase());
  });
});

describe("usePredictionAccount —— 干净的新用户", () => {
  it("四候选全未部署、余额全 0 → active = BEACON，且不触发任何告知", async () => {
    makeRuntime(fakeReader({}));
    const { result } = render(FRESH);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.active?.address).toBe(deriveBeaconDepositWallet(FRESH));
    expect(result.current.data?.active?.deployed).toBe(false);
    expect(result.current.data?.otherFunded).toEqual([]);
  });

  it("🔴 未部署的 active 也有地址可用 —— 不必先付出任何代价就能开始充值（PRD user story 7）", async () => {
    makeRuntime(fakeReader({}));
    const { result } = render(FRESH);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.active?.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
  });

  it("🔴 B 档实测形态：未部署的 BEACON 上有 2.2 pUSD —— 钱在、合约不在，两个独立事实", async () => {
    makeRuntime(
      fakeReader({
        [deriveBeaconDepositWallet(FRESH).toLowerCase()]: { deployed: false, pusd: 2_200_000n },
      }),
    );
    const { result } = render(FRESH);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.active?.deployed).toBe(false);
    expect(result.current.data?.active?.pusdBalance.toFixed(6)).toBe("2.200000");
  });
});

describe("usePredictionAccount —— 链上读失败", () => {
  it("reader 抛错 → query 落 error（不静默返回一个「余额全 0」的假账户集）", async () => {
    makeRuntime({
      areDeployed: () => Promise.reject(new Error("RPC 挂了")),
      readPusdBalances: () => Promise.resolve([]),
      hasMissingTradingApprovals: () => Promise.resolve(false),
    });
    const { result } = render(FRESH);

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
