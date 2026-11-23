import { describe, expect, it } from "vitest";

import { OutcomeToken, type CanonicalSide } from "./OutcomeToken";
import { PredictionMarket } from "./PredictionMarket";

const tok = (label: string, price: string, id = label) =>
  new OutcomeToken({ clobTokenId: `id-${id}`, label, price });

/** 被上游本地化的一侧：`label` 是译文，`side` 由 ACL 按英文基线裁定后喂进来（SIGLA-564）。 */
const localizedTok = (label: string, side: CanonicalSide, price: string) =>
  new OutcomeToken({ clobTokenId: `id-${side}`, label, price, side });

describe("PredictionMarket", () => {
  it("Yes/No 盘：isYesNo=true，yesToken/noToken 按 canonical side 定位", () => {
    const m = new PredictionMarket({
      id: "m1",
      conditionId: "0x1",
      groupItemTitle: null,
      isResolved: false,
      tokens: [tok("Yes", "0.58"), tok("No", "0.42")],
    });
    expect(m.isBinary).toBe(true);
    expect(m.isYesNo).toBe(true);
    expect(m.yesToken?.clobTokenId).toBe("id-Yes");
    expect(m.noToken?.clobTokenId).toBe("id-No");
    expect(m.chance?.toString()).toBe("0.58");
  });

  it("按 side 定位而非 index：Yes/No 反序仍取到正确侧（根除静默买反侧）", () => {
    const m = new PredictionMarket({
      id: "m2",
      conditionId: "0x2",
      groupItemTitle: null,
      isResolved: false,
      tokens: [tok("No", "0.42"), tok("Yes", "0.58")], // No 在 index 0
    });
    expect(m.isYesNo).toBe(true);
    expect(m.yesToken?.price.toString()).toBe("0.58");
    expect(m.noToken?.price.toString()).toBe("0.42");
    expect(m.chance?.toString()).toBe("0.58");
  });

  it("非-Yes/No 盘（队 vs 队 / Over-Under）：isYesNo=false，yes/no/chance 皆 null", () => {
    const teams = new PredictionMarket({
      id: "m3",
      conditionId: "0x3",
      groupItemTitle: "Spain",
      isResolved: false,
      tokens: [tok("Spain", "0.6"), tok("Brazil", "0.4")],
    });
    expect(teams.isBinary).toBe(true);
    expect(teams.isYesNo).toBe(false);
    expect(teams.yesToken).toBeNull();
    expect(teams.noToken).toBeNull();
    expect(teams.chance).toBeNull();
  });

  it("非二元（token 数 ≠ 2）：isBinary=false、isYesNo=false", () => {
    const m = new PredictionMarket({
      id: "m4",
      conditionId: "0x4",
      groupItemTitle: null,
      isResolved: false,
      tokens: [tok("Yes", "1")],
    });
    expect(m.isBinary).toBe(false);
    expect(m.isYesNo).toBe(false);
  });

  it("🔴 label 被上游本地化：判别式与两侧 token 只认 side，label 原样留译文（SIGLA-564）", () => {
    const m = new PredictionMarket({
      id: "m5",
      conditionId: "0x5",
      groupItemTitle: null,
      isResolved: false,
      // `locale=zh` 实测形态：`["是","否"]`。
      tokens: [localizedTok("是", "yes", "0.58"), localizedTok("否", "no", "0.42")],
    });
    expect(m.isYesNo).toBe(true);
    expect(m.yesToken?.label).toBe("是");
    expect(m.chance?.toString()).toBe("0.58");
  });

  it("🔴 认不出侧别（被译且拿不到英文基线）⇒ 三组判别式全 false，绝不猜侧", () => {
    const m = new PredictionMarket({
      id: "m6",
      conditionId: "0x6",
      groupItemTitle: null,
      isResolved: false,
      tokens: [tok("是", "0.58"), tok("否", "0.42")],
    });
    expect(m.tokens.map((t) => t.side)).toEqual([null, null]);
    expect(m.isYesNo).toBe(false);
    expect(m.chance).toBeNull();
  });

  it("Up/Down 与 Over/Under 同走 canonical side（译文形态一并覆盖）", () => {
    const updown = new PredictionMarket({
      id: "m7",
      conditionId: "0x7",
      groupItemTitle: null,
      isResolved: false,
      tokens: [localizedTok("涨", "up", "0.68"), localizedTok("跌", "down", "0.32")],
    });
    expect(updown.isUpDown).toBe(true);
    expect(updown.isYesNo).toBe(false);
    expect(updown.upToken?.price.toString()).toBe("0.68");

    const totals = new PredictionMarket({
      id: "m8",
      conditionId: "0x8",
      groupItemTitle: "O/U 8.5",
      isResolved: false,
      tokens: [localizedTok("小", "under", "0.74"), localizedTok("大", "over", "0.26")],
    });
    expect(totals.isOverUnder).toBe(true);
    // 反序仍取到正确侧（同 Yes/No 那条的理由）。
    expect(totals.overToken?.price.toString()).toBe("0.26");
    expect(totals.underToken?.price.toString()).toBe("0.74");
  });

  it("🔴 显式 `side: null` 不许回落去猜 label：ACL 裁定过「无侧别」就是无侧别", () => {
    // ACL 在「英文基线里这一侧不是三组之一」时喂的正是显式 null。此时 label 恰好是 `"Yes"`
    // （被译的盘上这完全可能——上游译法自由）也不许把它当成 Yes 侧。
    const token = new OutcomeToken({ clobTokenId: "t", label: "Yes", price: "0.5", side: null });
    expect(token.side).toBeNull();
    // 对照组：键位省略才走 label 回落。
    expect(new OutcomeToken({ clobTokenId: "t", label: "Yes", price: "0.5" }).side).toBe("yes");
  });
});
