import assert from "node:assert/strict";

import { test } from "vitest";

import { workspaceEnv } from "./tracker.mjs";

const WORKSPACES = [
  { id: "ws-sigla", slug: "sigla" },
  { id: "ws-sigo", slug: "sigo" },
];

test("工作区：没设 MULTICA_WORKSPACE_ID 时按 slug sigo 解析，不用本机默认工作区", () => {
  assert.equal(workspaceEnv({ PATH: "/bin" }, () => WORKSPACES).MULTICA_WORKSPACE_ID, "ws-sigo");
});

test("工作区：调用方已设 MULTICA_WORKSPACE_ID 就原样使用，不去列工作区", () => {
  const env = { MULTICA_WORKSPACE_ID: "ws-other" };
  assert.equal(
    workspaceEnv(env, () => assert.fail("不应列工作区")),
    env,
  );
});

test("工作区：账号下没有 sigo 时报清楚的错", () => {
  assert.throws(() => workspaceEnv({}, () => [WORKSPACES[0]]), /没有 slug 为 sigo/);
});
