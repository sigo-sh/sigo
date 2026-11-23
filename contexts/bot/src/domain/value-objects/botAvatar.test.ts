import { BOT_TEMPLATES } from "../templates/botTemplates";
import { BOT_AVATAR_COLORS, BOT_AVATAR_SHAPES, randomBotAvatar } from "./botAvatar";

describe("randomBotAvatar", () => {
  it("扫遍随机区间：15 形状、12 色都可能出", () => {
    const shapes = new Set<string>();
    const colors = new Set<string>();
    for (let i = 0; i < 1000; i += 1) {
      const n = i / 1000;
      const avatar = randomBotAvatar(() => n);
      shapes.add(avatar.shape);
      colors.add(avatar.color);
    }
    expect([...shapes].sort()).toEqual([...BOT_AVATAR_SHAPES].sort());
    expect([...colors].sort()).toEqual([...BOT_AVATAR_COLORS].sort());
  });

  it("替身回 1 也不越界", () => {
    expect(randomBotAvatar(() => 1)).toEqual({ shape: "coins", color: "slate" });
  });
});

describe("模板预设头像", () => {
  it("早报员 bell/amber · 风控巡检 shield/indigo · 复盘员 pie/violet", () => {
    expect(Object.fromEntries(BOT_TEMPLATES.map((t) => [t.key, t.avatar]))).toEqual({
      morning_brief: { shape: "bell", color: "amber" },
      risk_watch: { shape: "shield", color: "indigo" },
      trade_review: { shape: "pie", color: "violet" },
    });
  });
});
