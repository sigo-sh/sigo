// 契约样例的共用夹具（ADR-0319 §5：兼容测试拿样例跨版本互解）。只放线格式的最小真实形状。

export const exampleMarket = {
  id: "540816",
  conditionId: "0xabc123",
  outcomes: '["Yes", "No"]',
  clobTokenIds:
    '["71321045679252212594626385532706912750332728571942532289631379312455583992563", "52114319501245915516055106046884209969926127482827954674443846427813813222426"]',
  outcomePrices: '["0.62", "0.38"]',
  closed: false,
  active: true,
};

export const exampleEvent = {
  id: "23656",
  slug: "will-btc-hit-150k-in-2026",
  title: "Will BTC hit $150k in 2026?",
  image: "https://example.com/btc.png",
  endDate: "2026-12-31T00:00:00Z",
  volume: 12345678.9,
  volume24hr: 234567.1,
  liquidity: 456789,
  negRisk: false,
  closed: false,
  tags: [{ slug: "crypto" }, { slug: "bitcoin" }],
  markets: [exampleMarket],
};

/** 只带必填字段的事件（线格式下限：新壳打旧 Worker 时缺字段也得能解）。 */
export const exampleEventFloor = { id: "1", slug: "floor" } as const;
