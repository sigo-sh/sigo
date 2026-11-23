/**
 * **Live 契约闸**：Data API 的 `/positions` `/activity` `/holders` 是否仍长成 `mapPosition` /
 * `mapActivity` / `mapHolder` 认得的样子。
 *
 * 为什么必须有这道闸：这两个 mapper 对**每一个字段都做了兜底**（`dto.size ?? 0`、
 * `dto.icon || null`……）——那是为了「一行的瑕疵不该让整页炸」而刻意为之的健壮性，但它同时意味着
 * **字段改名不会报错、只会静默变成 0 / null**。持仓页会照常渲染，只是所有数字都成了 0。
 * 加上 e2e 的确定性层拿的是**我们自己写的夹具**（形状由我们冻结），线上改名在整条测试链里
 * **没有任何一层会红**。只有打真环境的闸能发现。
 *
 * 同源教训：本仓被 beta SDK 的 `AssetType` 幽灵导出坑过（d.ts 承诺、js 摇掉 ⇒ typecheck 绿 +
 * mock 测试绿 + 生产炸）。**照 d.ts / 照自己的夹具写测试，测的是自己的想象。**
 *
 * **默认跳过**（ADR-0050/0051 分层：确定性层进 CI、Live 层手动）——CI 不该依赖外网。
 * 跑法：`LIVE_DATA_API=1 pnpm --filter @sigla/prediction test dataApiContract`
 */
import { describe, expect, it } from "vitest";

/**
 * 一个**公开的** whale 代理钱包（`.env.example` 的 `POLYMARKET_DEBUG_ADDRESS`，ADR-0066 记它
 * 本身是 type-1 proxy ⇒ 持仓真在它身上）。选它是因为需要**非空**样本：空数组验不出字段形状。
 * 它清仓了就该换一个——那属于夹具维护，不是契约破裂。
 */
const WHALE = "0x204f72f35326db932158cba6adff0b9a1da95e14";

const BASE = "https://data-api.polymarket.com";

/** 只为解析「我方 `clobTokenId` 是什么」——定侧 join 的另一半事实住在 Gamma，不在 Data API。 */
const GAMMA_BASE = "https://gamma-api.polymarket.com";

async function getJson(url: string): Promise<readonly Record<string, unknown>[]> {
  const res = await fetch(url);
  expect(res.ok).toBe(true);
  return (await res.json()) as readonly Record<string, unknown>[];
}

/** 断言字段在场且非 null——**类型不断言死**（线上数值字段在 number / 字符串数字之间漂过，
 *  entity 的 `safeBN` 本就两者都收；钉死类型只会制造假红）。 */
function expectPresent(row: Record<string, unknown>, fields: readonly string[]): void {
  for (const field of fields) {
    expect(
      row,
      `缺字段 \`${field}\`——mapper 会静默兜底成 0/null，页面照常渲染但数字全错`,
    ).toHaveProperty(field);
  }
}

describe.skipIf(!process.env["LIVE_DATA_API"])("Data API 契约（Live）", () => {
  it("/positions 仍带 `mapPosition` 消费的全部字段", async () => {
    const rows = await getJson(`${BASE}/positions?user=${WHALE}&sizeThreshold=0&limit=5&offset=0`);
    expect(rows.length).toBeGreaterThan(0);

    // 与 `mapPosition` 的读取面一一对应（改这里就要改那里）。
    expectPresent(rows[0]!, [
      "asset", // identity：缺它整行被丢弃
      "conditionId",
      "size",
      "avgPrice",
      "initialValue",
      "currentValue",
      "cashPnl",
      "percentPnl",
      "totalBought",
      "realizedPnl",
      "curPrice",
      "redeemable",
      "title",
      "icon",
      "eventSlug",
      "outcome",
    ]);
  });

  it("/activity 仍带 `mapActivity` 消费的全部字段", async () => {
    const rows = await getJson(`${BASE}/activity?user=${WHALE}&limit=5&offset=0`);
    expect(rows.length).toBeGreaterThan(0);

    expectPresent(rows[0]!, [
      "type",
      "timestamp",
      "conditionId",
      "size",
      "usdcSize",
      "price",
      "side",
      "asset",
      "outcome",
      "title",
      "icon",
      "eventSlug",
      "transactionHash",
    ]);
  });

  /**
   * 🔴 `proxyWallet` 是**查询参数的回显、不是事实**（CONTEXT.md §`proxyWallet` 是个谎）——
   * ACL 边界一次性丢弃它。这条闸盯的是「它还是回显吗」：哪天它开始回**别的**地址，
   * 说明语义变了，丢弃的决定就要重审。
   */
  it("`proxyWallet` 仍只是查询参数的回显", async () => {
    const rows = await getJson(`${BASE}/positions?user=${WHALE}&sizeThreshold=0&limit=1&offset=0`);
    expect(String(rows[0]?.["proxyWallet"]).toLowerCase()).toBe(WHALE.toLowerCase());
  });

  /**
   * Top Holders 面**浏览器直连**（ADR-0065 A-20.1）⇒ 没有 BFF、也就没有 WireGate 可挂。这一条是
   * 「只守顶层等于漏」在本轮的等价物：`mapHolder` 同样对每个字段兜底，字段改名只会静默变成 0 / null /
   * 「Anon」，页面照常渲染。
   *
   * ⚠️ **官方 OpenAPI 的 `limit` 写 `maximum: 20` 是错的**——实测 500 才是硬顶（21 / 100 都照给）。
   * 本轮只要 8 吃不到这个差，记在这里防日后有人照文档把上限写死。
   */
  it("/holders 仍带 `mapHolder` 消费的全部字段，且单 market 出 2 组、组内按 `amount` 降序", async () => {
    // 长周期 binary 盘（`will-the-us-invade-iran-before-2027`）：选它是因为需要**非空且不衰减**的样本
    // ——updown 那种分钟级窗口结束后赢家组会被赎回衰减掉，会把「单 market 出 2 组」这条断言变成偶发红。
    const conditionId = "0x5db999fad322cea2914535aae5517060c3f80ad6d8c0231cde2124a434d16846";
    const groups = await getJson(`${BASE}/holders?market=${conditionId}&limit=5&minBalance=1`);

    // 二元 market 的两个 outcome token 各一组。**组序不可依赖**（下游一律 join `token`）。
    expect(groups).toHaveLength(2);

    for (const group of groups) {
      expectPresent(group, ["token", "holders"]);
      const holders = group["holders"] as readonly Record<string, unknown>[];
      expect(holders.length).toBeGreaterThan(0);

      // 与 `mapHolder` 的读取面一一对应（改这里就要改那里）。
      expectPresent(holders[0]!, [
        "proxyWallet", // 唯一可靠身份
        "name",
        "pseudonym",
        "displayUsernamePublic",
        "profileImage",
        "amount",
      ]);

      // 🔴 `amount` 是数值且**已是人类刻度**（不 ÷1e6）：份额跌到 <1 说明上游换了 6 位定点表示。
      const amounts = holders.map((row) => Number(row["amount"]));
      expect(amounts.every((amount) => Number.isFinite(amount) && amount >= 1)).toBe(true);
      // 组内严格降序 ⇒ 客户端不重排。这条一旦翻，`projectHolderColumns` 的保序就成了「按上游乱序印」。
      expect([...amounts].sort((a, b) => b - a)).toEqual(amounts);
    }
  });

  /**
   * 🔴 **定侧那条 join 的跨形态闸**：`projectHolderColumns` 全靠「`group.token` ≡ 我方 `clobTokenId`」
   * 成立，而这条等式**只在 updown / binary 上实测过**（PRD S8）——`game` / `multi` 上是推定。推定错的
   * 表现是**静默两列全空**（join 一条都不中），不报错、不红灯。
   *
   * 故此处**动态解析**样本而非硬编码：赛事盘分钟级结束，钉死一个 conditionId 必然烂掉。取不到候选就
   * **红**（不 skip）——静默跳过等于这道闸不存在。
   */
  it("🔴 `group.token` ≡ Gamma `clobTokenIds`（game / multi 两种未验过的形态）", async () => {
    for (const query of [
      // game：赛事决胜盘（`sportsMarketType === "moneyline"`）。
      "tag_slug=games&closed=false&limit=20&order=volume&ascending=false",
      // multi：negRisk 事件下的一个成员 market（每个成员各自是独立二元盘）。
      "slug=michigan-democratic-senate-primary-winner",
    ]) {
      const events = (await getJson(`${GAMMA_BASE}/events?${query}`)) as readonly {
        readonly markets?: readonly Record<string, unknown>[];
      }[];
      const market = events
        .flatMap((event) => event.markets ?? [])
        .find((m) => String(m["clobTokenIds"] ?? "").length > 2 && Boolean(m["conditionId"]));
      expect(market, `${query} 取不到候选 market——闸失去意义，换 query 而不是 skip`).toBeDefined();

      const clobTokenIds = JSON.parse(String(market!["clobTokenIds"])) as readonly string[];
      const groups = await getJson(
        `${BASE}/holders?market=${String(market!["conditionId"])}&limit=3&minBalance=1`,
      );
      expect(groups.length).toBeGreaterThan(0);
      // join 的键必须逐个落在我方 token 上。一条都不中 = 定侧全线失效 = 两列全空。
      expect(groups.every((group) => clobTokenIds.includes(String(group["token"])))).toBe(true);
    }
  });
});
