/**
 * **Live 契约闸 = `/comments` 四组旋钮的哨兵**（PRD T6，票 12）。
 *
 * 🔴 **这一层不是可选项**：上游对**非法值静默回落 + 200**（`limit=-1` / `offset=-5` / `ascending=maybe`）、
 * 对**任意真实字段名**的 `order` 也返 200、对**未知参数**一律静默吞 ⇒ 我们发过去的四个旋钮**拼错不会有
 * 任何红灯**，只是评论列表悄悄换了一种排法（或者徽章原料整批消失）。确定性层测得了「我们发了什么」、
 * 测不了「上游认不认」——这条是唯一能抓到上游改契约的红灯。
 *
 * 断言七条（每条都**反向可判**，不看「请求成功」这种不分真假的信号）：
 * ① 静默吞控制组：已知不存在的参数与 baseline **逐位相同** ⇒ 证明下面那些「序列不同 = 真生效」的判据有效
 * ② `order` 真生效：`createdAt` 与 `reactionCount` 两档 id 序列不同（且都不等于控制组那次）
 * ③ `get_positions`：开 → `profile.positions` 出现；不传 → 整个键不出现（持仓徽章的全部原料）
 * ④ `holders_only=true`：回来的行**根与回复都**带持仓（我们的 `Holders only` 档全靠它，本地不再过滤）
 * ⑤ `offset` 以**根**为单位翻页且两页无重叠
 * ⑥ `limit` 限的是**根**条数：回复内联 ⇒ **返回数组长度 ≠ limit**（`hasMore` 只能数根的原因）
 * ⑦ `parent_entity_type` 仍是**被校验的**封闭枚举（小写 → 非 200）——挂载体是唯一「拼错就整条流永远空」的参
 *
 * **默认跳过**（ADR-0050/0051 分层：确定性层进 CI、Live 层手动）。
 * 跑法：`LIVE_GAMMA=1 pnpm --filter @sigla/prediction test comments.live`
 */
import { describe, expect, it } from "vitest";

import type { CommentFrame } from "../realtime/commentFrame";
import { CommentTransport } from "../realtime/CommentTransport";
import { createBrowserPolymarketSocket, type PolymarketSocket } from "../realtime/polymarketSocket";
import { COMMENTS_PAGE_LIMIT } from "./fetch/fetchComments";

const GAMMA = "https://gamma-api.polymarket.com/comments";
/** 长寿样本：`brazil-presidential-election`（`/events?order=commentCount` 榜首，15k+ 条）。 */
const EVENT_ID = "45915";
/** updown 的评论流挂载体：`btc-up-or-down-5m` series（我们的主力面，95k+ 条）。 */
const SERIES_ID = "10684";

/** 上游一行（只声明断言要读的字段）。 */
interface LiveComment {
  readonly id: string;
  readonly parentCommentID?: string | null;
  readonly profile?: { readonly positions?: readonly unknown[] } | null;
}

async function comments(params: Record<string, string>): Promise<readonly LiveComment[]> {
  const res = await fetch(`${GAMMA}?${new URLSearchParams(params).toString()}`);
  // 上游不可用 ≠ 契约变更——说清楚，别让网络抖动被读成「Polymarket 改了参数语义」（反之更糟）。
  expect(res.ok, `gamma HTTP ${res.status}: upstream unavailable, not a contract change`).toBe(
    true,
  );
  const body = (await res.json()) as unknown;
  expect(Array.isArray(body), "/comments 仍返裸数组（无信封、无游标）").toBe(true);
  return body as readonly LiveComment[];
}

/** 根评论的 id 序列（排序断言只看根：回复的位次跟着根走）。 */
function rootIds(rows: readonly LiveComment[]): string[] {
  return rows.filter((r) => (r.parentCommentID ?? null) === null).map((r) => r.id);
}

const BASE = {
  parent_entity_type: "Event",
  parent_entity_id: EVENT_ID,
  limit: String(COMMENTS_PAGE_LIMIT),
};

describe.skipIf(!process.env["LIVE_GAMMA"])("`/comments` 四组旋钮的 Gamma 契约（Live）", () => {
  it("① 未知参数仍被静默吞（= 下面那些「序列不同」判据的前提）", async () => {
    const baseline = rootIds(await comments(BASE));
    const withUnknown = rootIds(await comments({ ...BASE, zzz_unknown: "1" }));
    expect(withUnknown).toEqual(baseline);
    expect(baseline.length).toBeGreaterThan(0);
  });

  it("② `order` + `ascending` 真生效（三档两两不同序）", async () => {
    const newest = rootIds(await comments({ ...BASE, order: "createdAt", ascending: "false" }));
    const oldest = rootIds(await comments({ ...BASE, order: "createdAt", ascending: "true" }));
    const mostLiked = rootIds(
      await comments({ ...BASE, order: "reactionCount", ascending: "false" }),
    );

    expect(newest).not.toEqual(oldest);
    expect(newest).not.toEqual(mostLiked);
    // 🔴 `most-liked` 等于上游默认档是**观测不是契约**——这条断言就是那个观测的哨兵，
    // 它红了不代表我们错（我们显式传参），但说明「不传 order 的默认」已经换人了。
    expect(mostLiked).toEqual(rootIds(await comments(BASE)));
  });

  it("③ `get_positions=true` 是持仓徽章原料的唯一开关（不传就整个键不出现）", async () => {
    const withPositions = await comments({
      ...BASE,
      limit: "30",
      get_positions: "true",
      holders_only: "true",
    });
    expect(withPositions.length).toBeGreaterThan(0);
    expect(withPositions.every((row) => Array.isArray(row.profile?.positions))).toBe(true);

    const without = await comments({ ...BASE, limit: "30", holders_only: "true" });
    expect(without.every((row) => row.profile?.positions === undefined)).toBe(true);
  });

  it("④ `holders_only=true` 把**根与回复都**过滤（我们不在本地再筛一遍）", async () => {
    const rows = await comments({
      ...BASE,
      limit: "50",
      get_positions: "true",
      holders_only: "true",
    });
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(
        (row.profile?.positions ?? []).length,
        `comment ${row.id} 无持仓却过了筛`,
      ).toBeGreaterThan(0);
    }
  });

  it("⑤ `offset` 以**根**为单位翻页，两页无重叠", async () => {
    const knobs = { ...BASE, order: "createdAt", ascending: "false" };
    const page0 = rootIds(await comments({ ...knobs, offset: "0" }));
    const page1 = rootIds(await comments({ ...knobs, offset: String(COMMENTS_PAGE_LIMIT) }));

    expect(page0).toHaveLength(COMMENTS_PAGE_LIMIT);
    expect(page1.length).toBeGreaterThan(0);
    expect(page0.filter((id) => page1.includes(id))).toEqual([]);
  });

  it("⑥ `limit` 限的是**根**条数：回复内联 ⇒ 数组长度 ≠ limit（`hasMore` 只能数根）", async () => {
    // 用 series 那条流取样：滚动窗口的评论回复密度高，一页里几乎必有回复。
    const rows = await comments({
      parent_entity_type: "Series",
      parent_entity_id: SERIES_ID,
      limit: String(COMMENTS_PAGE_LIMIT),
      order: "reactionCount",
      ascending: "false",
      get_positions: "true",
    });
    expect(rootIds(rows)).toHaveLength(COMMENTS_PAGE_LIMIT);
    expect(rows.length).toBeGreaterThan(COMMENTS_PAGE_LIMIT);
  });

  it("⑦ `parent_entity_type` 仍是大小写敏感的封闭枚举（小写 → 非 200）", async () => {
    const res = await fetch(
      `${GAMMA}?${new URLSearchParams({ ...BASE, parent_entity_type: "event" }).toString()}`,
    );
    // 归属挂载是唯一「拼错就整条流永远空」的参数 ⇒ 它必须是被校验的，不能是静默吞的那一类。
    expect(res.ok).toBe(false);
  });
});

/**
 * **WS 段**（PRD T6 的另一半 · ADR-0088 D6）——评论频道**文档零记载**（`docs.polymarket.com` 的 WSS
 * 页面只有 `market`/`sports`/`user`/RFQ/perps 系列，检索无 `comment` 命中）⇒ 我们发出去的订阅帧与收回来
 * 的帧形状，**只有实测这一个红灯**。
 *
 * 跑的是**生产那条路**：真 `CommentTransport` 构订阅帧 + 真 `WebSocket`（经生产工厂）+ 真解码器；
 * socket 只被套了一层**旁录**（把原始入站帧抄一份给断言看，不改任何行为）。
 *
 * 🔴 **两条断言刻意分层，因为它们的确定性不同**：
 * - **①「订阅帧被接受」与流量无关**——形状写错时上游**立刻回一条 `Invalid request body`**
 *   （实测：`filters` 传对象即命中）。这是本段唯一恒定的红灯。
 * - **②「帧形状」与流量有关**——评论到达是随机的（实测全局 ~3 帧 / 2 分钟，单实体更稀）⇒
 *   窗口内一条都没来时**不判红**（那是「没人说话」不是「契约变了」），只在真收到时验形状。
 *
 * 🔴 **`parentEntityID` 必须是数字**：实测同一实体传字符串 `"45915"` 的订阅**一帧都收不到**、
 * 且上游不报错（对照组无 filters 同窗口 3 帧）。这正是「订上了但一帧不来」那类静默失败，
 * 故 `CommentTransport` 里那个 `Number(...)` 不是随手写的。
 *
 * 🔴 **`comment_removed` 没有断言**：S2 蹲 3 分钟一次都没撞上 ⇒ 形状**无一手证据**，解码侧按
 * 「对象带 id / 裸 id 串」两种都认写。这里编一条断言只会把猜测固化成契约。
 */
describe.skipIf(!process.env["LIVE_GAMMA"])("评论 WS 频道的未成文契约（Live）", () => {
  it("生产订阅帧被上游接受，且真帧能被解码器吃下", async () => {
    /** 原始入站帧（含我们解码器刻意不吃的 `reaction_*`）——断言 ① 要看的就是它。 */
    const raw: string[] = [];
    const transport = new CommentTransport({
      createSocket: (url) => {
        const base = createBrowserPolymarketSocket(url);
        const tee: PolymarketSocket = {
          send: (data) => base.send(data),
          close: () => base.close(),
          onopen: null,
          onmessage: null,
          onclose: null,
        };
        base.onopen = () => tee.onopen?.();
        base.onmessage = (data) => {
          raw.push(data);
          tee.onmessage?.(data);
        };
        base.onclose = () => tee.onclose?.();
        return tee;
      },
    });

    const frames: CommentFrame[] = [];
    const off = transport.subscribe({ kind: "event", id: EVENT_ID }, (f) => frames.push(f));

    // ① 订阅帧的形状：写错时上游**立刻**回错误体（实测 <1s）。给 10s 余量，与流量无关。
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    const rejected = raw.filter((line) => line.includes("Invalid request body"));
    expect(rejected, "上游拒了我们的订阅帧 ⇒ filters/topic 形状变了").toEqual([]);

    // ② 帧形状：等到有真帧为止（上限 100s）。一条都没来 = 没人说话，不判红。
    const deadline = Date.now() + 100_000;
    while (frames.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    off();

    if (frames.length === 0) {
      // 连 `reaction_*` 都没有 = 这条流本窗口彻底安静；有 raw 无 frames = 只来了我们不吃的类型。
      console.warn(
        `[comments WS] 窗口内无 comment_* 帧（raw=${raw.length}）——不判红，重跑或换更热的实体`,
      );
      return;
    }
    for (const frame of frames) {
      if (frame.kind !== "created") continue;
      expect(frame.comment.id).not.toBe("");
      expect(Number.isNaN(Date.parse(frame.comment.createdAt))).toBe(false);
    }
  }, 150_000);
});
