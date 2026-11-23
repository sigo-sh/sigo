import { describe, expect, it } from "vitest";

import { isProtectedIdentityName, PROTECTED_IDENTITY_WORDS } from "./protectedNames";

describe("保护词骨架比对（ADR-0282 §7）", () => {
  it.each([
    ["数字形似", "Sig1a"],
    ["数字形似 official", "0fficial"],
    ["大写", "OFFICIAL"],
    ["全角", "ＡＤＭＩＮ"],
    ["零宽字符", "Sig\u200bla"],
    ["西里尔同形字", "Siglа"],
    ["希腊同形字", "αdmin"],
    ["符号形似", "$upport"],
    ["分隔符组合", "sigla-support"],
    ["组合词", "siglaofficial"],
    ["词 + 数字", "official2026"],
    ["空格插入", "S i g l a"],
    ["点号插入", "o.f.f.i.c.i.a.l"],
    ["中文客服", "客服"],
    ["中文客服 + 名字", "客服小王"],
    ["中文官方", "官方"],
    ["中文管理员", "Hyperliquid管理员"],
  ])("%s：%s 命中", (_label, value) => {
    expect(isProtectedIdentityName(value)).toBe(true);
  });

  it.each([
    ["普通用户名", "alice"],
    ["普通中文昵称", "小王"],
    ["含 mod 的正常词", "modern"],
    ["含 mod 的正常词", "moderntrader"],
    ["含 team 的正常词", "teammate"],
    ["含 admin 的正常词", "badminton"],
    ["含 support 的正常词", "supportive"],
    ["以保护词开头但不构成保护词组合", "siglaany"],
    ["交易员风格", "BTC_whale"],
    ["空串", ""],
  ])("%s：%s 不误杀", (_label, value) => {
    expect(isProtectedIdentityName(value)).toBe(false);
  });

  it("保护词表覆盖 ADR-0282 §7 的清单", () => {
    expect(PROTECTED_IDENTITY_WORDS).toEqual(
      expect.arrayContaining([
        "sigla",
        "hyperliquid",
        "official",
        "admin",
        "support",
        "moderator",
        "mod",
        "team",
        "staff",
        "客服",
        "官方",
        "管理员",
      ]),
    );
  });
});
