// plan 排序与 next 选票：吃 tracker 适配层的规整形状（fixture = 真实 Linear 输出）
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import { gateTargets, nextReport, planTickets, refreshCommits } from "./pipeline.mjs";
import { normalizeLinearParent, normalizeMulticaParent } from "./tracker.mjs";

const parentFixture = (name) =>
  normalizeLinearParent(
    JSON.parse(fs.readFileSync(new URL(`./fixtures/linear/${name}`, import.meta.url), "utf8")),
  );

const SKILL = parentFixture("SIGLA-2479.children.json");
const WEBHOOK = parentFixture("SIGLA-2438.children.json");

describe("planTickets：排序", () => {
  it("按 blocked-by 拓扑排序，同层按票号升序", () => {
    assert.deepEqual(
      planTickets(SKILL, null).map((ticket) => ticket.id),
      [
        "SIGLA-2480",
        "SIGLA-2481",
        "SIGLA-2482",
        "SIGLA-2483",
        "SIGLA-2484",
        "SIGLA-2485",
        "SIGLA-2486",
        "SIGLA-2487",
        "SIGLA-2488",
        "SIGLA-2489",
        "SIGLA-2490",
        "SIGLA-2491",
        "SIGLA-2492",
        "SIGLA-2493",
        "SIGLA-2494",
        "SIGLA-2495",
        "SIGLA-2496",
        "SIGLA-2497",
        "SIGLA-2498",
      ],
    );
  });

  it("流水线外的阻塞方不参与排序但留在 blockers 里", () => {
    const [first] = planTickets(WEBHOOK, null);
    assert.equal(first.id, "SIGLA-2439");
    assert.deepEqual(first.blockers, ["SIGLA-2420"]);
  });

  it("blocked-by 有环则报错并列出环上的票", () => {
    const cyclic = {
      title: "环",
      children: [
        {
          id: "X-1",
          title: "a",
          stage: null,
          statusCategory: "backlog",
          stateName: "Backlog",
          labels: [],
          blockers: ["X-2"],
        },
        {
          id: "X-2",
          title: "b",
          stage: null,
          statusCategory: "backlog",
          stateName: "Backlog",
          labels: [],
          blockers: ["X-1"],
        },
      ],
    };
    assert.throws(() => planTickets(cyclic, null), /blocked-by 有环：X-1, X-2/);
  });
});

describe("planTickets：首次分类", () => {
  const status = Object.fromEntries(
    planTickets(SKILL, null).map((ticket) => [ticket.id, ticket.status]),
  );

  it("tracker 已关闭 → done；设计稿标题 → design；其余 → pending", () => {
    assert.equal(status["SIGLA-2488"], "done");
    assert.equal(status["SIGLA-2489"], "pending");
    assert.equal(status["SIGLA-2497"], "design");
  });

  it("ready-for-human 且非设计稿 → skip", () => {
    const human = {
      title: "p",
      children: [
        {
          ...SKILL.children.find((child) => child.id === "SIGLA-2490"),
          labels: ["ready-for-human"],
        },
      ],
    };
    assert.equal(planTickets(human, null)[0].status, "skip");
  });

  it("cancelled 也算关闭", () => {
    const cancelled = {
      title: "p",
      children: [
        {
          ...SKILL.children.find((child) => child.id === "SIGLA-2490"),
          statusCategory: "cancelled",
        },
      ],
    };
    assert.equal(planTickets(cancelled, null)[0].status, "done");
  });
});

describe("planTickets：交人验收", () => {
  const child = (statusCategory) => ({
    title: "p",
    children: [{ ...SKILL.children.find((c) => c.id === "SIGLA-2490"), statusCategory }],
  });
  const previous = { tickets: [{ id: "SIGLA-2490", status: "done", commit: "abc" }] };

  it("编排者已置 done、tracker 停在 in_review → 仍是 done，不被同步回 pending", () => {
    assert.equal(planTickets(child("in_review"), previous)[0].status, "done");
  });

  it("编排者置 done 但 tracker 回到 in_progress（验收退回）→ 重新 pending", () => {
    assert.equal(planTickets(child("in_progress"), previous)[0].status, "pending");
  });
});

describe("planTickets：合并编排者字段", () => {
  const previous = {
    tickets: [
      {
        id: "SIGLA-2489",
        status: "running",
        model: "opus",
        pane: "w1:p2",
        agent: "a1",
        commit: null,
        note: null,
      },
      {
        id: "SIGLA-2490",
        status: "done",
        model: "flash",
        pane: null,
        agent: null,
        commit: "abc",
        note: "n",
      },
      {
        id: "SIGLA-2488",
        status: "running",
        model: "opus",
        pane: null,
        agent: null,
        commit: "8d2cdc0b8",
        note: null,
      },
    ],
  };
  const byId = Object.fromEntries(
    planTickets(SKILL, previous).map((ticket) => [ticket.id, ticket]),
  );

  it("tracker 未关闭时保留编排者写的非 done 状态与其余字段", () => {
    assert.deepEqual(byId["SIGLA-2489"], {
      id: "SIGLA-2489",
      title: "bot 自写 skill：save_skill 自动写路径、回执与撤销、锁定与开关",
      trackerState: "Backlog",
      stage: null,
      labels: ["ready-for-agent"],
      blockers: ["SIGLA-2481", "SIGLA-2484"],
      status: "running",
      model: "opus",
      pane: "w1:p2",
      agent: "a1",
      commit: null,
      note: null,
    });
  });

  it("编排者记 done 但 tracker 未关闭 → 按 tracker 重新分类", () => {
    assert.equal(byId["SIGLA-2490"].status, "pending");
    assert.equal(byId["SIGLA-2490"].model, "flash");
  });

  it("tracker 已关闭 → done 压过编排者状态", () => {
    assert.equal(byId["SIGLA-2488"].status, "done");
  });
});

describe("nextReport：选票", () => {
  const tickets = (overrides) =>
    planTickets(SKILL, null).map((ticket) => ({ ...ticket, ...(overrides[ticket.id] ?? {}) }));
  const never = () => false;

  it("有票 running → 退出 1 并点名", () => {
    assert.deepEqual(
      nextReport(tickets({ "SIGLA-2489": { status: "running", pane: "w1:p2" } }), never),
      {
        text: "SIGLA-2489 仍在 running（pane w1:p2）\n",
        exitCode: 1,
      },
    );
  });

  it("按顺序给出第一张前置都 done 的票", () => {
    assert.deepEqual(nextReport(tickets({ "SIGLA-2489": { model: "opus" } }), never), {
      text: "SIGLA-2489\tpending\topus\tbot 自写 skill：save_skill 自动写路径、回执与撤销、锁定与开关\n",
      exitCode: 0,
    });
  });

  it("前置未 done（含 skip）的票跳过，选下一张就绪的", () => {
    const all = tickets({});
    const blocked = all.map((ticket) =>
      ticket.id === "SIGLA-2489" ? { ...ticket, status: "skip" } : ticket,
    );
    const report = nextReport(blocked, never);
    assert.equal(report.exitCode, 0);
    assert.equal(report.text.split("\t")[0], "SIGLA-2492");
  });

  it("design 票也会被选出（编排者据此停下）", () => {
    const onlyDesign = tickets({}).map((ticket) =>
      ticket.id === "SIGLA-2497" ? ticket : { ...ticket, status: "done" },
    );
    assert.equal(
      nextReport(onlyDesign, never).text,
      "SIGLA-2497\tdesign\t-\t设计稿：Skill 库、详情与编辑器、聊天里的 skill 面、Routine 引用（web + mobile）\n",
    );
  });

  it("外部前置看是否已进当前分支", () => {
    // 只留 SIGLA-2439（外部前置 SIGLA-2420）未开工，其余视为 done
    const webhook = planTickets(WEBHOOK, null).map((ticket) => ({
      ...ticket,
      status: ticket.id === "SIGLA-2439" ? "pending" : "done",
    }));
    assert.deepEqual(nextReport(webhook, never), {
      text: "没有可开工的票，都卡在前置上：\nSIGLA-2439 等 SIGLA-2420\n",
      exitCode: 1,
    });
    assert.equal(
      nextReport(webhook, (id) => id === "SIGLA-2420").text.split("\t")[0],
      "SIGLA-2439",
    );
  });

  it("没有 pending / design → 退出 3", () => {
    const done = tickets({}).map((ticket) => ({
      ...ticket,
      status: ticket.id === "SIGLA-2498" ? "skip" : "done",
    }));
    assert.deepEqual(nextReport(done, never), { text: "全部完成\n", exitCode: 3 });
  });
});

// ---- Multica：依赖由子票 stage 表达（fixture = 真实 `multica issue children SIG-6 --output json`）----
const multica = (name) =>
  JSON.parse(fs.readFileSync(new URL(`./fixtures/multica/${name}`, import.meta.url), "utf8"));
const SPEC = normalizeMulticaParent(multica("SIG-6.get.json"), multica("SIG-6.children.json"));

describe("planTickets：Multica stage", () => {
  const plan = planTickets(SPEC, null);

  it("按 stage 升序、同 stage 按票号升序（SIG-10 排在 SIG-9 之后，不按字符串序）", () => {
    assert.deepEqual(
      plan.map((ticket) => `${ticket.stage}:${ticket.id}`),
      [
        "1:SIG-7",
        "1:SIG-8",
        "1:SIG-9",
        "2:SIG-10",
        "2:SIG-11",
        "2:SIG-12",
        "2:SIG-13",
        "3:SIG-14",
        "4:SIG-15",
      ],
    );
  });

  it("按状态分类与 label 首次分类：done → done，ready-for-human → skip，进行中 / backlog → pending", () => {
    const status = Object.fromEntries(plan.map((ticket) => [ticket.id, ticket.status]));
    assert.equal(status["SIG-7"], "done");
    assert.equal(status["SIG-9"], "skip");
    assert.equal(status["SIG-10"], "pending");
    assert.equal(status["SIG-15"], "pending");
  });

  it("未分 stage 的子票排在最后", () => {
    const raw = multica("SIG-6.children.json");
    raw.unstaged.push({ ...raw.stages[3].issues[0], identifier: "SIG-2", stage: null });
    raw.total += 1;
    const ids = planTickets(normalizeMulticaParent(multica("SIG-6.get.json"), raw), null).map(
      (ticket) => ticket.id,
    );
    assert.equal(ids.at(-1), "SIG-2");
  });
});

describe("nextReport：Multica stage 闸", () => {
  const never = () => false;
  const withStatus = (overrides) =>
    planTickets(SPEC, null).map((ticket) => ({ ...ticket, ...(overrides[ticket.id] ?? {}) }));

  it("前一 stage 有未 done 的票（含 skip）→ 后一 stage 全部等它", () => {
    const report = nextReport(withStatus({}), never);
    assert.equal(report.exitCode, 1);
    assert.match(report.text, /^没有可开工的票，都卡在前置上：\nSIG-10 等 SIG-9\n/);
    // SIG-14 是 ready-for-human（skip），不出现在待开工里，但照样挡住 stage 4
    assert.match(report.text, /\nSIG-15 等 SIG-9, SIG-10, SIG-11, SIG-12, SIG-13, SIG-14\n$/);
  });

  it("前一 stage 全 done → 选本 stage 第一张", () => {
    assert.equal(
      nextReport(withStatus({ "SIG-9": { status: "done" } }), never).text.split("\t")[0],
      "SIG-10",
    );
  });

  it("本 stage 有票未完成 → 下一 stage 不开工", () => {
    const report = nextReport(
      withStatus({
        "SIG-9": { status: "done" },
        "SIG-10": { status: "done" },
        "SIG-11": { status: "done" },
        "SIG-12": { status: "done" },
        "SIG-13": { status: "skip" },
      }),
      never,
    );
    assert.equal(report.exitCode, 1);
    assert.equal(report.text, "没有可开工的票，都卡在前置上：\nSIG-15 等 SIG-13, SIG-14\n");
  });

  it("旧状态文件没有 stage 字段：按无 stage 处理，不挡票", () => {
    const legacy = withStatus({ "SIG-9": { status: "skip" } }).map(
      ({ stage, ...ticket }) => ticket,
    );
    assert.equal(nextReport(legacy, never).text.split("\t")[0], "SIG-10");
  });
});

// fixture = SIG-35 流水线合进 develop 后的真实 `git log --no-merges --format=%h%x09%H%x09%s` 行（新的在前）
describe("refreshCommits：rebase 后按票号标题重查提交号", () => {
  const LOG = fs.readFileSync(
    new URL("./fixtures/git/SIG-35.develop.log", import.meta.url),
    "utf8",
  );
  const ticket = (id, status, commit) => ({ id, status, commit, title: id, blockers: [] });
  // rebase 前的旧 sha（develop 上不存在）
  const STALE_36 = "1111111111111111111111111111111111111111";
  const STALE_39 = "2222222222";

  it("旧 sha 换成目标分支上该票最新一条提交，非 done 票不动", () => {
    const { tickets, missing } = refreshCommits(
      [
        ticket("SIG-39", "done", STALE_39),
        ticket("SIG-41", "pending", null),
        ticket("SIG-43", "skip", null),
      ],
      LOG,
    );
    assert.equal(tickets[0].commit, "3e7909cfa50cc472c737ffe05bbe425f36be9195");
    assert.deepEqual(tickets.slice(1), [
      ticket("SIG-41", "pending", null),
      ticket("SIG-43", "skip", null),
    ]);
    assert.deepEqual(missing, []);
  });

  it("票有多条提交时，按旧 sha 的标题认回原先记的那一条", () => {
    const subjects = new Map([
      [
        STALE_36,
        "feat(bot): 免费档托管首选 OpenCode Go 经平台中转，按 DeepSeek flash 影子价扣额度 (SIG-36)",
      ],
    ]);
    const { tickets } = refreshCommits([ticket("SIG-36", "done", STALE_36)], LOG, subjects);
    assert.equal(tickets[0].commit, "52fcf966eeb395af77ac9b48b54dda7e954a5114");
  });

  it("旧标题解析不到时取该票最新一条", () => {
    const { tickets } = refreshCommits([ticket("SIG-36", "done", STALE_36)], LOG);
    assert.equal(tickets[0].commit, "8ce37493399065ac5ad34cc9ba37b7dd8d9c6e15");
  });

  it("已是目标分支上的提交（短 sha 也算）→ 不改、标 =", () => {
    const { tickets, lines } = refreshCommits([ticket("SIG-40", "done", "6080334628")], LOG);
    assert.equal(tickets[0].commit, "6080334628");
    assert.match(lines[0], /^SIG-40 {2}= 6080334628$/);
  });

  it("没记过 commit 的 done 票补上提交号（父票 SIG-35 的提交不算给子票）", () => {
    const { tickets } = refreshCommits([ticket("SIG-38", "done", null)], LOG);
    assert.equal(tickets[0].commit, "fd0bfa6070693de6d0ddf61fc4e87294ec0f2009");
  });

  it("目标分支上找不到该票提交 → 保留旧值、记进 missing；本来没记 commit 的纯 tracker 票不算缺", () => {
    const { tickets, missing, lines } = refreshCommits(
      [ticket("SIG-37", "done", STALE_39), ticket("SIG-44", "done", null)],
      LOG,
    );
    assert.equal(tickets[0].commit, STALE_39);
    assert.equal(tickets[1].commit, null);
    assert.deepEqual(missing, ["SIG-37"]);
    assert.equal(lines.length, 1);
  });
});

describe("gateTargets：合入闸只勾随本分支合入的票", () => {
  const issues = [
    { id: "SIG-53", status: "in_progress" },
    { id: "SIG-160", status: "done" },
    { id: "SIG-161", status: "blocked" },
    { id: "SIG-162", status: "blocked" },
  ];
  const state = {
    tickets: [
      { id: "SIG-160", status: "done" },
      { id: "SIG-161", status: "skip" },
      { id: "SIG-162", status: "skip" },
    ],
  };

  it("状态文件 skip 的子票跳过，父票恒勾（SIG-53 复盘）", () => {
    const { targets, skipped } = gateTargets({ parent: "SIG-53", issues, state });
    assert.deepEqual(targets, ["SIG-53", "SIG-160"]);
    assert.deepEqual(
      skipped.map((s) => s.id),
      ["SIG-161", "SIG-162"],
    );
  });

  it("没有状态文件时按 tracker 状态跳过 blocked / backlog / cancelled", () => {
    const { targets } = gateTargets({
      parent: "SIG-53",
      issues: [
        ...issues,
        { id: "SIG-163", status: "backlog" },
        { id: "SIG-164", status: "cancelled" },
      ],
      state: null,
    });
    assert.deepEqual(targets, ["SIG-53", "SIG-160"]);
  });

  it("状态文件写 done 但 tracker 被改回 blocked，仍跳过", () => {
    const { targets } = gateTargets({
      parent: "SIG-53",
      issues: [issues[0], { id: "SIG-160", status: "blocked" }],
      state,
    });
    assert.deepEqual(targets, ["SIG-53"]);
  });
});
