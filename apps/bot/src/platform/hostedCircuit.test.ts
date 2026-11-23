import { describe, expect, it, vi } from "vitest";

import { hostedSpendQuery, runProviderBalanceCheck } from "./hostedCircuit";

const WEBHOOK = { url: "https://open.feishu.cn/open-apis/bot/v2/hook/x" };

/** DeepSeek `GET /user/balance` 替身（https://api-docs.deepseek.com/api/get-user-balance）+ 飞书替身。 */
function fakeNet(balanceInfos: { currency: string; total_balance: string }[] | null) {
  const alerts: string[] = [];
  const balanceUrls: string[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("feishu")) {
      alerts.push((JSON.parse(String(init?.body)) as { content: { text: string } }).content.text);
      return Response.json({ code: 0 });
    }
    balanceUrls.push(url);
    return balanceInfos === null
      ? new Response("down", { status: 503 })
      : Response.json({ is_available: true, balance_infos: balanceInfos });
  }) as unknown as typeof fetch;
  return { alerts, balanceUrls, fetcher };
}

function check(net: ReturnType<typeof fakeNet>, options: { webhook?: boolean } = {}) {
  return runProviderBalanceCheck({
    apiKey: async () => "sk-platform",
    transport: { baseURLs: {}, fetch: net.fetcher },
    thresholds: { CNY: "50", USD: "7" },
    webhook: options.webhook === false ? undefined : WEBHOOK,
    env: "testnet",
    fetcher: net.fetcher,
  });
}

describe("runProviderBalanceCheck（托管 provider 预付余额告警，按币种比阈值）", () => {
  it("CNY 余额低于 CNY 阈值 → 投飞书（带币种符号、余额与阈值）", async () => {
    const net = fakeNet([{ currency: "CNY", total_balance: "37.50" }]);
    expect(await check(net)).toEqual({
      kind: "low",
      currency: "CNY",
      amount: "37.50",
      threshold: "50",
      alerted: true,
    });
    expect(net.balanceUrls).toEqual(["https://api.deepseek.com/user/balance"]);
    expect(net.alerts).toEqual([expect.stringMatching(/DeepSeek ¥37\.50 < 告警阈值 ¥50/)]);
  });

  it("只有 CNY 且够 → 不告警（SIGLA-2119 现场：¥137 不再误报）；没配 webhook → 只回判定", async () => {
    const enough = fakeNet([{ currency: "CNY", total_balance: "137" }]);
    expect(await check(enough)).toMatchObject({ kind: "ok", currency: "CNY", alerted: false });
    expect(enough.alerts).toEqual([]);
    const low = fakeNet([{ currency: "USD", total_balance: "1" }]);
    expect(await check(low, { webhook: false })).toMatchObject({ kind: "low", alerted: false });
  });

  it("端点失败 → unknown 也告警（硬上限的监视失明要人看）", async () => {
    const net = fakeNet(null);
    expect(await check(net)).toEqual({ kind: "unknown", currencies: [], alerted: true });
    expect(net.alerts).toEqual([expect.stringContaining("查不到")]);
  });

  it("只有未配置币种 → unknown 告警，文案写出实际返回的币种", async () => {
    const net = fakeNet([{ currency: "EUR", total_balance: "100" }]);
    expect(await check(net)).toEqual({ kind: "unknown", currencies: ["EUR"], alerted: true });
    expect(net.alerts).toEqual([expect.stringContaining("实际返回币种：EUR")]);
  });
});

describe("hostedSpendQuery", () => {
  it("只聚合当日 hosted_spend；dataset 名不合法拒绝拼 SQL", () => {
    expect(hostedSpendQuery("sigla_bot_mainnet")).toContain(
      "FROM events.analyticsEngine.sigla_bot_mainnet",
    );
    expect(() => hostedSpendQuery("x; DROP")).toThrow();
  });
});
