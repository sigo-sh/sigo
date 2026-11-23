import { describe, expect, it } from "vitest";

import type { GroupOrigin, GroupRole } from "../../social.types";
import { groupCapabilitiesOf } from "./groupCapabilities";

/** 角色 → [自建非官方群里能否 @全体, 能否处置]（非运营人员）；null = 访客。 */
const BY_ROLE = new Map<GroupRole | null, readonly [boolean, boolean]>([
  [null, [false, false]],
  ["member", [false, false]],
  ["moderator", [false, true]],
  ["admin", [true, true]],
  ["owner", [true, true]],
]);

describe("groupCapabilitiesOf", () => {
  // 来源 {user, asset, outcome} × 官方 {是, 否} × 角色 {null, member, moderator, admin, owner} × 运营 {是, 否}
  const cases = (["user", "asset", "outcome"] as const satisfies readonly GroupOrigin[]).flatMap(
    (origin) =>
      [false, true].flatMap((official) =>
        [...BY_ROLE].flatMap(([myRole, [roleMention, roleModerate]]) =>
          [false, true].map((operator) => {
            const restricted = origin !== "user" || official;
            return {
              origin,
              official,
              myRole,
              operator,
              canMentionAll: restricted ? operator : roleMention,
              canModerate: operator || roleModerate,
            };
          }),
        ),
      ),
  );

  it("覆盖 60 个组合", () => {
    expect(cases).toHaveLength(60);
  });

  it.each(cases)(
    "$origin 官方=$official 角色=$myRole 运营=$operator → @全体 $canMentionAll / 处置 $canModerate",
    ({ origin, official, myRole, operator, canMentionAll, canModerate }) => {
      expect(
        groupCapabilitiesOf({ origin, official, myRole, operatorId: operator ? "op_1" : null }),
      ).toEqual({ canMentionAll, canModerate });
    },
  );

  it("自动群 / 官方群的 owner 不是运营人员 → 不能 @全体（群角色不豁免，ADR-0282 R9）", () => {
    expect(
      groupCapabilitiesOf({ origin: "asset", official: true, myRole: "owner", operatorId: null }),
    ).toEqual({ canMentionAll: false, canModerate: true });
    expect(
      groupCapabilitiesOf({ origin: "user", official: true, myRole: "owner", operatorId: null }),
    ).toEqual({ canMentionAll: false, canModerate: true });
  });

  it("运营人员在自建群里不是 admin → 不能 @全体，但能处置", () => {
    expect(
      groupCapabilitiesOf({ origin: "user", official: false, myRole: null, operatorId: "op_1" }),
    ).toEqual({ canMentionAll: false, canModerate: true });
  });
});
