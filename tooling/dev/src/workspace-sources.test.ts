import { join } from "node:path";

import { expect, test } from "vitest";

import { readWorkspacePackages, repositoryRoot, workspaceSource } from "./workspace-sources.ts";

const packages = readWorkspacePackages();

test("@sigo/* 的 dist 入口映射回本 worktree 的源码", () => {
  expect(workspaceSource(packages, "@sigo/access/server")).toBe(
    join(repositoryRoot, "contexts/access/src/server.ts"),
  );
  expect(workspaceSource(packages, "@sigo/companion/daemon")).toBe(
    join(repositoryRoot, "apps/companion/src/daemon.ts"),
  );
  expect(workspaceSource(packages, "@sigo/design-tokens")).toBe(
    join(repositoryRoot, "packages/design-tokens/src/index.ts"),
  );
});

test("不是 dist 下 .js 的入口、未声明的入口和外部包都交回常规解析", () => {
  expect(workspaceSource(packages, "@sigo/web/assets")).toBeUndefined();
  expect(workspaceSource(packages, "@sigo/design-tokens/theme.css")).toBeUndefined();
  expect(workspaceSource(packages, "@sigo/access/src/server.ts")).toBeUndefined();
  expect(workspaceSource(packages, "zod")).toBeUndefined();
});
