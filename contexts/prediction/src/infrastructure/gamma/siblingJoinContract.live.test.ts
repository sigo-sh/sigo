/**
 * **Live 契约闸**：足球 SPREAD/TOTAL 跨 event 归组依赖的 Gamma 契约（票 06，寻路 findings/g9）。
 *
 * 为什么必须打真上游：这一发的**三条前提全部无文档**，且失效方式**静默**——
 * ① `parent_event_id` 只认重复参（逗号串 422）；② 参名写错**不报错**（驼峰 `parentEventId=` 被静默忽略，
 * 回一批无关行）；③ 子行的 `parentEventId` 恒等于父行 `id`、主行恒空（判别式的全部依据）。
 * mock 测试对这三条全部恒绿：我们自己拼的响应当然长成我们以为的样子。
 *
 * 🔴 **每条都配反向断言**：「请求 200 且回了 N 条」分不出「参数生效」与「参数被吞」。
 *
 * **默认跳过**（ADR-0050/0051 分层：确定性层进 CI、Live 层手动）。
 * 跑法：`LIVE_GAMMA=1 pnpm --filter @sigla/prediction test siblingJoinContract`
 */
import { describe, expect, it } from "vitest";

import { GAME_LINE_MARKET_TYPES } from "../../domain/calculators/game/gameOdds";
import { projectPredictionCard } from "../../domain/calculators/market/predictionCard";
import { GAMMA_BASE_URL, probeJson } from "./client/gammaLiveProbe";
import { fetchSurfaceEvents } from "./fetch/fetchSurface";
import type { GammaEventDto } from "./map/gammaDto";
import { mapGammaEvent } from "./map/mapGammaEvent";
import { needsSiblingLines } from "./map/siblingGameMarkets";

/** 哨兵自己的 lite 形状（不复用 `GammaEventDto`——那是被测对象的一部分）。 */
interface ProbeEvent {
  readonly id: string;
  readonly slug?: string;
  readonly parentEventId?: number | null;
  readonly markets?: readonly { readonly sportsMarketType?: string | null }[];
}

interface KeysetBody {
  readonly events?: readonly ProbeEvent[];
  readonly next_cursor?: string | null;
}

/** 足球联赛档（兄弟 event 只在足球上有，findings/g9 §3；多取几个联赛防某一档当天空盘）。 */
const SOCCER_TAGS = ["ucl", "mls", "epl", "seriea", "laliga"] as const;

/** 拉一档联赛的前 100 行（父行 + 派生子行混装）。 */
async function leagueRows(tagSlug: string): Promise<readonly ProbeEvent[]> {
  const body = await probeJson<KeysetBody>(
    "/events/keyset",
    new URLSearchParams({ tag_slug: tagSlug, closed: "false", limit: "100" }),
  );
  return body.events ?? [];
}

describe.skipIf(!process.env["LIVE_GAMMA"])("足球跨 event 归组的 Gamma 契约（Live）", () => {
  it("🔴 `parentEventId` 判别式：子行恒非空且值 = 某个父行 id、主行恒空", async () => {
    const rows = (await Promise.all(SOCCER_TAGS.map(leagueRows))).flat();
    const children = rows.filter((row) => row.parentEventId != null);
    // 反向断言的前提：这一批里真有派生子行（当天全空的话本用例什么都没证明）
    expect(
      children.length,
      "足球档一条派生子行都没有 —— 上游形态变了，本票的整个前提要复核",
    ).toBeGreaterThan(0);

    const ids = new Set(rows.map((row) => row.id));
    // 子行的 parentEventId 指向的是真存在的父 event（同档里能找到就更强）
    const resolvable = children.filter((row) => ids.has(String(row.parentEventId)));
    expect(resolvable.length).toBeGreaterThan(0);
    // 主行那半：被指向的父行自己一律不带 parentEventId（判别式「主行恒空」）
    const parentIds = new Set(resolvable.map((row) => String(row.parentEventId)));
    for (const row of rows.filter((r) => parentIds.has(r.id))) {
      expect(row.parentEventId ?? null, `父行 ${row.slug} 竟带 parentEventId`).toBeNull();
    }
  }, 120_000);

  it("🔴 批量查询只认**重复参**：逗号串 422、驼峰参名被静默忽略", async () => {
    const rows = (await Promise.all(SOCCER_TAGS.map(leagueRows))).flat();
    const parentIds = [
      ...new Set(
        rows.flatMap((row) => (row.parentEventId != null ? [String(row.parentEventId)] : [])),
      ),
    ].slice(0, 3);
    expect(parentIds.length).toBeGreaterThan(1);

    // ① 重复参：回的行里必须有子行，且每条子行的父都在请求集里
    const search = new URLSearchParams({ include_children: "true", limit: "100" });
    for (const id of parentIds) search.append("parent_event_id", id);
    const body = await probeJson<KeysetBody>("/events/keyset", search);
    const returned = body.events ?? [];
    const children = returned.filter((row) => row.parentEventId != null);
    expect(children.length).toBeGreaterThan(0);
    for (const child of children) expect(parentIds).toContain(String(child.parentEventId));

    // ② 逗号串：422（写成一个参就整发废掉）
    const comma = new URLSearchParams({
      parent_event_id: parentIds.join(","),
      include_children: "true",
    });
    const commaRes = await fetch(`${GAMMA_BASE_URL}/events/keyset?${comma.toString()}`);
    expect(commaRes.status).toBe(422);

    // ③ 驼峰参名**不报错、被静默忽略**：回的是一批与请求无关的行（这正是「参名一个字母都不许改」的理由）
    const camel = new URLSearchParams({ parentEventId: parentIds[0]!, limit: "100" });
    const camelBody = await probeJson<KeysetBody>("/events/keyset", camel);
    const camelRows = camelBody.events ?? [];
    expect(camelRows.length).toBeGreaterThan(0);
    expect(camelRows.every((row) => String(row.parentEventId) === parentIds[0])).toBe(false);
  }, 120_000);

  /**
   * 端到端**归组前 / 归组后对拍**，跑在 `ucl` 档上（唯一实测每场都有兄弟盘的联赛，findings/g9 §4；
   * sports 的 `All` 档按成交量取头部，足球未必在今天的 top-20 里 ⇒ 在那儿断言等于抽奖）。
   *
   * 🔴 **两条前提断言先立**（没有它们，下面两条在「今天这一档没有需要归组的行」时**恒绿**）：
   * ① 归组前真有「画得出 game 行、自身却没有 spread/total」的行；② 同一页里真有**会被吸收**的兄弟行。
   */
  it("🔴 端到端（ucl）：归组前缺两列的行，归组后两列都印得出来，且兄弟行不再单独出行", async () => {
    // 哨兵自己拼查询（与实现的 `gridQuery` 各写各的——共用一份就不是独立复算了）
    const raw = await probeJson<{ data?: readonly ProbeEvent[] }>(
      "/events/pagination",
      new URLSearchParams({
        tag_slug: "ucl",
        closed: "false",
        order: "volume24hr",
        ascending: "false",
        limit: "20",
      }),
    ).then((body) => body.data ?? []);

    const hasLine = (row: ProbeEvent) =>
      (row.markets ?? []).some(
        (m) => m.sportsMarketType != null && GAME_LINE_MARKET_TYPES.has(m.sportsMarketType),
      );
    // 前提 ①：归组前有「该去补两列」的行。⚠️ 这一条**用被测对象自己的 gate**（`needsSiblingLines`）：
    // 手写一份近似判据会把 `ucl-cel1-a-a-…` 这种**对手待定**的占位场（有 moneyline 档、却配不出两队 ⇒
    // 本来就不出卡）算进来，于是断言的是一条谁都没承诺过的命题。「gate 自己恒空」那个风险由紧接着的
    // `>0` 前提兜住。
    const needy = raw.filter((row) => needsSiblingLines(row as unknown as GammaEventDto));
    expect(
      needy.length,
      "ucl 档一条缺 spread/total 的赛盘行都没有 —— 上游形态变了",
    ).toBeGreaterThan(0);
    // 前提 ②：同一页里有**会被吸收**的兄弟行（= 带白名单档、且它的父行正是上面那批 needy）。
    // ⚠️ 判据里的「父行 needy」不能省：父行自己不需要归组时（`ucl-cel1-a-a-…` 那种对手待定的占位场）
    // 我们根本不去查它的兄弟 ⇒ 那条兄弟行照旧留在页上。它属「非-game 派生行」（本就不出卡，归票 G14），
    // 不是本票的去重对象——把它算进来，断言的就是一条本票没承诺的事。
    const needyIds = new Set(needy.map((row) => row.id));
    const absorbable = raw.filter(
      (row) => row.parentEventId != null && hasLine(row) && needyIds.has(String(row.parentEventId)),
    );
    expect(
      absorbable.length,
      "同页一条「父行要归组」的兄弟行都没有 —— 去重那条命题今天量不到",
    ).toBeGreaterThan(0);

    const { events } = await fetchSurfaceEvents("sports", { facet: "ucl", limit: 20 });
    const byId = new Map(events.map((dto) => [dto.id, dto]));

    // 缺两列的行归组后：两列都印得出来（且仍是 game 卡）
    for (const row of needy) {
      const joined = byId.get(row.id);
      if (joined === undefined) continue; // 本地投影/排序把它挤出这一页 —— 不是归组的事
      const card = projectPredictionCard(mapGammaEvent(joined as GammaEventDto)!);
      expect(card?.kind, `${row.slug} 归组后不出 game 卡`).toBe("game");
      expect(card, `${row.slug} 归组后仍缺两列`).toMatchObject({
        spread: expect.anything(),
        total: expect.anything(),
      });
    }
    // 被吸收方不重复出行
    for (const sibling of absorbable) {
      expect(byId.has(sibling.id), `兄弟行 ${sibling.slug} 与主行同时出现在页上`).toBe(false);
    }
  }, 120_000);
});
