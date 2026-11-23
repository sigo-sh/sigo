import { describe, expect, it } from "vitest";

import { trayHeadline, trayText, trayTitle } from "./trayText";

const text = trayText("en-US");
const base = { online: true, enabled: true, active: false, source: null, backgroundCount: 0 };

describe("trayHeadline（稿 web-desktop-tray 各态）", () => {
  it("空闲", () => {
    expect(trayHeadline(text, base)).toBe("Bot is not using this computer");
  });

  it("聊天在用：bot 名", () => {
    expect(
      trayHeadline(text, { ...base, active: true, source: { bot: "Brief", routine: null } }),
    ).toBe("Brief is using this computer");
  });

  it("Routine 在用：写 Routine 名", () => {
    expect(
      trayHeadline(text, {
        ...base,
        active: true,
        source: { bot: "Brief", routine: "Daily funding log" },
      }),
    ).toBe("Routine “Daily funding log” is using this computer");
  });

  it("开关关：换文案（优先于没连上）", () => {
    expect(trayHeadline(text, { ...base, enabled: false, online: false })).toBe(
      "Bot can’t use this computer",
    );
  });

  it("没连上", () => {
    expect(trayHeadline(text, { ...base, online: false })).toBe("Not connected to Sigla");
  });

  it("只有后台命令在跑：说后台命令，复数", () => {
    expect(trayHeadline(text, { ...base, backgroundCount: 1 })).toBe(
      "Running 1 background command",
    );
    expect(trayHeadline(text, { ...base, backgroundCount: 2 })).toBe(
      "Running 2 background commands",
    );
  });

  it("前台在用优先于后台命令", () => {
    expect(
      trayHeadline(text, {
        ...base,
        active: true,
        source: { bot: "Brief", routine: null },
        backgroundCount: 2,
      }),
    ).toBe("Brief is using this computer");
  });
});

describe("trayTitle", () => {
  it("在用时写 Routine 名或 bot 名，不在用为空", () => {
    expect(trayTitle(true, { bot: "Brief", routine: null })).toBe(" Brief");
    expect(trayTitle(true, { bot: "Brief", routine: "Daily funding log" })).toBe(
      " Daily funding log",
    );
    expect(trayTitle(false, { bot: "Brief", routine: null })).toBe("");
    expect(trayTitle(true, null)).toBe("");
  });
});
