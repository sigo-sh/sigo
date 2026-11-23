// tracker 适配层：真实 Linear / Multica 输出（fixtures/，2026-11-16 抓取）→ 规整形状
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import { SIGLA_PROJECT_ID } from "../../../../scripts/multica-cli.mjs";
import {
  collectPages,
  createMulticaTracker,
  normalizeLinearIssue,
  normalizeLinearParent,
  normalizeMulticaIssue,
  normalizeMulticaParent,
  trackerFor,
} from "./tracker.mjs";

const fixture = (name) =>
  JSON.parse(fs.readFileSync(new URL(`./fixtures/linear/${name}`, import.meta.url), "utf8"));

describe("normalizeLinearParent", () => {
  const parent = normalizeLinearParent(fixture("SIGLA-2479.children.json"));

  it("父票标题 + 全部子票", () => {
    assert.equal(parent.title, "Skill（技能）：所有者库、按需加载、bot 自写与 Routine 引用（PRD）");
    assert.equal(parent.children.length, 19);
  });

  it("子票规整为标识、标题、stage、状态分类、状态名、label、阻塞方", () => {
    const child = parent.children.find((entry) => entry.id === "SIGLA-2490");
    assert.deepEqual(child, {
      id: "SIGLA-2490",
      title: "bot 自写 skill 确认卡：bot 提议与污染 Run、写出后信任、卡上补目录描述",
      stage: null,
      statusCategory: "backlog",
      stateName: "Backlog",
      labels: ["ready-for-agent"],
      blockers: ["SIGLA-2486", "SIGLA-2489"],
    });
  });

  it("只有 blocks 关系算阻塞方", () => {
    const raw = fixture("SIGLA-2479.children.json");
    const node = raw.data.issue.children.nodes.find((entry) => entry.identifier === "SIGLA-2490");
    node.inverseRelations.nodes.push({
      type: "related",
      issue: { identifier: "SIGLA-9999", state: { type: "backlog" } },
    });
    const child = normalizeLinearParent(raw).children.find((entry) => entry.id === "SIGLA-2490");
    assert.deepEqual(child.blockers, ["SIGLA-2486", "SIGLA-2489"]);
  });

  it("Linear completed 归为 done 分类", () => {
    const child = parent.children.find((entry) => entry.id === "SIGLA-2488");
    assert.equal(child.statusCategory, "done");
    assert.equal(child.stateName, "Done");
  });
});

describe("normalizeLinearIssue", () => {
  it("单票规整为正文、评论、状态分类", () => {
    const issue = normalizeLinearIssue(fixture("SIGLA-2489.view.json"));
    assert.equal(issue.id, "SIGLA-2489");
    assert.equal(issue.stateName, "Backlog");
    assert.equal(issue.statusCategory, "unknown");
    assert.match(issue.description, /## Acceptance criteria/);
    assert.equal(issue.comments.length, 1);
    assert.deepEqual(Object.keys(issue.comments[0]).sort(), ["body", "createdAt"]);
  });

  it("issue view 不带 state.type：状态名 Done 归为 done 分类", () => {
    assert.equal(normalizeLinearIssue(fixture("SIGLA-2488.view.json")).statusCategory, "done");
  });
});

// ---- Multica：真实 `--output json` 输出（fixtures/multica/，2026-11-16 抓取 SIG-6 及其子票，裁剪无关字段）----
const multica = (name) =>
  JSON.parse(fs.readFileSync(new URL(`./fixtures/multica/${name}`, import.meta.url), "utf8"));

describe("normalizeMulticaParent", () => {
  const parent = normalizeMulticaParent(multica("SIG-6.get.json"), multica("SIG-6.children.json"));

  it("父票标题来自 issue get，子票来自 issue children 的全部 stage", () => {
    assert.equal(parent.title, "Tracker 切换到 Multica：P0 准备 + P1 切换日");
    assert.deepEqual(
      parent.children.map((child) => [child.id, child.stage]),
      [
        ["SIG-7", 1],
        ["SIG-8", 1],
        ["SIG-9", 1],
        ["SIG-10", 2],
        ["SIG-11", 2],
        ["SIG-12", 2],
        ["SIG-13", 2],
        ["SIG-14", 3],
        ["SIG-15", 4],
      ],
    );
  });

  it("子票规整为标识、标题、stage、状态分类、状态名、label；Multica 没有阻塞边", () => {
    assert.deepEqual(
      parent.children.find((child) => child.id === "SIG-9"),
      {
        id: "SIG-9",
        title: "GitHub App 接入 Multica + PR 合并进验证中",
        stage: 1,
        statusCategory: "backlog",
        stateName: "backlog",
        labels: ["enhancement", "ready-for-human"],
        blockers: [],
      },
    );
  });

  it("状态分类直接取 status_category：done / backlog / in_progress", () => {
    const category = Object.fromEntries(
      parent.children.map((child) => [child.id, child.statusCategory]),
    );
    assert.equal(category["SIG-7"], "done");
    assert.equal(category["SIG-14"], "backlog");
    assert.equal(category["SIG-10"], "in_progress");
  });

  it("自定义状态按分类认（假想 custom_1 → in_progress），状态名优先 status_name；未知分类记 unknown", () => {
    const raw = multica("SIG-6.children.json");
    Object.assign(raw.stages[2].issues[0], {
      status: "custom_1",
      status_category: "in_progress",
      status_name: "自定义列",
    });
    Object.assign(raw.stages[3].issues[0], { status_category: "weird" });
    const children = normalizeMulticaParent(multica("SIG-6.get.json"), raw).children;
    const sig14 = children.find((child) => child.id === "SIG-14");
    assert.equal(sig14.statusCategory, "in_progress");
    assert.equal(sig14.stateName, "自定义列");
    assert.equal(children.find((child) => child.id === "SIG-15").statusCategory, "unknown");
  });

  it("unstaged 子票 stage 记 null", () => {
    const raw = multica("SIG-6.children.json");
    raw.unstaged.push({ ...raw.stages[0].issues[0], identifier: "SIG-99", stage: null });
    raw.total += 1;
    const child = normalizeMulticaParent(multica("SIG-6.get.json"), raw).children.at(-1);
    assert.equal(child.id, "SIG-99");
    assert.equal(child.stage, null);
  });

  it("children 条数对不上 total（被截断）→ 报错，不静默少票", () => {
    const raw = multica("SIG-6.children.json");
    raw.total = 120;
    assert.throws(() => normalizeMulticaParent(multica("SIG-6.get.json"), raw), /120.*9|9.*120/);
  });
});

describe("normalizeMulticaIssue", () => {
  it("单票：issue get 的正文 / 状态 + comment list 的评论", () => {
    const issue = normalizeMulticaIssue(multica("SIG-7.get.json"), multica("SIG-7.comments.json"));
    assert.equal(issue.id, "SIG-7");
    assert.equal(issue.statusCategory, "done");
    assert.equal(issue.stateName, "done");
    assert.match(issue.description, /## Acceptance criteria/);
    assert.equal(issue.comments.length, 1);
    assert.match(issue.comments[0].body, /8fc5ee8e6/);
    assert.equal(issue.comments[0].createdAt, "2026-11-16T13:56:28Z");
  });

  it("没有评论时 comments 为空", () => {
    const issue = normalizeMulticaIssue(
      multica("SIG-10.get.json"),
      multica("SIG-10.comments.json"),
    );
    assert.deepEqual(issue.comments, []);
    assert.equal(issue.statusCategory, "in_progress");
  });
});

describe("collectPages：列表翻页（单页上限 100）", () => {
  it("按 has_more 翻页，offset 每次加本页条数", () => {
    const calls = [];
    const pages = [
      { issues: [{ n: 1 }, { n: 2 }], has_more: true },
      { issues: [{ n: 3 }], has_more: false },
    ];
    const all = collectPages((offset) => {
      calls.push(offset);
      return pages[calls.length - 1];
    });
    assert.deepEqual(calls, [0, 2]);
    assert.deepEqual(
      all.map((issue) => issue.n),
      [1, 2, 3],
    );
  });

  it("has_more 却给空页 → 报错而不是死循环", () => {
    assert.throws(() => collectPages(() => ({ issues: [], has_more: true })), /空页/);
  });
});

describe("trackerFor：按票号前缀选实现", () => {
  it("SIG- → Multica，SIGLA- → Linear", () => {
    assert.equal(trackerFor("SIG-6").name, "Multica");
    assert.equal(trackerFor("SIGLA-2479").name, "Linear");
  });

  it("不认识的前缀报错", () => {
    assert.throws(() => trackerFor("ABC-1"), /ABC-1/);
  });
});

describe("Multica fetchParent：children 截断时退回全量翻页", () => {
  const PARENT = { id: "p-uuid", identifier: "SIG-60", title: "父票" };
  const child = (n, extra = {}) => ({
    identifier: `SIG-${n}`,
    title: `子票 ${n}`,
    stage: 1,
    status: "backlog",
    status_category: "backlog",
    parent_issue_id: "p-uuid",
    labels: [],
    ...extra,
  });
  // children 声称 total=3 却只回 2 张（截断）
  const truncated = {
    stages: [{ stage: 1, issues: [child(61), child(62)] }],
    unstaged: [],
    total: 3,
  };
  const fakeCli = (listPages) => {
    const calls = [];
    const cli = (args) => {
      calls.push(args);
      if (args[1] === "get") return PARENT;
      if (args[1] === "children") return truncated;
      if (args[1] === "list") return listPages[args[args.indexOf("--offset") + 1] === "0" ? 0 : 1];
      throw new Error(`意外调用 ${args.join(" ")}`);
    };
    return { cli, calls };
  };

  it("按项目翻页、含已关闭子票，补齐 total 张", () => {
    const { cli, calls } = fakeCli([
      { issues: [child(61), { ...child(99), parent_issue_id: "other" }], has_more: true },
      {
        issues: [child(62), child(63, { status: "cancelled", status_category: "cancelled" })],
        has_more: false,
      },
    ]);
    const parent = createMulticaTracker(cli).fetchParent("SIG-60");
    assert.deepEqual(
      parent.children.map((c) => c.id),
      ["SIG-61", "SIG-62", "SIG-63"],
    );
    const list = calls.find((args) => args[1] === "list");
    assert.equal(list[list.indexOf("--project") + 1], SIGLA_PROJECT_ID);
  });

  it("翻页后仍不足 children 声称的 total → 报错，不静默少排", () => {
    const { cli } = fakeCli([{ issues: [child(61), child(62)], has_more: false }]);
    assert.throws(() => createMulticaTracker(cli).fetchParent("SIG-60"), /total 是 3/);
  });
});
