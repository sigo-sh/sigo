import { describe, expect, it } from "vitest";

import {
  OperatorError,
  type Operator,
  type OperatorActor,
  type OperatorDirectoryRepository,
  type OpsAuditEntry,
} from "../../domain/operators/operator";
import {
  addOperator,
  bindOperatorAccount,
  changeOperator,
  listOperatorCards,
  listOperators,
  resolveOperatorByEmail,
  resolvePersonaOperator,
  unbindOperatorAccount,
} from "./operatorDirectory";

const NOW = "2026-11-12T00:00:00.000Z";

const isActiveAccessAdmin = (item: Operator) =>
  item.role === "access_admin" && item.status === "active";

function operator(id: string, patch: Partial<Operator> = {}): Operator {
  return {
    operatorId: id,
    email: `${id}@sigla.pro`,
    displayName: id,
    role: "reviewer",
    status: "active",
    personaUserId: null,
    createdBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...patch,
  };
}

/** 内存目录：update 按写后状态判不变量，与 D1 条件写同义，供用例单测。 */
function memoryDirectory(seed: Operator[]) {
  const rows = new Map(seed.map((item) => [item.operatorId, item]));
  const audits: OpsAuditEntry[] = [];
  const directory: OperatorDirectoryRepository = {
    findByEmail: async (email) => [...rows.values()].find((item) => item.email === email) ?? null,
    findById: async (id) => rows.get(id) ?? null,
    findByPersonaUserId: async (userId) =>
      [...rows.values()].find((item) => item.personaUserId === userId) ?? null,
    list: async () => [...rows.values()],
    async create(next, audit) {
      if ([...rows.values()].some((item) => item.email === next.email))
        throw new OperatorError("OPERATOR_EMAIL_TAKEN");
      rows.set(next.operatorId, next);
      audits.push(audit);
    },
    async update(id, change, updatedAt, audit) {
      const current = rows.get(id);
      if (current === undefined) return { kind: "not_found" };
      const next: Operator = {
        ...current,
        role: change.role ?? current.role,
        status: change.status ?? current.status,
        displayName: change.displayName ?? current.displayName,
        updatedAt,
      };
      const others = [...rows.values()].filter(
        (item) => item.operatorId !== id && isActiveAccessAdmin(item),
      );
      if (!isActiveAccessAdmin(next) && others.length === 0) return { kind: "last_access_admin" };
      rows.set(id, next);
      audits.push(audit);
      return { kind: "updated", operator: next };
    },
    async setPersona(id, expected, next, updatedAt, audit) {
      const current = rows.get(id);
      if (current === undefined) return { kind: "not_found" };
      if (current.personaUserId !== expected)
        return { kind: "conflict", current: current.personaUserId };
      if (next !== null && [...rows.values()].some((item) => item.personaUserId === next))
        return { kind: "taken" };
      const updated: Operator = { ...current, personaUserId: next, updatedAt };
      rows.set(id, updated);
      audits.push(audit);
      return { kind: "updated", operator: updated };
    },
    appendAudit: async (entry) => void audits.push(entry),
    appendAccess: async () => undefined,
    queryAudit: async () => ({ items: audits, nextBefore: null }),
    queryAccess: async () => ({ items: [], nextBefore: null }),
  };
  return { directory, rows, audits };
}

function actorOf(item: Operator): OperatorActor {
  return { operatorId: item.operatorId, role: item.role, via: "console", requestId: "req-1" };
}

let seq = 0;
const deps = (directory: OperatorDirectoryRepository) => ({
  directory,
  now: NOW,
  randomId: () => `id-${++seq}`,
});

describe("resolveOperatorByEmail", () => {
  it("只放行 active；目录无人或已停用都按拒绝处理；邮箱大小写 / 前后空格归一", async () => {
    const { directory } = memoryDirectory([operator("a"), operator("b", { status: "disabled" })]);
    await expect(resolveOperatorByEmail(directory, "a@sigla.pro")).resolves.toMatchObject({
      kind: "active",
    });
    await expect(resolveOperatorByEmail(directory, "  A@Sigla.PRO ")).resolves.toMatchObject({
      kind: "active",
    });
    await expect(resolveOperatorByEmail(directory, "b@sigla.pro")).resolves.toEqual({
      kind: "denied",
    });
    await expect(resolveOperatorByEmail(directory, "x@sigla.pro")).resolves.toEqual({
      kind: "denied",
    });
  });
});

describe("resolvePersonaOperator", () => {
  it("按绑定的运营账号反查；未绑定 / 已停用一律 null", async () => {
    const persona = operator("persona", { personaUserId: "u-ops", role: "reviewer" });
    const disabled = operator("disabled", {
      personaUserId: "u-disabled",
      status: "disabled",
    });
    const { directory } = memoryDirectory([operator("a"), persona, disabled]);
    expect((await resolvePersonaOperator(directory, "u-ops"))?.operatorId).toBe("persona");
    expect(await resolvePersonaOperator(directory, "u-disabled")).toBeNull();
    expect(await resolvePersonaOperator(directory, "u-stranger")).toBeNull();
  });
});

describe("运营人员管理", () => {
  const admin = operator("admin", { role: "access_admin" });
  const lead = operator("lead", { role: "lead" });

  it("只有权限管理员能看目录、加人、改人", async () => {
    const { directory } = memoryDirectory([admin, lead]);
    const asLead = actorOf(lead);
    await expect(listOperators({ directory }, asLead)).rejects.toMatchObject({
      code: "OPERATOR_FORBIDDEN",
    });
    await expect(
      addOperator(
        deps(directory),
        asLead,
        {
          email: "n@sigla.pro",
          displayName: "n",
          role: "reviewer",
        },
        "note",
      ),
    ).rejects.toMatchObject({ code: "OPERATOR_FORBIDDEN" });
    await expect(
      changeOperator(deps(directory), asLead, admin.operatorId, { status: "disabled" }, "note"),
    ).rejects.toMatchObject({ code: "OPERATOR_FORBIDDEN" });
  });

  it("加人记创建人并写审计；邮箱重复被拒", async () => {
    const { directory, audits } = memoryDirectory([admin]);
    const created = await addOperator(
      deps(directory),
      actorOf(admin),
      {
        email: "n@sigla.pro",
        displayName: "New",
        role: "reviewer",
      },
      "Joined the team.",
    );
    expect(created).toMatchObject({ status: "active", createdBy: "admin", personaUserId: null });
    expect(audits.at(-1)).toMatchObject({
      operatorId: "admin",
      action: "operator.create",
      targetId: created.operatorId,
      reason: "Joined the team.",
    });
    expect(created.email).toBe("n@sigla.pro");
    await expect(
      addOperator(
        deps(directory),
        actorOf(admin),
        {
          email: "  N@Sigla.PRO ",
          displayName: "X",
          role: "lead",
        },
        "note",
      ),
    ).rejects.toMatchObject({ code: "OPERATOR_EMAIL_TAKEN" });
  });

  it("不能改自己的角色或状态", async () => {
    const other = operator("other", { role: "access_admin" });
    const { directory } = memoryDirectory([admin, other]);
    await expect(
      changeOperator(
        deps(directory),
        actorOf(admin),
        admin.operatorId,
        { role: "reviewer" },
        "note",
      ),
    ).rejects.toMatchObject({ code: "OPERATOR_SELF_CHANGE" });
  });

  it("停用 / 降级最后一个 active 权限管理员被拒，审计不落笔", async () => {
    const disabledAdmin = operator("old", { role: "access_admin", status: "disabled" });
    const { directory, audits, rows } = memoryDirectory([admin, disabledAdmin]);
    // 目标是唯一 active 权限管理员；调用方用目录外的 actor 模拟「另一位管理员已在并发里被停用」的窗口。
    const ghost: OperatorActor = { ...actorOf(admin), operatorId: "ghost" };
    await expect(
      changeOperator(deps(directory), ghost, admin.operatorId, { status: "disabled" }, "note"),
    ).rejects.toMatchObject({ code: "OPERATOR_LAST_ACCESS_ADMIN" });
    expect(audits).toHaveLength(0);
    expect(rows.get("admin")?.status).toBe("active");
  });

  it("改角色写前后值审计；无变化不写", async () => {
    const reviewer = operator("rev");
    const { directory, audits } = memoryDirectory([admin, reviewer]);
    const changed = await changeOperator(
      deps(directory),
      actorOf(admin),
      "rev",
      { role: "lead" },
      "note",
    );
    expect(changed.role).toBe("lead");
    expect(audits.at(-1)?.detail).toEqual({ role: { from: "reviewer", to: "lead" } });
    await changeOperator(deps(directory), actorOf(admin), "rev", { role: "lead" }, "note");
    expect(audits).toHaveLength(1);
  });

  it("改不存在的人 404", async () => {
    const { directory } = memoryDirectory([admin]);
    await expect(
      changeOperator(deps(directory), actorOf(admin), "nobody", { status: "disabled" }, "note"),
    ).rejects.toMatchObject({ code: "OPERATOR_NOT_FOUND" });
  });
});

describe("运营人员目录卡片", () => {
  it("三个角色都能读名字与角色，不带邮箱", async () => {
    const { directory } = memoryDirectory([
      operator("admin", { role: "access_admin" }),
      operator("rev"),
    ]);
    const cards = await listOperatorCards({ directory }, actorOf(operator("rev")));
    expect(cards).toEqual([
      { operatorId: "admin", displayName: "admin", role: "access_admin", status: "active" },
      { operatorId: "rev", displayName: "rev", role: "reviewer", status: "active" },
    ]);
  });
});

describe("绑定 / 解绑运营账号", () => {
  const admin = operator("admin", { role: "access_admin" });

  it("权限管理员能给自己绑；账号已被别人绑 → ACCOUNT_TAKEN，已绑过 → ACCOUNT_BOUND", async () => {
    const ana = operator("ana", { personaUserId: "u-ana" });
    const { directory, audits } = memoryDirectory([admin, ana]);
    const bound = await bindOperatorAccount(
      deps(directory),
      actorOf(admin),
      "admin",
      "u-mia",
      "Own account.",
    );
    expect(bound.personaUserId).toBe("u-mia");
    expect(audits.at(-1)).toMatchObject({
      action: "operator.account.bind",
      targetId: "admin",
      reason: "Own account.",
      detail: { personaUserId: { from: null, to: "u-mia" } },
    });
    const rev = operator("rev");
    const second = memoryDirectory([admin, ana, rev]);
    await expect(
      bindOperatorAccount(deps(second.directory), actorOf(admin), "rev", "u-ana", "n"),
    ).rejects.toMatchObject({ code: "OPERATOR_ACCOUNT_TAKEN" });
    await expect(
      bindOperatorAccount(deps(second.directory), actorOf(admin), "ana", "u-other", "n"),
    ).rejects.toMatchObject({ code: "OPERATOR_ACCOUNT_BOUND" });
    await expect(
      bindOperatorAccount(deps(second.directory), actorOf(rev), "rev", "u-x", "n"),
    ).rejects.toMatchObject({ code: "OPERATOR_FORBIDDEN" });
  });

  it("解绑写审计并返回被释放的账号；没绑过 → ACCOUNT_NOT_BOUND", async () => {
    const tom = operator("tom", { personaUserId: "u-tom" });
    const { directory, audits } = memoryDirectory([admin, tom]);
    const result = await unbindOperatorAccount(
      deps(directory),
      actorOf(admin),
      "tom",
      "Lost device.",
    );
    expect(result).toMatchObject({ releasedUserId: "u-tom", operator: { personaUserId: null } });
    expect(audits.at(-1)?.detail).toEqual({ personaUserId: { from: "u-tom", to: null } });
    await expect(
      unbindOperatorAccount(deps(directory), actorOf(admin), "tom", "again"),
    ).rejects.toMatchObject({ code: "OPERATOR_ACCOUNT_NOT_BOUND" });
  });
});
