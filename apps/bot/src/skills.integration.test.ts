// Skill 库曳光弹（SIGLA-2480，ADR-0307）：真所有者 DO + 真 Think。模型侧用 provider 替身的 `[system]` / `[tools]` / `[tool:read_skill@{…}]`
// 脚本驱动。覆盖：编辑器新建 / 编辑出版本 / 并发与重名 / 启停；目录段的位置与有无；`read_skill` 读当前版本、每 Run 6 次、不扣 tool 预算；
// Run 的已加载 skill 版本集合、`lastLoadedAt`、线程副本索引与回复末尾「Used skills」投影。
import { env, runInDurableObject } from "cloudflare:test";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
import { type SkillDetail } from "@sigla/skills/server";

import {
  call,
  ChatClient,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  installKek,
  LONG,
  openAccess,
  ownerStub,
  runsOf,
} from "../tests/testing/longThreadKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { createOwnerStores } from "./owner/ownerStores";

const DRAFT = {
  name: "morning-note",
  title: "Morning Brief",
  description: "Write the user's morning market brief. Use when the user asks for a morning brief.",
  body: "1. Read BTC and ETH prices.\n2. List three bullet points.\n3. End with SKILL-MARKER-V1.",
};

const clients: ChatClient[] = [];
async function open(botId: string): Promise<ChatClient> {
  const client = await ChatClient.open(botId);
  clients.push(client);
  return client;
}

async function createSkill(body: Record<string, unknown> = DRAFT): Promise<SkillDetail> {
  const response = await call("/skills", { method: "POST", body });
  expect(response.status).toBe(201);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

async function allSkills(): Promise<SkillDetail[]> {
  const response = await call("/skills");
  expect(response.status).toBe(200);
  return (await response.json<{ skills: SkillDetail[] }>()).skills;
}

async function runOf(botId: string, requestId: string): Promise<Run> {
  const run = (await runsOf(botId)).find((candidate) => candidate.operationId === requestId);
  if (run === undefined) throw new Error(`no run ${requestId}`);
  return run;
}

/** 本 bot 热尾里 `read_skill` 落下的输出（按序）。 */
function readOutputs(botId: string): Promise<Record<string, unknown>[]> {
  return runInDurableObject(ownerStub(), async (instance, state) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: {
          harness: {
            session(name: string): {
              messages(): Promise<
                { parts: { type: string; state?: string; output?: unknown }[] }[]
              >;
            };
          };
        };
      }
    ).runtime;
    const bot = createOwnerStores(state.storage).bots.get(botId);
    if (bot === null) throw new Error("no bot");
    const messages = await runtime.harness.session(bot.sessionName).messages();
    return messages.flatMap((message) =>
      message.parts
        .filter((part) => part.type === "tool-read_skill" && part.state === "output-available")
        .map((part) => part.output as Record<string, unknown>),
    );
  });
}

const readSkill = (name: string, times = 1) =>
  `[tool:read_skill${times > 1 ? `*${String(times)}` : ""}@${JSON.stringify({ name })}]`;
const readSkillWith = (input: Record<string, string>) =>
  `[tool:read_skill@${JSON.stringify(input)}]`;

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await deleteAllBots();
  await runInDurableObject(ownerStub(), (_instance, state) => {
    for (const table of [
      "skill_thread_refs",
      "skill_version_files",
      "skill_versions",
      "skill_blobs",
      "skill_entries",
      "bot_profile_entries",
    ]) {
      state.storage.sql.exec(`DELETE FROM ${table}`);
    }
  });
}, 60_000);

describe("Skill 库编辑器（ADR-0307 §2 / §3 / §7.1）", () => {
  it("新建 v1 可信启用；编辑出 v2；内容没变不出版本；baseVersion 过期 409；重名 409；不合规 422 带逐字段问题", async () => {
    const created = await createSkill();
    expect(created).toMatchObject({
      name: "morning-note",
      title: "Morning Brief",
      enabled: true,
      currentVersion: 1,
      lastLoadedAt: null,
      body: DRAFT.body,
    });

    const edited = await call(`/skills/${created.skillId}`, {
      method: "PUT",
      body: { ...DRAFT, body: `${DRAFT.body}\r\n4. Café`, baseVersion: 1 },
    });
    expect(edited.status).toBe(200);
    const v2 = await edited.json<{ skill: SkillDetail; versionCreated: boolean }>();
    expect(v2).toMatchObject({ versionCreated: true, skill: { currentVersion: 2 } });
    // 文本卫生：CRLF → LF、NFC
    expect(v2.skill.body.endsWith("\n4. Café")).toBe(true);

    const same = await call(`/skills/${created.skillId}`, {
      method: "PUT",
      body: { ...DRAFT, body: v2.skill.body, baseVersion: 2 },
    });
    expect(await same.json()).toMatchObject({
      versionCreated: false,
      skill: { currentVersion: 2 },
    });

    const stale = await call(`/skills/${created.skillId}`, {
      method: "PUT",
      body: { ...DRAFT, body: "older edit", baseVersion: 1 },
    });
    expect(stale.status).toBe(409);
    // 带回服务端当前版本全部内容（SIGLA-2484：壳据此出字段 diff）
    expect(await stale.json()).toMatchObject({
      error: "SKILL_CHANGED",
      currentVersion: 2,
      skill: { currentVersion: 2, body: v2.skill.body },
    });

    const taken = await call("/skills", {
      method: "POST",
      body: { ...DRAFT, name: "Morning-Brief" },
    });
    expect(taken.status).toBe(422);
    const dup = await call("/skills", { method: "POST", body: { ...DRAFT, title: "Other" } });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toEqual({ error: "NAME_TAKEN" });

    const invalid = await call("/skills", {
      method: "POST",
      body: { name: "bad--name", title: "", description: " ", body: "x\u0000" },
    });
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toEqual({
      error: "INVALID_DRAFT",
      issues: [
        { field: "name", code: "invalid_name" },
        { field: "description", code: "required" },
        { field: "body", code: "contains_nul" },
      ],
    });

    // 版本表：两版，v2 的父版本是 v1，来源 owner_edit、污染来源集合为空；正文按内容寻址各一份 blob
    const versions = await runInDurableObject(ownerStub(), (_instance, state) =>
      state.storage.sql
        .exec<{ version: number; parent_version: number | null; origin: string; taint: string }>(
          `SELECT version, parent_version, origin, taint_sources_json AS taint FROM skill_versions
           WHERE skill_id = ? ORDER BY version`,
          created.skillId,
        )
        .toArray(),
    );
    expect(versions).toEqual([
      { version: 1, parent_version: null, origin: "owner_edit", taint: "[]" },
      { version: 2, parent_version: 1, origin: "owner_edit", taint: "[]" },
    ]);
  });

  it("启停写所有者级审计；停用后不在目录里", async () => {
    const skill = await createSkill();
    const off = await call(`/skills/${skill.skillId}/state`, {
      method: "PATCH",
      body: { enabled: false },
    });
    expect(await off.json()).toMatchObject({ skill: { enabled: false } });
    expect((await allSkills()).map((item) => item.enabled)).toEqual([false]);
    const audit = await runInDurableObject(ownerStub(), (_instance, state) =>
      createOwnerStores(state.storage).audit.listOwnerEventsByStage(["skill_state_changed"], 5),
    );
    expect(audit.map((event) => event.detail)).toEqual([
      { skillId: skill.skillId, field: "enabled", enabled: false, actor: "owner" },
    ]);
    const missing = await call("/skills/nope/state", { method: "PATCH", body: { enabled: true } });
    expect(missing.status).toBe(404);
  });
});

describe("上传导入与导出（SIGLA-2487，ADR-0307 §2）", () => {
  it("上传 zip 落库停用不可信；压缩包拒收 422；单个导出 zip / SKILL.md、全部导出一个 zip，库状态不进文件", async () => {
    const bytes = zipSync({
      "risk-scan/SKILL.md": strToU8(
        "---\nname: risk-scan\ndescription: Check risk.\nlicense: MIT\n---\n\nRead references/limits.md.\n",
      ),
      "risk-scan/references/limits.md": strToU8("Max 5x."),
    });
    const base64 = btoa(String.fromCharCode(...bytes));
    const uploaded = await call("/skills/import", {
      method: "POST",
      body: { file: { name: "risk-scan.zip", base64 } },
    });
    expect(uploaded.status).toBe(201);
    const { skill } = await uploaded.json<{ skill: SkillDetail }>();
    expect(skill).toMatchObject({
      enabled: false,
      trust: "untrusted",
      references: [{ path: "references/limits.md", content: "Max 5x." }],
      passthrough: { license: "MIT", compatibility: null, metadata: {} },
    });

    const bomb = zipSync({ "SKILL.md": new Uint8Array(512 * 1024) });
    const rejected = await call("/skills/import", {
      method: "POST",
      body: { file: { name: "bomb.zip", base64: btoa(String.fromCharCode(...bomb)) } },
    });
    expect(rejected.status).toBe(422);
    expect(await rejected.json()).toEqual({ error: "INVALID_IMPORT", issue: "compression_ratio" });

    const one = await call(`/skills/${skill.skillId}/export`);
    expect(one.status).toBe(200);
    expect(one.headers.get("content-type")).toBe("application/zip");
    expect(one.headers.get("content-disposition")).toBe('attachment; filename="risk-scan.zip"');
    const files = unzipSync(new Uint8Array(await one.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual([
      "risk-scan/SKILL.md",
      "risk-scan/references/limits.md",
    ]);
    expect(new TextDecoder().decode(files["risk-scan/SKILL.md"])).not.toMatch(/enabled|untrusted/);

    const plain = await createSkill();
    const single = await call(`/skills/${plain.skillId}/export`);
    expect(single.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(await single.text()).toContain('name: "morning-note"');

    const all = await call("/skills/export");
    expect(all.headers.get("content-disposition")).toBe('attachment; filename="sigla-skills.zip"');
    expect(Object.keys(unzipSync(new Uint8Array(await all.arrayBuffer()))).sort()).toEqual([
      "morning-note/SKILL.md",
      "risk-scan/SKILL.md",
      "risk-scan/references/limits.md",
    ]);
    expect((await call("/skills/missing-id/export")).status).toBe(404);
  });
});

describe("目录段与 read_skill（ADR-0307 §4.1 / §4.2 / §5.2）", () => {
  it("无 skill：system prompt 没有目录段与「用 skill」规则，tool 集没有 read_skill", async () => {
    const bot = await createBot("Plain", { preload: false });
    const client = await open(bot);
    await client.say("r1", "[system]");
    const system = client.answer("r1");
    expect(system).not.toContain("Skills (methods for recurring tasks");
    expect(system).not.toContain("read_skill");
    await client.say("r2", "[tools]");
    expect(client.answer("r2")).not.toContain("read_skill");
  });

  it("有启用的 skill：目录段在连接名单后、画像前，按 name 字典序；read_skill 可见；停用后下一 Run 起都不见", async () => {
    expect((await call("/profile", { method: "POST", body: { body: "Speaks zh" } })).status).toBe(
      201,
    );
    const brief = await createSkill();
    await createSkill({
      ...DRAFT,
      name: "a-risk-scan",
      title: "",
      description: `Check portfolio risk. ${"x".repeat(300)}`,
    });
    const bot = await createBot("Scout", { preload: false });
    const client = await open(bot);
    await client.say("r1", "[system]");
    const system = client.answer("r1");
    const connections = system.indexOf("Connections this bot can use");
    const catalog = system.indexOf("Skills (methods for recurring tasks");
    const profile = system.indexOf("User profile");
    expect(connections).toBeGreaterThan(-1);
    expect(catalog).toBeGreaterThan(connections);
    expect(profile).toBeGreaterThan(catalog);
    expect(system).toContain("first read that skill with `read_skill`");
    const risk = system.indexOf("- a-risk-scan: Check portfolio risk.");
    expect(risk).toBeGreaterThan(catalog);
    expect(system.indexOf(`- morning-note: ${DRAFT.description}`)).toBeGreaterThan(risk);
    // 目录描述截到 200 字符
    const riskLine = system.slice(risk).split("\n")[0] ?? "";
    expect([...riskLine.slice("- a-risk-scan: ".length)]).toHaveLength(200);
    await client.say("r2", "[tools]");
    expect(client.answer("r2")).toContain("read_skill");

    for (const skill of [
      brief,
      ...(await allSkills()).filter((s) => s.skillId !== brief.skillId),
    ]) {
      await call(`/skills/${skill.skillId}/state`, { method: "PATCH", body: { enabled: false } });
    }
    await client.say("r3", "[system]");
    expect(client.answer("r3")).not.toContain("Skills (methods for recurring tasks");
    await client.say("r4", "[tools]");
    expect(client.answer("r4")).not.toContain("read_skill");
  });

  it("read_skill(name) 回当前版本正文与版本号；第 7 次 skill_read_budget_exhausted；不扣 tool 预算；Run 记已加载版本、lastLoadedAt、线程索引与 Used skills", async () => {
    const skill = await createSkill();
    await call(`/skills/${skill.skillId}`, {
      method: "PUT",
      body: { ...DRAFT, body: DRAFT.body.replace("V1", "V2"), baseVersion: 1 },
    });
    const bot = await createBot("Scout", { preload: false });
    const client = await open(bot);

    await client.say("r1", readSkill("morning-note"));
    const [first] = await readOutputs(bot);
    expect(first).toEqual({
      skillId: skill.skillId,
      name: "morning-note",
      version: 2,
      description: DRAFT.description,
      body: DRAFT.body.replace("V1", "V2"),
      references: [],
    });
    const run = await runOf(bot, "r1");
    expect(run.toolCallCount).toBe(0);
    expect(run.loadedSkills).toEqual([
      { skillId: skill.skillId, version: 2, trust: "trusted", origin: "owner_edit" },
    ]);
    const [stored] = await allSkills();
    expect(stored?.lastLoadedAt).not.toBeNull();
    const refs = await runInDurableObject(ownerStub(), (_instance, state) =>
      state.storage.sql
        .exec<{ skill_id: string; message_id: string; kind: string }>(
          "SELECT skill_id, message_id, kind FROM skill_thread_refs WHERE bot_id = ?",
          bot,
        )
        .toArray(),
    );
    expect(refs).toEqual([
      { skill_id: skill.skillId, message_id: run.lastMessageId, kind: "read" },
    ]);
    // 回复末尾「Used skills」：Run 摘要随消息投影（标题 + 版本）
    await client.until(() =>
      JSON.stringify(client.frames).includes(
        JSON.stringify({ skillId: skill.skillId, version: 2, label: "Morning Brief" }),
      ),
    );

    await client.say("r2", readSkill("nope"));
    expect((await readOutputs(bot)).at(-1)).toMatchObject({ error: "skill_not_found" });

    await client.say("r3", readSkill("morning-note", 7));
    const outputs = (await readOutputs(bot)).slice(-7);
    expect(outputs.filter((output) => output["version"] === 2)).toHaveLength(6);
    expect(
      outputs.filter((output) => output["error"] === "skill_read_budget_exhausted"),
    ).toHaveLength(1);
    const budgeted = await runOf(bot, "r3");
    expect(budgeted.toolCallCount).toBe(0);
    expect(budgeted.loadedSkills).toHaveLength(1);
  }, 90_000);
});

describe("加载时扫描（SIGLA-2486，ADR-0307 §5.5）", () => {
  it("加载时命中拒收档：read_skill 回 skill_unavailable（不带原因）、skill 自动停用并写审计、推送所有者 skill_auto_disabled", async () => {
    const skill = await createSkill();
    // 规则集升级后才命中的存量内容：直接改 blob 模拟（写入时的扫描没拦到）
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE skill_blobs SET text = ? WHERE text = ?",
        `${DRAFT.body}\u202E`,
        DRAFT.body,
      );
    });
    const bot = await createBot("Scout", { preload: false });
    const client = await open(bot);
    await client.say("r1", readSkill("morning-note"));
    expect((await readOutputs(bot)).at(-1)).toEqual({
      error: "skill_unavailable",
      message: "This skill can't be used right now. Go on without it.",
    });
    expect((await runOf(bot, "r1")).loadedSkills).toEqual([]);
    const [stored] = await allSkills();
    expect(stored?.enabled).toBe(false);
    const activity = await (await call("/skills/activity")).json<{ activity: unknown[] }>();
    expect(activity.activity[0]).toMatchObject({
      skillId: skill.skillId,
      field: "enabled",
      enabled: false,
      actor: "system",
      reason: "scan_rejected",
    });
    // 本地 Queue 异步投递：多等几轮再取
    await new Promise((resolve) => setTimeout(resolve, 200));
    const server = env.SERVER as unknown as {
      pushedIntents(): Promise<
        { userId: string; thread: unknown; template: Record<string, unknown> }[]
      >;
    };
    const intents = (await server.pushedIntents()).filter(
      (intent) => intent.userId === LONG.userId && intent.template["key"] === "skill_auto_disabled",
    );
    expect(intents).toEqual([
      expect.objectContaining({
        thread: null,
        template: { key: "skill_auto_disabled", reason: "scan_rejected" },
      }),
    ]);
  }, 90_000);
});

describe("参考资料与 read_skill 的 path / query（ADR-0307 §2 / §4.2）", () => {
  const FORMAT = { path: "references/format.md", content: "# Format\nREFERENCE-MARKER" };
  const BIG = { path: "references/big.txt", content: "a".repeat(45_000) };

  it("参考资料随版本存取：按 path 排序回给编辑器；改参考资料出新版本；单文件问题带 path；整份 ≤ 200,000", async () => {
    const created = await createSkill({ ...DRAFT, references: [FORMAT, BIG] });
    expect(created.references).toEqual([BIG, FORMAT]);

    const edited = await call(`/skills/${created.skillId}`, {
      method: "PUT",
      body: { ...DRAFT, references: [FORMAT], baseVersion: 1 },
    });
    expect(await edited.json()).toMatchObject({
      versionCreated: true,
      skill: { currentVersion: 2, references: [FORMAT] },
    });
    // 内容总量（正文 + 参考）记在版本上；v2 只剩 FORMAT
    const chars = await runInDurableObject(ownerStub(), (_instance, state) =>
      state.storage.sql
        .exec<{ version: number; content_chars: number }>(
          "SELECT version, content_chars FROM skill_versions WHERE skill_id = ? ORDER BY version",
          created.skillId,
        )
        .toArray(),
    );
    expect(chars).toEqual([
      { version: 1, content_chars: DRAFT.body.length + FORMAT.content.length + BIG.content.length },
      { version: 2, content_chars: DRAFT.body.length + FORMAT.content.length },
    ]);

    const invalid = await call("/skills", {
      method: "POST",
      body: {
        ...DRAFT,
        name: "other",
        references: [
          { path: "references/run.py", content: "x" },
          { path: "references/a/b.md", content: "x" },
        ],
      },
    });
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toEqual({
      error: "INVALID_DRAFT",
      issues: [
        { field: "references", code: "unsupported_extension", path: "references/run.py" },
        { field: "references", code: "invalid_path", path: "references/a/b.md" },
      ],
    });
    const tooLarge = await call("/skills", {
      method: "POST",
      body: {
        ...DRAFT,
        name: "huge",
        references: ["a", "b", "c", "d", "e"].map((name) => ({
          path: `references/${name}.md`,
          content: "x".repeat(45_000),
        })),
      },
    });
    expect(await tooLarge.json()).toEqual({
      error: "INVALID_DRAFT",
      issues: [{ field: "references", code: "skill_too_large" }],
    });
  });

  it("read_skill：name 回参考文件路径；name + path 读一个参考文件（大文件截断并提示拆分）；没有的 path 报错；读参考也记已加载", async () => {
    const skill = await createSkill({ ...DRAFT, references: [FORMAT, BIG] });
    const bot = await createBot("Scout", { preload: false });
    const client = await open(bot);

    await client.say(
      "r1",
      [
        readSkill("morning-note"),
        readSkillWith({ name: "morning-note", path: FORMAT.path }),
        readSkillWith({ name: "morning-note", path: BIG.path }),
        readSkillWith({ name: "morning-note", path: "references/nope.md" }),
        readSkillWith({ name: "morning-note", path: "SKILL.md" }),
      ].join(" "),
    );
    const [body, format, big, missing, bodyAsPath] = await readOutputs(bot);
    expect(body).toMatchObject({ references: [BIG.path, FORMAT.path] });
    expect(format).toEqual({
      skillId: skill.skillId,
      name: "morning-note",
      version: 1,
      path: FORMAT.path,
      content: FORMAT.content,
    });
    expect(big).toMatchObject({ path: BIG.path, truncated: expect.stringContaining("split") });
    expect((big!["content"] as string).length).toBeLessThan(BIG.content.length);
    expect(missing).toMatchObject({ error: "skill_reference_not_found" });
    expect(bodyAsPath).toMatchObject({ error: "skill_reference_not_found" });
    const run = await runOf(bot, "r1");
    expect(run.loadedSkills).toEqual([
      { skillId: skill.skillId, version: 1, trust: "trusted", origin: "owner_edit" },
    ]);
  }, 60_000);

  it("read_skill(query)：BM25 只回 name + 描述（不回正文、不算加载）；不返回停用、仅点名、不在可见范围的 skill", async () => {
    await createSkill({
      ...DRAFT,
      name: "funding-scan",
      description: "Scan perps for extreme funding rates.",
    });
    await createSkill({ ...DRAFT, name: "funding-off", description: "Funding rates report." });
    await createSkill({
      ...DRAFT,
      name: "funding-owner",
      description: "Funding rates for the owner.",
    });
    await createSkill({
      ...DRAFT,
      name: "funding-scoped",
      description: "Funding rates for one bot.",
    });
    await createSkill({ ...DRAFT, name: "risk-scan", description: "Check leverage risk." });
    const byName = new Map((await allSkills()).map((skill) => [skill.name, skill.skillId]));
    await call(`/skills/${byName.get("funding-off")!}/state`, {
      method: "PATCH",
      body: { enabled: false },
    });
    const bot = await createBot("Scout", { preload: false });
    const other = await createBot("Pilot", { preload: false });
    await call(`/skills/${byName.get("funding-owner")!}/state`, {
      method: "PATCH",
      body: { invocation: "owner_only" },
    });
    await call(`/skills/${byName.get("funding-scoped")!}/state`, {
      method: "PATCH",
      body: { scope: { mode: "bots", botIds: [other] } },
    });
    const client = await open(bot);

    await client.say("r1", readSkillWith({ query: "funding rates" }));
    const [hits] = await readOutputs(bot);
    expect(hits).toEqual({
      skills: [{ name: "funding-scan", description: "Scan perps for extreme funding rates." }],
    });
    expect((await runOf(bot, "r1")).loadedSkills).toEqual([]);
    // 不在目录里的也读不到正文
    await client.say("r2", readSkill("funding-owner"));
    expect((await readOutputs(bot)).at(-1)).toMatchObject({ error: "skill_not_found" });
  }, 60_000);
});
