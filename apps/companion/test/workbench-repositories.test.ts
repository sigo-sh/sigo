import type { RepositoryProjection } from "@sigo/environment/contract";
import type { LayoutDocument } from "@sigo/layout/contract";
import { expect, test } from "vitest";

import { projectSpaceRepositories } from "../src/workbench.ts";

// SIGO-198 review J4：落点不可用的 Space 记进 pending，客户端据此暂不写回顺序；
// 落点已知但不在 Git 仓库里的 Space 不属于 pending，仍按顶层归组。

const projection = (path: string): RepositoryProjection => ({
  commonDir: "/repo/.git",
  branch: "main",
  head: null,
  behind: 0,
  worktrees: [{ path, branch: "main", head: "1111111" }],
  checkout: { path, branch: "main", head: null, behind: 0, linked: false },
});

function document(terminals: (string | undefined)[]): LayoutDocument {
  return {
    spaces: terminals.map((terminal, index) => ({
      id: `sp-${index}`,
      name: `space-${index}`,
      folder: "",
      tabs: [
        {
          id: `tb-${index}`,
          root: {
            id: `tb-${index}`,
            type: "row",
            children: [
              { id: `p-${index}`, type: "block", content: { terminal: terminal ?? "gone" } },
            ],
          },
        },
      ],
    })),
  };
}

test("落点未知记 pending；已知不在 Git 的 Space 不算 pending", async () => {
  const repo = projection("/repo/main");
  const repositories = {
    projector: {
      project: async (places: readonly string[]) => {
        if (places[0] === "/repo/main") return repo;
        if (places[0] === "/repo/feature") return projection("/repo/feature");
        return undefined;
      },
      addWorktree: async () => ({ kind: "rejected", reason: "failed" }) as const,
    },
    cwds: () =>
      new Map([
        ["t-main", "/repo/main"],
        ["t-plain", "/plain"],
      ]),
  };
  // sp-0：终端有 cwd，在仓库里；sp-1：终端已退出、folder 为空 → pending；
  // sp-2：终端在非 Git 目录 → 已知不在仓库；sp-3：终端不在目录里但 folder 是工作树 → 用 folder。
  const layout = document(["t-main", "t-gone", "t-plain", "t-gone"]);
  layout.spaces[3]!.folder = "/repo/feature";
  const result = await projectSpaceRepositories(repositories, "core-1", layout);
  expect(Object.keys(result.repositories).sort()).toEqual(["sp-0", "sp-3"]);
  expect(result.pending).toEqual(["sp-1"]);
});
