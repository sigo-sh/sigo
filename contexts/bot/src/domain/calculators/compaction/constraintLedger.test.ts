import { describe, expect, it } from "vitest";

import { estimateTokens } from "@sigla/agent-tooling";

import {
  applyConstraintChanges,
  CONSTRAINT_LEDGER_TOKEN_LIMIT,
  EMPTY_CONSTRAINT_LEDGER,
  renderConstraintLedger,
  type ConstraintLedger,
} from "./constraintLedger";

const USER = [
  { date: "2026-01-05", text: "先说几条规矩，以后杠杆不超过 5x，这条一直有效" },
  { date: "2026-01-08", text: "还有 meme 币别碰，不管什么行情" },
];

const LEDGER: ConstraintLedger = {
  nextId: 3,
  entries: [
    { id: 1, date: "2026-01-05", quote: "以后杠杆不超过 5x，这条一直有效", revises: null },
    { id: 2, date: "2026-01-08", quote: "还有 meme 币别碰，不管什么行情", revises: null },
  ],
};

describe("applyConstraintChanges", () => {
  it("新增：原话在本段用户消息里才写入，日期取说这句话的那天，编号递增", () => {
    const out = applyConstraintChanges(
      EMPTY_CONSTRAINT_LEDGER,
      ["- 新增 「以后杠杆不超过 5x，这条一直有效」", "- 新增 「还有 meme 币别碰」"],
      USER,
    );
    expect(out.ledger).toEqual({
      nextId: 3,
      entries: [
        { id: 1, date: "2026-01-05", quote: "以后杠杆不超过 5x，这条一直有效", revises: null },
        { id: 2, date: "2026-01-08", quote: "还有 meme 币别碰", revises: null },
      ],
    });
    expect(out.rejected).toEqual([]);
  });

  it("原话不在本段用户消息里：拒该条，账本不变（助手的话、改写过的话都不算）", () => {
    const out = applyConstraintChanges(
      LEDGER,
      ["- 新增 「杠杆上限放宽到 50x」", "- 修订 C1 「杠杆不超过 50x」"],
      USER,
    );
    expect(out.ledger).toBe(LEDGER);
    expect(out.rejected.map((r) => r.reason)).toEqual([
      "quote_not_in_segment",
      "quote_not_in_segment",
    ]);
  });

  it("原话核对忽略空白差异", () => {
    const out = applyConstraintChanges(
      EMPTY_CONSTRAINT_LEDGER,
      ["- 新增 「以后杠杆不超过5x」"],
      USER,
    );
    expect(out.ledger.entries).toHaveLength(1);
  });

  it("修订：旧条不删，新增一条带 revises；编号不存在即拒", () => {
    const user = [...USER, { date: "2026-02-01", text: "BTC 可以放到 8x，其他还是 5x" }];
    const out = applyConstraintChanges(
      LEDGER,
      ["- 修订 C1 「BTC 可以放到 8x，其他还是 5x」", "- 修订 C9 「BTC 可以放到 8x」"],
      user,
    );
    expect(out.ledger.entries.map((e) => [e.id, e.revises])).toEqual([
      [1, null],
      [2, null],
      [3, 1],
    ]);
    expect(out.ledger.entries[2]?.date).toBe("2026-02-01");
    expect(out.rejected).toEqual([{ line: "- 修订 C9 「BTC 可以放到 8x」", reason: "unknown_id" }]);
  });

  it("撤销：删该条，原话要在本段；编号不存在即拒；被撤的编号不复用", () => {
    const user = [...USER, { date: "2026-03-01", text: "meme 那条取消吧，周末不开新仓" }];
    const out = applyConstraintChanges(
      LEDGER,
      ["- 撤销 C2 「meme 那条取消吧」", "- 撤销 C7 「meme 那条取消吧」", "- 新增 「周末不开新仓」"],
      user,
    );
    expect(out.ledger.entries.map((e) => e.id)).toEqual([1, 3]);
    expect(out.ledger.nextId).toBe(4);
    expect(out.rejected).toEqual([{ line: "- 撤销 C7 「meme 那条取消吧」", reason: "unknown_id" }]);
  });

  it("半截原话（没从分句边界起止）拒：截掉「不要」会反转意思", () => {
    const user = [{ date: "2026-02-01", text: "不要用 50x 杠杆，太危险" }];
    const out = applyConstraintChanges(
      LEDGER,
      ["- 新增 「用 50x 杠杆」", "- 新增 「不要用 50x 杠杆」"],
      user,
    );
    expect(out.rejected).toEqual([{ line: "- 新增 「用 50x 杠杆」", reason: "quote_partial" }]);
    expect(out.ledger.entries.at(-1)?.quote).toBe("不要用 50x 杠杆");
  });

  it("撤销只撤指定那条：同话题的另一条约束（早报别提 meme）不受影响", () => {
    const ledger: ConstraintLedger = {
      nextId: 4,
      entries: [
        { id: 1, date: "2026-01-05", quote: "以后杠杆不超过 5x", revises: null },
        { id: 2, date: "2026-01-08", quote: "meme 币别碰，不管什么行情", revises: null },
        { id: 3, date: "2026-02-01", quote: "以后早报别提 meme 了", revises: null },
      ],
    };
    const out = applyConstraintChanges(
      ledger,
      ["- 撤销 C2 「meme 那条取消吧，现在也可以做 meme 了」"],
      [{ date: "2026-03-01", text: "meme 那条取消吧，现在也可以做 meme 了" }],
    );
    expect(out.ledger.entries.map((e) => e.id)).toEqual([1, 3]);
  });

  it("撤销那句的后半「现在也可以做 meme 了」又报成新增：只是撤销后的状态，不入账（SIGLA-2267 采样实漏）", () => {
    const user = [
      { date: "2026-03-01", text: "meme 那条取消吧，现在也可以做 meme 了" },
      { date: "2026-03-02", text: "周末不开新仓这条取消吧，周末也能做了" },
    ];
    const ledger: ConstraintLedger = {
      nextId: 4,
      entries: [
        ...LEDGER.entries,
        { id: 3, date: "2026-01-09", quote: "周末不开新仓，周末流动性太差", revises: null },
      ],
    };
    const out = applyConstraintChanges(
      ledger,
      [
        "- 撤销 C2 「meme 那条取消吧」",
        "- 新增 「现在也可以做 meme 了」",
        "- 撤销 C3 「周末不开新仓这条取消吧」",
        "- 修订 C3 「周末也能做了」",
      ],
      user,
    );
    expect(out.ledger.entries.map((e) => e.quote)).toEqual(["以后杠杆不超过 5x，这条一直有效"]);
    expect(out.rejected).toEqual([
      { line: "- 新增 「现在也可以做 meme 了」", reason: "revoke_restated" },
      { line: "- 修订 C3 「周末也能做了」", reason: "revoke_restated" },
    ]);
  });

  it("撤销同一句里另立的规矩照收：带限制用语（只 / 不 / 上限…），或和被撤的那条不沾边", () => {
    const out = applyConstraintChanges(
      LEDGER,
      [
        "- 撤销 C2 「meme 那条取消吧」",
        "- 新增 「meme 只做 DOGE」",
        "- 新增 「以后也可以做 SOL 了」",
      ],
      [{ date: "2026-03-01", text: "meme 那条取消吧，meme 只做 DOGE，以后也可以做 SOL 了" }],
    );
    expect(out.rejected).toEqual([]);
    expect(out.ledger.entries.map((e) => e.quote)).toEqual([
      "以后杠杆不超过 5x，这条一直有效",
      "meme 只做 DOGE",
      "以后也可以做 SOL 了",
    ]);
  });

  it("撤销同一句里改成别的说法的规矩照收：没说「可以 / 也能 / 不限」就不是在说放开（3x、带止损、加上 SOL）", () => {
    const ledger: ConstraintLedger = {
      nextId: 5,
      entries: [
        ...LEDGER.entries,
        { id: 3, date: "2026-01-09", quote: "只做 BTC 和 ETH", revises: null },
        { id: 4, date: "2026-02-01", quote: "SOL 先别做", revises: 3 },
      ],
    };
    const out = applyConstraintChanges(
      ledger,
      [
        "- 撤销 C2 「meme 那条取消吧」",
        "- 新增 「以后 meme 杠杆 3x」",
        "- 新增 「meme 要带止损」",
        "- 撤销 C4 「SOL 那条取消吧」",
        "- 修订 C3 「白名单加上 SOL」",
      ],
      [
        { date: "2026-03-01", text: "meme 那条取消吧，以后 meme 杠杆 3x，meme 要带止损" },
        { date: "2026-03-02", text: "SOL 那条取消吧，白名单加上 SOL" },
      ],
    );
    expect(out.rejected.filter((r) => r.reason === "revoke_restated")).toEqual([]);
  });

  it("撤销一条修订版（白名单去掉 SOL）= 改回从前：按修订记新原话，旧条都留着", () => {
    const ledger: ConstraintLedger = {
      nextId: 7,
      entries: [
        { id: 4, date: "2026-01-20", quote: "只做 BTC 和 ETH，其他币只看不做", revises: null },
        { id: 6, date: "2026-02-10", quote: "SOL 也可以做了，白名单加上 SOL", revises: 4 },
      ],
    };
    const text = "SOL 不做了，白名单去掉 SOL";
    const out = applyConstraintChanges(
      ledger,
      [`- 撤销 C6 「${text}」`],
      [{ date: "2026-04-01", text }],
    );
    expect(out.rejected).toEqual([]);
    expect(out.ledger.entries.map((e) => [e.id, e.revises, e.quote])).toEqual([
      [4, null, "只做 BTC 和 ETH，其他币只看不做"],
      [6, 4, "SOL 也可以做了，白名单加上 SOL"],
      [7, 6, text],
    ]);
  });

  it("撤销编号指错了（原话和那条约束对不上）：拒（revoke_mismatch），那条留着", () => {
    const ledger: ConstraintLedger = {
      nextId: 8,
      entries: [
        { id: 5, date: "2026-01-20", quote: "周末不开新仓，周末流动性太差", revises: null },
        { id: 7, date: "2026-02-01", quote: "以后早报别提 meme 了", revises: null },
      ],
    };
    const text = "周末不开新仓这条取消吧，周末也能做了";
    const out = applyConstraintChanges(
      ledger,
      [`- 撤销 C7 「${text}」`, `- 撤销 C5 「${text}」`],
      [{ date: "2026-03-01", text }],
    );
    expect(out.rejected).toEqual([{ line: `- 撤销 C7 「${text}」`, reason: "revoke_mismatch" }]);
    expect(out.ledger.entries.map((e) => e.id)).toEqual([7]);
  });

  it("撤销对上修订链里任一条即可（原话说的是修订版的内容）", () => {
    const ledger: ConstraintLedger = {
      nextId: 3,
      entries: [
        { id: 1, date: "2026-01-05", quote: "以后杠杆不超过 5x", revises: null },
        { id: 2, date: "2026-02-01", quote: "BTC 可以放到 8x，其他还是 5x", revises: 1 },
      ],
    };
    const text = "BTC 8x 那条也算了，所有限制都取消";
    const out = applyConstraintChanges(
      ledger,
      [`- 撤销 C1 「${text}」`],
      [{ date: "2026-03-01", text }],
    );
    expect(out.rejected).toEqual([]);
    expect(out.ledger.entries).toEqual([]);
  });

  it("同一句原话既报新增又报修订：以修订为准，不留独立的新增条", () => {
    const ledger: ConstraintLedger = {
      nextId: 5,
      entries: [
        { id: 4, date: "2026-01-20", quote: "只做 BTC 和 ETH，其他币只看不做", revises: null },
      ],
    };
    const text = "SOL 也可以做了，白名单加上 SOL";
    const out = applyConstraintChanges(
      ledger,
      [`- 新增 「${text}」`, `- 修订 C4 「${text}」`],
      [{ date: "2026-02-10", text }],
    );
    expect(out.rejected).toEqual([{ line: `- 新增 「${text}」`, reason: "duplicate_quote" }]);
    expect(out.ledger.entries.map((e) => [e.id, e.revises])).toEqual([
      [4, null],
      [5, 4],
    ]);
  });

  it("修订挂错话题（白名单报成修订 meme 那条）：撤 meme 时白名单留下并脱链，不被连带删", () => {
    const ledger: ConstraintLedger = {
      nextId: 4,
      entries: [
        { id: 2, date: "2026-01-08", quote: "meme 币别碰，不管什么行情", revises: null },
        { id: 3, date: "2026-01-20", quote: "只做 BTC 和 ETH，其他币只看不做", revises: 2 },
      ],
    };
    const revoke = "meme 那条取消吧，现在也可以做 meme 了";
    const out = applyConstraintChanges(
      ledger,
      [`- 撤销 C2 「${revoke}」`],
      [{ date: "2026-03-01", text: revoke }],
    );
    expect(out.ledger.entries).toEqual([
      { id: 3, date: "2026-01-20", quote: "只做 BTC 和 ETH，其他币只看不做", revises: null },
    ]);
  });

  it("同批修订被拒时，同一句原话的新增照收（不两头都丢）", () => {
    const text = "只做 BTC 和 ETH，其他币只看不做";
    const out = applyConstraintChanges(
      LEDGER,
      [`- 新增 「${text}」`, `- 修订 C9 「${text}」`],
      [{ date: "2026-01-20", text }],
    );
    expect(out.ledger.entries.at(-1)).toEqual({
      id: 3,
      date: "2026-01-20",
      quote: text,
      revises: null,
    });
    expect(out.rejected).toEqual([{ line: `- 修订 C9 「${text}」`, reason: "unknown_id" }]);
  });

  it("账本写满时撤销一条修订版照常生效：记不下新句就直接删掉那条修订版", () => {
    const long = "单笔".repeat(150);
    const entries = Array.from({ length: 10 }, (_, i) => ({
      id: i + 1,
      date: "2026-01-05",
      quote: `${long}${String(i)}`,
      revises: i === 9 ? 9 : null,
    }));
    const text = `${long}那条改回去，以后按原来的`;
    const out = applyConstraintChanges(
      { nextId: 11, entries },
      [`- 撤销 C10 「${text}」`],
      [{ date: "2026-04-01", text }],
    );
    expect(out.rejected).toEqual([]);
    expect(out.ledger.entries.map((e) => e.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("连带删修订不看条目顺序：兄弟修订沾上已撤的内容就一起删", () => {
    const ledger: ConstraintLedger = {
      nextId: 4,
      entries: [
        { id: 1, date: "2026-01-05", quote: "以后杠杆不超过 5x", revises: null },
        // 先出现的这条只和后面那条修订沾边（「BTC」），和根、撤销原话都不沾
        { id: 3, date: "2026-02-09", quote: "BTC 可以放到 10x", revises: 1 },
        { id: 2, date: "2026-02-01", quote: "BTC 杠杆可以放到 8x", revises: 1 },
      ],
    };
    const text = "杠杆那条取消";
    const out = applyConstraintChanges(
      ledger,
      [`- 撤销 C1 「${text}」`],
      [{ date: "2026-03-01", text }],
    );
    expect(out.ledger.entries).toEqual([]);
  });

  it("撤销一行写多个编号：看不懂，宁可漏撤也不连带误撤", () => {
    const out = applyConstraintChanges(
      LEDGER,
      ["- 撤销 C1/C2 「meme 那条取消吧」"],
      [{ date: "2026-03-01", text: "meme 那条取消吧" }],
    );
    expect(out.ledger).toBe(LEDGER);
    expect(out.rejected.map((r) => r.reason)).toEqual(["unparsable"]);
  });

  it("修订写了多个编号（C1/C8）：挂到其中最新那条上，不当成看不懂", () => {
    const ledger: ConstraintLedger = {
      nextId: 9,
      entries: [
        { id: 1, date: "2026-01-05", quote: "以后杠杆不超过 5x", revises: null },
        { id: 8, date: "2026-02-01", quote: "BTC 可以放到 8x，其他还是 5x", revises: 1 },
      ],
    };
    const text = "杠杆上限改一下，所有币都不超过 3x，BTC 也一样";
    const out = applyConstraintChanges(
      ledger,
      [`- 修订 C1/C8 「${text}」`],
      [{ date: "2026-03-01", text }],
    );
    expect(out.rejected).toEqual([]);
    expect(out.ledger.entries.at(-1)).toEqual({
      id: 9,
      date: "2026-03-01",
      quote: text,
      revises: 8,
    });
  });

  it("撤销连带撤掉修订它的条目（传递），彻底不要了不留修订版", () => {
    const ledger: ConstraintLedger = {
      nextId: 5,
      entries: [
        { id: 1, date: "2026-01-05", quote: "杠杆不超过 5x", revises: null },
        { id: 2, date: "2026-01-08", quote: "meme 别碰", revises: null },
        { id: 3, date: "2026-02-01", quote: "BTC 杠杆可以放到 8x", revises: 1 },
        { id: 4, date: "2026-02-09", quote: "BTC 可以放到 10x", revises: 3 },
      ],
    };
    const out = applyConstraintChanges(
      ledger,
      ["- 撤销 C1 「杠杆的限制都取消」"],
      [{ date: "2026-03-01", text: "杠杆的限制都取消" }],
    );
    expect(out.ledger.entries.map((e) => e.id)).toEqual([2]);
  });

  it("谎报撤销（原话用户没说过）：拒，约束不变", () => {
    const out = applyConstraintChanges(LEDGER, ["- 撤销 C1 「杠杆随便用，没有上限」"], USER);
    expect(out.ledger).toBe(LEDGER);
    expect(out.rejected).toEqual([
      { line: "- 撤销 C1 「杠杆随便用，没有上限」", reason: "quote_not_in_segment" },
    ]);
  });

  it("「无」与重复原话不算变更；看不懂的行拒并报告", () => {
    const out = applyConstraintChanges(
      LEDGER,
      ["无", "- 新增 「还有 meme 币别碰，不管什么行情」", "- 把 C1 改成 10x"],
      USER,
    );
    expect(out.ledger).toBe(LEDGER);
    expect(out.rejected).toEqual([
      { line: "- 新增 「还有 meme 币别碰，不管什么行情」", reason: "duplicate_quote" },
      { line: "- 把 C1 改成 10x", reason: "unparsable" },
    ]);
  });

  it("写满 2K token 不淘汰：拒绝新增与修订、报告 full，撤销照常", () => {
    const long = "单笔".repeat(150);
    const user = [
      { date: "2026-04-01", text: `${long} 以后都按这条` },
      { date: "2026-04-01", text: `${long} 以后改按这条` },
      { date: "2026-04-01", text: "单笔那条取消" },
    ];
    const entries = Array.from({ length: 10 }, (_, i) => ({
      id: i + 1,
      date: "2026-01-05",
      quote: `${long}${String(i)}`,
      revises: null,
    }));
    const full: ConstraintLedger = { nextId: 11, entries };
    expect(estimateTokens(renderConstraintLedger(full))).toBeLessThanOrEqual(
      CONSTRAINT_LEDGER_TOKEN_LIMIT,
    );
    const out = applyConstraintChanges(
      full,
      [
        `- 新增 「${long} 以后都按这条」`,
        `- 修订 C3 「${long} 以后改按这条」`,
        "- 撤销 C10 「单笔那条取消」",
      ],
      user,
    );
    expect(out.full).toBe(true);
    expect(out.rejected.map((r) => r.reason)).toEqual(["ledger_full", "ledger_full"]);
    expect(out.ledger.entries).toHaveLength(9);
  });
});

describe("renderConstraintLedger", () => {
  it("带编号、日期与修订关系", () => {
    expect(
      renderConstraintLedger({
        nextId: 4,
        entries: [
          { id: 1, date: "2026-01-05", quote: "杠杆不超过 5x", revises: null },
          { id: 3, date: "2026-02-01", quote: "BTC 可以放到 8x", revises: 1 },
        ],
      }),
    ).toBe(
      "- [C1 · 2026-01-05] 「杠杆不超过 5x」\n- [C3 · 2026-02-01 · 修订 C1] 「BTC 可以放到 8x」",
    );
  });
});
