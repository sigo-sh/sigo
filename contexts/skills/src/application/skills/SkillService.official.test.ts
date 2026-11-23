// 官方 skill 与官方引用条目（SIGLA-2494，ADR-0307 §10）：真实 schema + 真实 repository，只把 DO 的 SqlStorage 换成 node:sqlite 替身。
import { describe, expect, it } from "vitest";

import {
  officialSkillEntryId,
  officialSkillLatest,
} from "../../domain/skills/official/officialSkills";
import type { SkillCreateRequest } from "../../domain/skills/skillProtocol";
import { seedBot, setup } from "../../infrastructure/sqlite/__fixtures__/skillsDbHarness";
import { openSkillsDatabase } from "../../infrastructure/sqlite/skillsDatabase";
import { SkillService } from "./SkillService";

const DRAFT: SkillCreateRequest = {
  name: "my-notes",
  title: "",
  description: "Take notes.",
  body: "Write notes.",
  references: [],
  requiredConnections: [],
};

function harness() {
  const { storage, repos, host, now } = setup();
  const service = new SkillService({
    skills: () => repos.skills,
    grants: () => ({}),
    isOfficialConnector: () => true,
    stateEvents: () => [],
    nonce: () => "NONCE",
  });
  return { storage, repos, host, now, service };
}

describe("全员预置（§10）", () => {
  it("新所有者开库即有两条启用、全部 bot 的官方条目；官方目录里另两份可添加", () => {
    const { service } = harness();
    const snapshot = service.snapshot();
    expect(snapshot.skills).toEqual([]);
    expect(snapshot.usage.count).toBe(0); // 官方条目不计数量配额
    expect(snapshot.official).toEqual([
      expect.objectContaining({
        skillId: "official-risk-check",
        key: "risk-check",
        enabled: true,
        retired: false,
        invocation: "model_and_owner",
        scope: { mode: "all_bots" },
        latestVersion: 1,
      }),
      expect.objectContaining({ key: "trade-journal", enabled: true, scope: { mode: "all_bots" } }),
    ]);
    expect(snapshot.officialCatalog).toEqual([
      { key: "morning-brief", latestVersion: 1, status: { kind: "available" } },
      {
        key: "risk-check",
        latestVersion: 1,
        status: { kind: "added", skillId: "official-risk-check" },
      },
      { key: "trade-review", latestVersion: 1, status: { kind: "available" } },
      {
        key: "trade-journal",
        latestVersion: 1,
        status: { kind: "added", skillId: "official-trade-journal" },
      },
    ]);
  });

  it("存量补齐幂等：再开库不重复加；所有者移除后再开库不加回；撞名的跳过并显示「因重名未添加」", () => {
    const { storage, repos, host, service } = harness();
    expect(service.removeOfficial("trade-journal")).toBe(true);
    // 模拟存量所有者：预置记账清空、手里已有一份叫 risk-check 的所有者 skill（本票之前可建）
    storage.sql.exec(`DELETE FROM skill_official_preinstalls`);
    storage.sql.exec(`DELETE FROM skill_entries WHERE kind = 'official'`);
    storage.sql.exec(
      `INSERT INTO skill_entries (skill_id, kind, name, current_version, enabled, created_at, updated_at)
       VALUES ('legacy', 'owned', 'risk-check', 1, 1, 'x', 'x')`,
    );
    expect(repos.skills.preinstallOfficial(["risk-check", "trade-journal"])).toEqual([
      "trade-journal",
    ]);
    expect(repos.skills.preinstallOfficial(["risk-check", "trade-journal"])).toEqual([]);
    // 重开库（同一入口）也不再动
    const reopened = openSkillsDatabase(storage, { host });
    expect(reopened.skills.officialEntries().map((entry) => entry.key)).toEqual(["trade-journal"]);
    expect(reopened.skills.officialCatalog().find((item) => item.key === "risk-check")).toEqual({
      key: "risk-check",
      latestVersion: 1,
      status: { kind: "name_in_use", skillId: "legacy" },
    });
    // 移除后再开库不加回
    reopened.skills.removeOfficial("trade-journal");
    expect(openSkillsDatabase(storage, { host }).skills.officialEntries()).toEqual([]);
  });
});

describe("官方条目的库状态与目录（§10 / §4）", () => {
  it("目录与 read_skill：name = key，正文现读平台最新版、恒可信不包装；停用 / 仅点名 / 范围外即不在", () => {
    const { host, service } = harness();
    const bot = seedBot(host);
    const latest = officialSkillLatest("risk-check")!;
    expect(service.catalog(bot.botId).map((entry) => entry.name)).toEqual([
      "risk-check",
      "trade-journal",
    ]);
    const read = service.read({ name: "risk-check" }, bot.botId, { noTrainingModel: false });
    expect(read).toMatchObject({
      ok: true,
      output: { name: "risk-check", version: 1, body: latest.body },
      loaded: {
        skillId: "official-risk-check",
        version: 1,
        trust: "trusted",
        origin: "official",
      },
      taint: [],
    });
    expect(service.setOfficialState("risk-check", { enabled: false })).toMatchObject({
      enabled: false,
    });
    expect(service.setOfficialState("trade-journal", { invocation: "owner_only" })).toMatchObject({
      invocation: "owner_only",
    });
    expect(service.catalog(bot.botId)).toEqual([]);
    expect(
      service.read({ name: "risk-check" }, bot.botId, { noTrainingModel: true }),
    ).toMatchObject({ ok: false });
    // 仅点名的仍可 `/` 点名，钉住平台版本
    expect(service.resolveMentions(["official-trade-journal"], bot.botId)).toEqual([
      { skillId: "official-trade-journal", version: 1, trust: "trusted", origin: "official" },
    ]);
    expect(
      service.mentionContent("official-trade-journal", 1, { noTrainingModel: true }),
    ).toMatchObject({ name: "trade-journal", version: 1, trusted: true });
    // 范围外的 bot 看不到
    expect(
      service.setOfficialState("trade-journal", {
        invocation: "model_and_owner",
        scope: { mode: "bots", botIds: [bot.botId] },
      }),
    ).toMatchObject({ scope: { mode: "bots", botIds: [bot.botId] } });
    expect(service.catalog("other-bot")).toEqual([]);
    expect(service.catalog(bot.botId).map((entry) => entry.name)).toEqual(["trade-journal"]);
  });

  it("添加 / 移除：添加幂等；所有者 skill 占了 name → name_in_use；没有这个官方 skill → official_skill_not_found", async () => {
    const { service } = harness();
    expect(service.addOfficial("morning-brief")).toMatchObject({
      skillId: officialSkillEntryId("morning-brief"),
      enabled: true,
    });
    expect(service.addOfficial("morning-brief")).toMatchObject({ key: "morning-brief" });
    expect(service.removeOfficial("morning-brief")).toBe(true);
    expect(service.removeOfficial("morning-brief")).toBe(false);
    expect(service.addOfficial("nope")).toBe("official_skill_not_found");
    expect(service.setOfficialState("nope", { enabled: true })).toBe("official_skill_not_found");
  });
});

describe("name 命名空间（§2 / §10）", () => {
  it("编辑器新建 / 改名撞官方 key 被拒；导入撞名给建议名", async () => {
    const { service } = harness();
    expect(await service.create({ ...DRAFT, name: "risk-check" })).toMatchObject({
      ok: false,
      error: "name_taken",
    });
    const own = await service.create(DRAFT);
    if (!own.ok) throw new Error("create failed");
    expect(
      await service.update(own.skill.skillId, {
        ...DRAFT,
        name: "trade-review",
        baseVersion: own.skill.currentVersion,
      }),
    ).toMatchObject({ ok: false, error: "name_taken" });
    expect(
      await service.importSkill({
        text: "---\nname: trade-journal\ndescription: Journal.\n---\nBody.\n",
      }),
    ).toEqual({ ok: false, error: "name_taken", suggestedName: "trade-journal-2" });
  });
});

describe("复制为我的（§10）", () => {
  it("得到可信、启用、全部 bot 的所有者 skill：origin = copy_official，派生自记官方 key + 平台版本，标题取壳给的译文", async () => {
    const { service } = harness();
    const copied = await service.copyOfficial("risk-check", { title: "风控检查" });
    if (!copied.ok) throw new Error("copy failed");
    const latest = officialSkillLatest("risk-check")!;
    expect(copied.skill).toMatchObject({
      name: "my-risk-check",
      title: "风控检查",
      description: latest.description,
      body: latest.body,
      origin: "copy_official",
      trust: "trusted",
      enabled: true,
      scope: { mode: "all_bots" },
      currentVersion: 1,
      taintSources: [],
      derivedFrom: [
        {
          skillId: "official-risk-check",
          version: 1,
          trust: "trusted",
          origin: "official",
          label: "risk-check",
          contentHash: null,
          officialKey: "risk-check",
        },
      ],
    });
    expect(service.snapshot().usage.count).toBe(1);
    // 再复制：占用递增；标题空 → 英文标题
    const again = await service.copyOfficial("risk-check", { title: "  " });
    expect(again).toMatchObject({
      ok: true,
      skill: { name: "my-risk-check-2", title: "Risk Check" },
    });
    expect(await service.copyOfficial("nope", { title: "x" })).toEqual({
      ok: false,
      error: "official_skill_not_found",
    });
  });

  it("复制出的 skill 可直接导出；官方条目本身不进导出", async () => {
    const { service } = harness();
    await service.copyOfficial("trade-review", { title: "" });
    expect(service.exportOne("official-risk-check", new Date())).toBeNull();
    expect(service.exportAll(new Date()).fileName).toBe("sigla-skills.zip");
    expect(service.snapshot().skills.map((skill) => skill.name)).toEqual(["my-trade-review"]);
  });
});
