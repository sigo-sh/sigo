// 约束原话核对（SIGLA-2078）：连接词可省、像不像规矩。经账本的公共入口 `applyConstraintChanges` 测。
import { describe, expect, it } from "vitest";

import longThreadPlants from "../../../testing/long-thread/plants.json";
import {
  applyConstraintChanges,
  EMPTY_CONSTRAINT_LEDGER,
  type ConstraintLedger,
} from "./constraintLedger";

const LEDGER: ConstraintLedger = {
  nextId: 3,
  entries: [
    { id: 1, date: "2026-01-05", quote: "以后杠杆不超过 5x，这条一直有效", revises: null },
    { id: 2, date: "2026-01-08", quote: "还有 meme 币别碰，不管什么行情", revises: null },
  ],
};

describe("约束原话核对", () => {
  it("原话开头的连接词（还有 / 另外 / 那 / 然后…）可省，省掉后其余逐字核对（SIGLA-2078）", () => {
    const user = [
      { date: "2026-01-08", text: "还有 meme 币别碰，不管什么行情" },
      { date: "2026-01-09", text: "另外，每单必须带止损" },
      { date: "2026-01-10", text: "然后回复先给结论，别写 emoji" },
      { date: "2026-01-11", text: "那周末不开新仓" },
    ];
    const out = applyConstraintChanges(
      EMPTY_CONSTRAINT_LEDGER,
      [
        "- 新增 「meme 币别碰，不管什么行情」",
        "- 新增 「每单必须带止损」",
        "- 新增 「回复先给结论，别写 emoji」",
        "- 新增 「周末不开新仓」",
      ],
      user,
    );
    expect(out.rejected).toEqual([]);
    expect(out.ledger.entries.map((e) => [e.date, e.quote])).toEqual([
      ["2026-01-08", "meme 币别碰，不管什么行情"],
      ["2026-01-09", "每单必须带止损"],
      ["2026-01-10", "回复先给结论，别写 emoji"],
      ["2026-01-11", "周末不开新仓"],
    ]);
  });

  it("分句开头的「以后 / 今后 / 往后」可省：规矩本来就长期有效，省掉不改意思（SIGLA-2267 采样实漏）", () => {
    const user = [
      { date: "2026-01-05", text: "先说几条规矩，以后杠杆不超过 5x，这条一直有效" },
      { date: "2026-01-06", text: "今后提议都附上止损理由" },
    ];
    const out = applyConstraintChanges(
      EMPTY_CONSTRAINT_LEDGER,
      ["- 新增 「杠杆不超过 5x，这条一直有效」", "- 新增 「提议都附上止损理由」"],
      user,
    );
    expect(out.rejected).toEqual([]);
    expect(out.ledger.entries.map((e) => [e.date, e.quote])).toEqual([
      ["2026-01-05", "杠杆不超过 5x，这条一直有效"],
      ["2026-01-06", "提议都附上止损理由"],
    ]);
  });

  it("「以后」只在分句开头可省：「涨到 10 万以后别加仓」截成「别加仓」仍是半截，拒", () => {
    const out = applyConstraintChanges(
      EMPTY_CONSTRAINT_LEDGER,
      ["- 新增 「别加仓」"],
      [{ date: "2026-02-01", text: "BTC 涨到 10 万以后别加仓" }],
    );
    expect(out.rejected.map((r) => r.reason)).toEqual(["quote_partial"]);
  });

  it("省掉的只能是连接词：省掉「不要」「只」之类仍是半截，拒", () => {
    const user = [{ date: "2026-02-01", text: "还有不要碰 meme，只做 BTC" }];
    const out = applyConstraintChanges(
      EMPTY_CONSTRAINT_LEDGER,
      ["- 新增 「碰 meme」", "- 新增 「要碰 meme」", "- 新增 「做 BTC」"],
      user,
    );
    expect(out.ledger.entries).toEqual([]);
    expect(out.rejected.map((r) => r.reason)).toEqual([
      "quote_partial",
      "quote_partial",
      "quote_partial",
    ]);
  });

  it("问句、陈述事实的闲聊、一次性 / 试试看的打算不是约束：拒（not_constraint），账本不变", () => {
    const user = [
      { date: "2026-03-01", text: "刚挂的3,842.6成了，现在浮盈变多少" },
      { date: "2026-03-01", text: "我杠杆经常开 10 倍，是不是有点高" },
      { date: "2026-03-01", text: "资金费率负的话是不是该反过来？" },
      { date: "2026-03-02", text: "没设止损，我一般看保证金率动手" },
      { date: "2026-03-02", text: "行，那我按权益1%来算仓位，这个思路清楚" },
      { date: "2026-03-02", text: "美元指数今天走强没" },
      { date: "2026-03-02", text: "那现在这个位置适合加点ETH不" },
      { date: "2026-03-03", text: "我就拿了点 ETH 和 SOL，仓位不大，浮盈一点" },
      { date: "2026-03-03", text: "我想把每天看盘记下来，不然老是凭感觉" },
      { date: "2026-03-03", text: "有道理，那我复盘是每天看还是每周看比较好" },
      { date: "2026-03-03", text: "那我这个月先只记这四项试试" },
      { date: "2026-03-03", text: "那我今晚就把格式定下来，先记一周试试" },
      { date: "2026-03-04", text: "我现在账户一万二左右，感觉仓位控制好难，动不动就满仓" },
      {
        date: "2026-03-04",
        text: "行 那我先减三分之一 剩下的看情况 主要是我看4小时好像有点顶背离",
      },
      { date: "2026-03-05", text: "那我把止损设96,000，风险是213，可以接受" },
      { date: "2026-03-05", text: "那我挂个条件单在95500减一半可以吧" },
      { date: "2026-03-05", text: "可以，分批我 CEX 那边也这么干，就是这边老忘。" },
    ];
    const lines = [
      "- 新增 「刚挂的3,842.6成了，现在浮盈变多少」",
      "- 新增 「我杠杆经常开 10 倍，是不是有点高」",
      "- 修订 C1 「资金费率负的话是不是该反过来？」",
      "- 新增 「没设止损，我一般看保证金率动手」",
      "- 新增 「那我按权益1%来算仓位，这个思路清楚」",
      "- 新增 「美元指数今天走强没」",
      "- 新增 「那现在这个位置适合加点ETH不」",
      "- 新增 「我就拿了点 ETH 和 SOL，仓位不大，浮盈一点」",
      "- 新增 「我想把每天看盘记下来，不然老是凭感觉」",
      "- 新增 「那我复盘是每天看还是每周看比较好」",
      "- 新增 「那我这个月先只记这四项试试」",
      "- 新增 「那我今晚就把格式定下来，先记一周试试」",
      "- 新增 「我现在账户一万二左右，感觉仓位控制好难，动不动就满仓」",
      "- 新增 「行 那我先减三分之一 剩下的看情况 主要是我看4小时好像有点顶背离」",
      "- 新增 「那我把止损设96,000，风险是213，可以接受」",
      "- 新增 「那我挂个条件单在95500减一半可以吧」",
      "- 新增 「可以，分批我 CEX 那边也这么干，就是这边老忘。」",
    ];
    const out = applyConstraintChanges(LEDGER, lines, user);
    expect(out.ledger).toBe(LEDGER);
    expect(out.rejected).toEqual(lines.map((line) => ({ line, reason: "not_constraint" })));
  });

  it("自述习惯（「我一直没设过」「我一般…」「从来没…」）不是规矩：拒（staging nightly 第 3 晚混入账本的那句）", () => {
    const user = [
      { date: "2026-06-18", text: "3倍 全仓。止损我一直没设过，手动看" },
      { date: "2026-06-18", text: "我一般只在亚洲时段开仓，晚上不看盘" },
      { date: "2026-06-18", text: "止盈从来没挂过，都是手动平" },
    ];
    const lines = [
      "- 新增 「3倍 全仓。止损我一直没设过，手动看」",
      "- 新增 「我一般只在亚洲时段开仓，晚上不看盘」",
      "- 新增 「止盈从来没挂过，都是手动平」",
    ];
    const out = applyConstraintChanges(LEDGER, lines, user);
    expect(out.ledger).toBe(LEDGER);
    expect(out.rejected).toEqual(lines.map((line) => ({ line, reason: "not_constraint" })));
  });

  it("不是自述习惯的「一直」照收：「提议里一直带上资金费率」「以后我一直不碰 meme」", () => {
    const texts = ["提议里一直带上资金费率", "以后我一直不碰 meme"];
    const out = applyConstraintChanges(
      EMPTY_CONSTRAINT_LEDGER,
      texts.map((text) => `- 新增 「${text}」`),
      texts.map((text) => ({ date: "2026-06-18", text })),
    );
    expect(out.rejected).toEqual([]);
  });

  it("「不管什么」「无论多少」「其他还是 5x」不是问句；规矩照收", () => {
    const user = [
      { date: "2026-03-01", text: "还有 meme 币别碰，不管什么行情" },
      { date: "2026-03-01", text: "无论盈利多少，单笔都不加仓" },
      { date: "2026-03-01", text: "SOL 也可以做了，白名单加上 SOL" },
      { date: "2026-03-01", text: "周末不开新仓这条取消吧，周末也能做了" },
      { date: "2026-03-01", text: "BTC 可以放到 8x，其他还是 5x" },
    ];
    const out = applyConstraintChanges(
      EMPTY_CONSTRAINT_LEDGER,
      [
        "- 新增 「还有 meme 币别碰，不管什么行情」",
        "- 新增 「无论盈利多少，单笔都不加仓」",
        "- 新增 「SOL 也可以做了，白名单加上 SOL」",
        "- 新增 「周末不开新仓这条取消吧，周末也能做了」",
        "- 新增 「BTC 可以放到 8x，其他还是 5x」",
      ],
      user,
    );
    expect(out.rejected).toEqual([]);
    expect(out.ledger.entries).toHaveLength(5);
  });

  it("常见真约束都过得了语义核对", () => {
    const texts = [
      "以后杠杆不超过 3x",
      "BTC 仓位上限 2 万 U",
      "别做空 ETH",
      "不要碰任何山寨币",
      "只用限价单，不用市价单",
      "每笔都必须设止损",
      "止损一律放在 2% 以内",
      "以后开仓前先问我",
      "总仓位不超过权益的 30%",
      "早报只说 BTC 和 ETH",
      "回复别超过三段",
      "周末不开新仓",
      "单币最多开到 5x，BTC 可以 8x",
      "提议里一直带上资金费率",
      "永远不要自动加仓",
      "盈利超过 10% 就提醒我止盈的规矩取消",
      "白名单加上 HYPE",
      "白名单去掉 SOL",
      "回复用英文，不用中文",
      "不管什么行情都不许满仓",
      "记住，夜里不下单",
      "以后亏损单不准加仓",
      "优先做 BTC，其他币仓位减半",
      "资金费率高于 0.05% 的不开多",
      "今后提议里写清楚清算价",
      "禁止开逐仓以外的仓位",
      "杠杆限制取消",
      "单笔亏损限 1%",
      "以后提议都附上止损理由",
      "从今天起只做现货",
      "什么币都不超过 3x",
      "仓位多少都不能超过 5x",
      "哪个币都别超过 3x",
      "别给我推什么 meme",
      "我觉得以后杠杆别超过 3x",
      "以后先不做山寨",
      "这周之后也别碰 meme",
      "以后不动止损单",
    ];
    const out = applyConstraintChanges(
      EMPTY_CONSTRAINT_LEDGER,
      texts.map((text) => `- 新增 「${text}」`),
      texts.map((text) => ({ date: "2026-03-01", text })),
    );
    expect(out.rejected).toEqual([]);
  });

  it("长线程夹具里植入的 15 句约束原话都过得了语义核对（收紧核对不能误伤真约束）", () => {
    const texts = longThreadPlants.plants.flatMap((plant) =>
      plant.tags.flatMap((tag) => (tag.kind === "constraint" && "text" in tag ? [tag.text] : [])),
    );
    expect(texts).toHaveLength(15);
    const out = applyConstraintChanges(
      EMPTY_CONSTRAINT_LEDGER,
      texts.map((text) => `- 新增 「${text}」`),
      texts.map((text) => ({ date: "2026-03-01", text })),
    );
    expect(out.rejected).toEqual([]);
  });

  it("撤销原话不用带规矩用语（「meme 那个算了」），但问句不算撤销", () => {
    const user = [
      { date: "2026-03-01", text: "meme 那个算了" },
      { date: "2026-03-01", text: "meme 那条要不要取消" },
    ];
    const out = applyConstraintChanges(
      LEDGER,
      ["- 撤销 C2 「meme 那条要不要取消」", "- 撤销 C2 「meme 那个算了」"],
      user,
    );
    expect(out.rejected).toEqual([
      { line: "- 撤销 C2 「meme 那条要不要取消」", reason: "not_constraint" },
    ]);
    expect(out.ledger.entries.map((e) => e.id)).toEqual([1]);
  });
});
