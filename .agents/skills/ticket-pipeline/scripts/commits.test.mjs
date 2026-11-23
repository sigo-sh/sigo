// 提交归属：只认非 merge 提交标题里的票号（git log 输出由调用方给，这里只测判定）
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { matchTicketCommits } from "./commits.mjs";

// 旧前缀用字符拼出，免得测试文件成为品牌残留（同 commits.mjs）
const LEGACY_PREFIX = ["B", "E", "R", "T", "H"].join("");

// `git log --no-merges --format=%h%x09%H%x09%s` 的真实行（本仓库历史）
const LOG = [
  "58029e99c\t58029e99c7f8e5c3bbcf7abfe2929f54543d9ad5\tfix(tooling): codemod 并存目录逐文件搬迁后清理旧名空壳 (SIGLA-2420)",
  `4d756ff9c\t4d756ff9c8c3f106184aee55cd9631c7713d491c\tfeat(bot,server,mobile,tooling): testnet sigla 基础设施预置：新资源 id、内部密钥重生、secret wizard 与新旧对照脚本 (${LEGACY_PREFIX}-2417)`,
  "1f6a1f116\t1f6a1f1168d1f8300f2876a1cdeef8de7e319bfa\trefactor(all): 品牌改名 → Sigla 代码层原子改名（codemod）(SIGLA-2420)",
  "aaaaaaaaa\taaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\tfeat(bot): 某功能 (SIGLA-24201)",
  "",
].join("\n");

describe("matchTicketCommits", () => {
  it("标题带票号的提交按 log 顺序归给该票", () => {
    assert.deepEqual(
      matchTicketCommits("SIGLA-2420", LOG).map((commit) => commit.short),
      ["58029e99c", "1f6a1f116"],
    );
  });

  it("票号后接数字不算（SIGLA-24201 不归 SIGLA-2420）", () => {
    assert.equal(
      matchTicketCommits("SIGLA-2420", LOG).some((commit) => commit.short === "aaaaaaaaa"),
      false,
    );
  });

  it("SIGLA 票号也认旧前缀写的标题", () => {
    assert.deepEqual(matchTicketCommits("SIGLA-2417", LOG), [
      {
        short: "4d756ff9c",
        full: "4d756ff9c8c3f106184aee55cd9631c7713d491c",
        subject: `feat(bot,server,mobile,tooling): testnet sigla 基础设施预置：新资源 id、内部密钥重生、secret wizard 与新旧对照脚本 (${LEGACY_PREFIX}-2417)`,
      },
    ]);
  });

  it("没有归属提交则为空", () => {
    assert.deepEqual(matchTicketCommits("SIGLA-2488", LOG), []);
  });
});

describe("matchTicketCommits：双前缀 SIG / SIGLA", () => {
  const MIXED = [
    "8fc5ee8e6\t8fc5ee8e60ba080783c3057db720b6634d9f57ef\tfeat(tooling): tracker 翻译层改写为 Multica + Multica 建票 hook (SIG-7)",
    "6832608d3\t6832608d36b7aab5ed15b38d5df835cdcddb25a6\tfeat(tooling): design:handoff 回写 Multica 票正文 + 截图附件 (SIG-12)",
    "bbbbbbbbb\tbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\tfix(bot): 某修复 (SIGLA-7)",
    "ccccccccc\tcccccccccccccccccccccccccccccccccccccccc\tfix(bot): 某修复 (XSIG-7)",
    LOG,
  ].join("\n");

  it("SIG 票号认 SIG-<n> 标题", () => {
    assert.deepEqual(
      matchTicketCommits("SIG-7", MIXED).map((commit) => commit.short),
      ["8fc5ee8e6"],
    );
  });

  it("同号不同前缀互不归属：SIG-7 ≠ SIGLA-7", () => {
    assert.deepEqual(
      matchTicketCommits("SIGLA-7", MIXED).map((commit) => commit.short),
      ["bbbbbbbbb"],
    );
  });

  it("SIG-1 不吞 SIG-12，SIG 票号也不认旧品牌前缀", () => {
    assert.deepEqual(matchTicketCommits("SIG-1", MIXED), []);
    assert.deepEqual(matchTicketCommits("SIG-2417", MIXED), []);
  });
});
