// bot 自写 skill 的确认卡执行一侧（SIGLA-2490，ADR-0307 §7.6 / §8）：真实 schema + 真实 repository（node:sqlite 替身）。污染 Run 写出的版本
// 永久不可信、污染来源 = 审批上的；卡上补的目录描述同一事务落下、保持启用；不可训练来源的版本对非不训练模型读取换占位。
import { describe, expect, it } from "vitest";

import { NO_TRAINING_WITHHELD_TEXT, type TaintSource } from "@sigla/agent-tooling";

import type { SkillApprovalFacts } from "../../domain/skills/skillHostPorts";
import { seedBot, setup } from "../../infrastructure/sqlite/__fixtures__/skillsDbHarness";
import { SkillRepository } from "../../infrastructure/sqlite/repositories/skills/SkillRepository";
import { SkillService } from "./SkillService";

const GMAIL: TaintSource = { kind: "connector", connector: "gmail", ref: "alerts@x.com" };
const WEB: TaintSource = { kind: "web", ref: "research.example.com" };
const DRAFT = {
  name: "inbox-triage",
  title: "Inbox triage",
  description: "Triage the inbox.",
  body: "1. Read new mail.\n2. Flag urgent.",
  references: [],
  requiredConnections: [],
};

function harness() {
  const { storage, now, host } = setup();
  const bot = seedBot(host);
  const actor = { botId: bot.botId, botName: bot.name, runId: null, threadId: bot.sessionName };
  let seq = 0;
  const repo = new SkillRepository(
    {
      storage,
      now,
      newId: () => `skill-${String((seq += 1)).padStart(3, "0")}`,
    },
    { host },
  );
  const notified: string[] = [];
  const service = new SkillService({
    skills: () => repo,
    grants: () => ({}),
    isOfficialConnector: () => true,
    stateEvents: () => [],
    notifyAutoDisabled: (skillId) => notified.push(skillId),
    nonce: () => "NONCE",
  });
  return { service, notified, actor, botId: bot.botId };
}

function approval(intent: unknown, taintSources: readonly TaintSource[]): SkillApprovalFacts {
  return { intent, taintSources } as unknown as SkillApprovalFacts;
}

const create = (draft = DRAFT) => ({
  op: "create",
  origin: "user_requested",
  changeNote: "Saved the triage steps.",
  draft,
});

describe("确认卡批准后的写入（§8）", () => {
  it("污染 Run 新建：版本不可信、污染来源 = 审批上的；没补目录描述 → 停用", async () => {
    const h = harness();
    const result = await h.service.applyBotWrite(approval(create(), [WEB]), {
      actor: h.actor,
      derivedFrom: [],
    });
    expect(result).toMatchObject({ ok: true, change: { kind: "created", version: 1 } });
    const [skill] = h.service.snapshot().skills;
    expect(skill).toMatchObject({ trust: "untrusted", enabled: false, catalogDescription: null });
    expect(h.service.get(skill!.skillId)?.taintSources).toEqual([WEB]);
  });

  it("污染 Run 新建 + 卡上补目录描述 → 不可信但启用、目录描述落下", async () => {
    const h = harness();
    await h.service.applyBotWrite(approval(create(), [WEB]), {
      actor: h.actor,
      derivedFrom: [],
      catalogDescription: "Triage my inbox each morning.",
    });
    const [skill] = h.service.snapshot().skills;
    expect(skill).toMatchObject({
      trust: "untrusted",
      enabled: true,
      catalogDescription: "Triage my inbox each morning.",
    });
  });

  it("改已启用的可信 skill 致不可信：不补 → 停用并通知；补了 → 保持启用", async () => {
    for (const catalogDescription of [undefined, "Inbox triage steps."]) {
      const h = harness();
      const own = await h.service.create(DRAFT);
      if (!own.ok) throw new Error("create failed");
      const update = {
        op: "update",
        origin: "user_requested",
        changeNote: "Added a step from the article.",
        skillId: own.skill.skillId,
        baseVersion: 1,
        draft: { ...DRAFT, body: `${DRAFT.body}\n3. Archive newsletters.` },
      };
      await h.service.applyBotWrite(approval(update, [WEB]), {
        actor: h.actor,
        derivedFrom: [],
        ...(catalogDescription === undefined ? {} : { catalogDescription }),
      });
      const after = h.service.get(own.skill.skillId);
      expect(after).toMatchObject({
        currentVersion: 2,
        trust: "untrusted",
        enabled: catalogDescription !== undefined,
      });
      expect(h.notified).toEqual(catalogDescription === undefined ? [own.skill.skillId] : []);
    }
  });

  it("批准前 skill 被改过 → skill_changed，不写", async () => {
    const h = harness();
    const own = await h.service.create(DRAFT);
    if (!own.ok) throw new Error("create failed");
    await h.service.update(own.skill.skillId, {
      ...DRAFT,
      body: "Owner rewrote it.",
      baseVersion: 1,
    });
    const result = await h.service.applyBotWrite(
      approval(
        {
          op: "update",
          origin: "bot_suggested",
          changeNote: "n",
          skillId: own.skill.skillId,
          baseVersion: 1,
          draft: { ...DRAFT, body: "Bot change." },
        },
        [],
      ),
      { actor: h.actor, derivedFrom: [] },
    );
    expect(result).toMatchObject({ ok: false, error: "skill_changed" });
    expect(h.service.get(own.skill.skillId)?.body).toBe("Owner rewrote it.");
  });
});

describe("不可训练内容（§7.6 不变量 2）", () => {
  it("读过 Gmail 的 Run 写出的版本：非不训练模型 read_skill / 点名回占位，不训练的模型读到原文；照样算加载", async () => {
    const h = harness();
    await h.service.applyBotWrite(approval(create(), [GMAIL]), {
      actor: h.actor,
      derivedFrom: [],
      catalogDescription: "Triage my inbox.",
    });
    const [skill] = h.service.snapshot().skills;
    const withheld = h.service.read({ name: DRAFT.name }, h.botId, { noTrainingModel: false });
    if (!withheld.ok || withheld.loaded === null) throw new Error("read failed");
    expect(withheld.output).toMatchObject({ body: NO_TRAINING_WITHHELD_TEXT });
    expect(withheld.taint).toContainEqual(GMAIL);

    const plain = h.service.read({ name: DRAFT.name }, h.botId, { noTrainingModel: true });
    if (!plain.ok || plain.loaded === null) throw new Error("read failed");
    expect(JSON.stringify(plain.output)).toContain("Read new mail.");

    expect(h.service.mentionContent(skill!.skillId, 1, { noTrainingModel: false })).toMatchObject({
      body: NO_TRAINING_WITHHELD_TEXT,
    });
    expect(h.service.mentionContent(skill!.skillId, 1, { noTrainingModel: true })).toMatchObject({
      body: DRAFT.body,
    });
  });
});
