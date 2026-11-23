import { describe, expect, it } from "vitest";

import { delegationHealth, newRiskBlockedBy } from "./delegation";

const HOUR = 3_600_000;
const NOW = 1_000 * HOUR;

describe("delegationHealth：委托在不在有效状态（SIGLA-2050）", () => {
  it.each([
    ["有效、离到期还远", { status: "active", validUntil: NOW + 25 * HOUR }, "valid"],
    ["有效、没有到期时间", { status: "active", validUntil: null }, "valid"],
    ["轮换 key 中当作有效", { status: "rotating", validUntil: NOW + 48 * HOUR }, "valid"],
    ["离到期正好 24 小时", { status: "active", validUntil: NOW + 24 * HOUR }, "expiring"],
    ["离到期不到 24 小时", { status: "active", validUntil: NOW + HOUR }, "expiring"],
    ["已经过了到期时间", { status: "active", validUntil: NOW }, "revoked"],
    ["被撤销", { status: "inactive", validUntil: NOW + 48 * HOUR }, "revoked"],
  ] as const)("%s → %s", (_, delegation, expected) => {
    expect(delegationHealth(delegation, NOW)).toBe(expected);
  });
});

describe("newRiskBlockedBy：启动、恢复要求委托更稳（SIGLA-2050）", () => {
  it.each([
    ["有效、离到期还远", { status: "active", validUntil: NOW + 25 * HOUR }, null],
    ["轮换 key 中", { status: "rotating", validUntil: NOW + 48 * HOUR }, "delegation_inactive"],
    ["被撤销", { status: "inactive", validUntil: null }, "delegation_inactive"],
    ["已经过了到期时间", { status: "active", validUntil: NOW }, "delegation_inactive"],
    ["离到期不到 24 小时", { status: "active", validUntil: NOW + HOUR }, "delegation_expiring"],
  ] as const)("%s → %s", (_, delegation, expected) => {
    expect(newRiskBlockedBy(delegation, NOW)).toBe(expected);
  });
});
