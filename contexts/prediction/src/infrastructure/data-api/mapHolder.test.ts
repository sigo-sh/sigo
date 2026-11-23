/**
 * ACL 边界的三条：**`amount` 不 ÷1e6**（与 comments 相反）· 顶层 `null` 是常态形态 ·
 * 空串 `profileImage` 归一成 `null`（实测 80% 为空）。
 */
import { describe, expect, it } from "vitest";

import { mapHolder, mapHolderGroups } from "./mapHolder";

describe("mapHolder — 份额", () => {
  it("🔴 `amount` 是 shares，**不 ÷1e6**（与同包 comments 的 `positionSize` 相反）", () => {
    // 实测与同域 `/positions.size` 逐位对拍：1062123.994814 ≡ 1062123.9948。再除一次会印成 1.06 份。
    expect(mapHolder({ amount: 1062123.994814 }).shares.toFixed()).toBe("1062123.994814");
  });

  it("int（`1400`）与 float（`81.302793`）两形态都进 BigNumber（JSON 类型在两者间摇摆）", () => {
    expect(mapHolder({ amount: 1400 }).shares.toFixed()).toBe("1400");
    expect(mapHolder({ amount: 81.302793 }).shares.toFixed()).toBe("81.302793");
  });

  it("缺 `amount` 兜 0，不出 NaN", () => {
    expect(mapHolder({}).shares.toFixed()).toBe("0");
  });
});

describe("mapHolder — 身份与头像", () => {
  it("空串 `profileImage` → `null`（防空串 src 泄漏到 `<img>`）", () => {
    expect(mapHolder({ profileImage: "" }).avatarUrl).toBeNull();
    expect(mapHolder({ profileImage: "https://s3/pic.png" }).avatarUrl).toBe("https://s3/pic.png");
  });

  it("`dUP=true` 的 `0x<40hex>-<ts>` 机器占位串不落 handle 档（holders 实测 67/659）", () => {
    const row = mapHolder({
      proxyWallet: "0x75a5662eee300db49787402d78aa94a76bb20b32",
      name: "0xfED5D6ea3bEB9af6D48fC65D475aC1373c993f49-1784572303898",
      pseudonym: "Fearless-Razor",
      displayUsernamePublic: true,
    });

    expect(row.displayName).toEqual({ kind: "pseudonym", value: "Fearless-Razor" });
  });
});

describe("mapHolderGroups", () => {
  it("🔴 顶层 `null` → `[]`（`limit=0` / 不存在的 conditionId / minBalance 过高都返它，不是 `[]`）", () => {
    expect(mapHolderGroups(null)).toEqual([]);
  });

  it("缺 `token` 的组丢弃（`token` 是定侧唯一键，落到任一列都是猜）", () => {
    expect(mapHolderGroups([{ holders: [{ amount: 1 }] }, { token: "up", holders: [] }])).toEqual([
      { tokenId: "up", holders: [] },
    ]);
  });

  it("`holders` 缺省 → 空组（上游从不下发 `holders: []`，但缺省不该炸）", () => {
    expect(mapHolderGroups([{ token: "up" }])).toEqual([{ tokenId: "up", holders: [] }]);
  });
});
