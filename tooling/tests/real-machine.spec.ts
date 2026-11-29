// 真实 `hc machine` 目标上的 Space 经 Sigo 工作台接续（SIGO-200）。
// 只在显式设置 SIGO_TEST_MACHINE_SOCKET（已配置机器目标的隔离 core socket）和 SIGO_TEST_MACHINE（hc machine 名）
// 时运行；缺任一个变量就显式 skip 并写明原因。用隔离 core，不碰日常 core。
// 远端目录默认是 /home/ubuntu（目标机是 Linux），需要别的落点时改这两个用例里的路径。
import { mkdtempSync, rmSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

import { cleanUp, coreRpc, evidenceDir, layoutRpc } from "./core-fixture.ts";
import { startLocalEnvironment, type LocalEnvironment } from "./local-environment.ts";

const socket = process.env.SIGO_TEST_MACHINE_SOCKET;
const machineName = process.env.SIGO_TEST_MACHINE;

let root: string | undefined;
let local: LocalEnvironment | undefined;

test.afterEach(async () => {
  await cleanUp(
    () => local?.dispose(),
    () => root && rmSync(root, { recursive: true, force: true }),
  );
  local = undefined;
  root = undefined;
});

/** 两个变量都缺失时跳过；测试体里拿到收窄后的值。 */
function requireEnvironment(): { socketPath: string; machine: string } {
  test.skip(
    !socket || !machineName,
    "需要 SIGO_TEST_MACHINE_SOCKET（带机器目标的隔离 core socket）和 SIGO_TEST_MACHINE（hc machine 名）。",
  );
  return { socketPath: socket!, machine: machineName! };
}

type Loose = Record<string, any>;

const rowNamed = (page: Page, name: string) =>
  page
    .locator('[data-slot="sidebar-spaces"]')
    .locator('[data-slot="space-row"]')
    .filter({ hasText: name });

async function machineDoc(socketPath: string, machine: string) {
  return (await layoutRpc(socketPath, "doc.get", { on: machine })).result as {
    version: number;
    value: Loose | null;
  };
}

/** 在目标机上直接跑一个程序（`machine.exec`），返回退出码和输出。 */
async function remoteExec(socketPath: string, machine: string, argv: string[], cwd?: string) {
  const reply = await coreRpc(socketPath, "machine.exec", {
    on: machine,
    argv,
    ...(cwd && { cwd }),
  });
  const result = reply.result as {
    code: number;
    stdout: string;
    stderr: string;
  };
  return {
    code: result.code,
    stdout: Buffer.from(result.stdout, "base64").toString("utf8"),
    stderr: Buffer.from(result.stderr, "base64").toString("utf8"),
  };
}

test("真实 hc machine：显示目标机布局、打开终端，并在目标机新建 Space", async ({ page }) => {
  const { socketPath, machine } = requireEnvironment();
  test.setTimeout(180_000);
  // 目标机上建一个可识别的 shell；记录地址，最后清掉。
  const opened = await coreRpc(socketPath, "terminal.run", {
    argv: ["/bin/sh", "-l"],
    on: machine,
    cwd: "/home/ubuntu",
    no_parent: true,
    no_notify: true,
    labels: { "sigo.accept": "200" },
  });
  const remoteAddress = (opened.result as { address: string }).address;
  const localAddress = remoteAddress.slice(remoteAddress.indexOf("/") + 1);
  const before = await machineDoc(socketPath, machine);
  const seedVersion = before.value ? before.version : 0;
  const seedValue = {
    spaces: [
      {
        id: "sp-sigo-200",
        name: "真机远端",
        folder: "/home/ubuntu",
        tabs: [
          {
            id: "tb-sigo-200",
            name: "真机标签",
            root: {
              id: "g-sigo-200",
              type: "row",
              children: [
                {
                  id: "p-sigo-200",
                  type: "block",
                  content: { terminal: localAddress },
                },
              ],
            },
          },
        ],
      },
    ],
  };
  expect(
    (
      await layoutRpc(socketPath, "doc.set", {
        on: machine,
        version: seedVersion,
        value: seedValue,
      })
    ).result,
  ).toBeTruthy();
  // 隔离 core 可能被上一轮验收用过：把本机共享布局也清空，才能断言这次只写目标机。
  const localBefore = (await layoutRpc(socketPath, "doc.get")).result as {
    version: number;
    value: Loose | null;
  };
  if (localBefore.value) {
    await layoutRpc(socketPath, "doc.set", {
      version: localBefore.version,
      value: { spaces: [] },
    });
  }

  root = mkdtempSync("/tmp/hbds-real-machine-");
  local = await startLocalEnvironment({ root, coreSocket: socketPath });
  await local.signIn(page);
  await page.goto(local.href);

  await expect(rowNamed(page, "真机远端")).toHaveCount(1);
  await expect(rowNamed(page, "真机远端").locator('[data-slot="space-machine"]')).toHaveText(
    machine,
  );
  const evidence = evidenceDir("SIGO-200");
  await page.screenshot({ path: `${evidence}/real-machine-space.png`, fullPage: true });

  // 打开 Space：标签和终端来自目标机布局；终端经本机 core 的 machine/ 前缀接上。
  await rowNamed(page, "真机远端").click();
  await expect(
    page.getByRole("region", { name: "标签栏" }).getByRole("tab", { name: "真机标签" }),
  ).toBeVisible();
  await expect(page.locator('[data-slot="pane-card"]')).toContainText(/\d+×\d+/);
  await expect(page.locator('[data-slot="pane-card"]')).not.toContainText("打不开这个终端");
  await page.screenshot({ path: `${evidence}/real-machine-terminal.png`, fullPage: true });

  // 外部（目标机一侧）改名：Sigo 轮询目标机的共享文档后跟着变。
  const changedVersion = (await machineDoc(socketPath, machine)).version;
  await layoutRpc(socketPath, "doc.set", {
    on: machine,
    version: changedVersion,
    value: {
      spaces: [{ ...seedValue.spaces[0], name: "真机改名" }],
    },
  });
  await expect(rowNamed(page, "真机改名")).toBeVisible({ timeout: 15_000 });

  // 在目标机新建 Space：目标机文档多一个 Space，本机 core 的共享布局仍为空。
  await rowNamed(page, "真机改名").click();
  await page.getByRole("button", { name: "在这台机器新建 Space" }).click();
  await expect
    .poll(async () => (await machineDoc(socketPath, machine)).value?.spaces.length, {
      timeout: 15_000,
    })
    .toBe(2);
  const created = (await machineDoc(socketPath, machine)).value!.spaces.find(
    ({ id }: { id: string }) => id !== "sp-sigo-200",
  );
  expect(created.folder).toBe("/home/ubuntu");
  expect(created.tabs[0].root.children[0].content.terminal).toMatch(/^t[0-9a-z]+$/);
  const localDoc = (await layoutRpc(socketPath, "doc.get")).result as { value: Loose | null };
  expect(localDoc.value?.spaces ?? []).toEqual([]);
  await page.screenshot({ path: `${evidence}/real-machine-create.png`, fullPage: true });

  // 清掉本次在目标机建的终端和布局，避免留下验收垃圾；要留给 rodeo/Herdr 核对时跳过。
  if (process.env.SIGO_KEEP_MACHINE) return;
  const createdAddress = created.tabs[0].root.children[0].content.terminal as string;
  await coreRpc(socketPath, "terminal.kill", { terminal: `${machine}/${createdAddress}` });
  await coreRpc(socketPath, "terminal.rm", { terminal: `${machine}/${createdAddress}` });
  await coreRpc(socketPath, "terminal.kill", { terminal: remoteAddress });
  await coreRpc(socketPath, "terminal.rm", { terminal: remoteAddress });
  const current = await machineDoc(socketPath, machine);
  if (current.value) {
    await layoutRpc(socketPath, "doc.set", {
      on: machine,
      version: current.version,
      value: { spaces: [] },
    });
  }
  const localAfter = (await layoutRpc(socketPath, "doc.get")).result as {
    version: number;
    value: Loose | null;
  };
  if (localAfter.value) {
    await layoutRpc(socketPath, "doc.set", {
      version: localAfter.version,
      value: { spaces: [] },
    });
  }
});

test("真实 hc machine：远端仓库的检出查询和新建工作树都落在目标机", async ({ page }) => {
  const { socketPath, machine } = requireEnvironment();
  test.setTimeout(180_000);
  const stamp = `${Date.now()}`;
  const repo = `/home/ubuntu/sigo-200-${stamp}`;
  const worktrees = `${repo}.worktrees`;
  const terminalAddresses: string[] = [];
  try {
    expect(
      (await remoteExec(socketPath, machine, ["git", "init", "-q", "-b", "main", repo])).code,
    ).toBe(0);
    const opened = await coreRpc(socketPath, "terminal.run", {
      argv: ["/bin/sh", "-l"],
      on: machine,
      cwd: repo,
      no_parent: true,
      no_notify: true,
      labels: { "sigo.accept": "200" },
    });
    const remoteAddress = (opened.result as { address: string }).address;
    const localAddress = remoteAddress.slice(remoteAddress.indexOf("/") + 1);
    terminalAddresses.push(remoteAddress);
    expect(
      (
        await remoteExec(
          socketPath,
          machine,
          [
            "git",
            "-c",
            "user.name=Sigo",
            "-c",
            "user.email=sigo@example.com",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            "first",
          ],
          repo,
        )
      ).code,
    ).toBe(0);

    const before = await machineDoc(socketPath, machine);
    expect(
      (
        await layoutRpc(socketPath, "doc.set", {
          on: machine,
          version: before.value ? before.version : 0,
          value: {
            spaces: [
              {
                id: "sp-repo",
                name: "仓库测试",
                folder: repo,
                tabs: [
                  {
                    id: "tb-repo",
                    name: "仓库标签",
                    root: {
                      id: "g-repo",
                      type: "row",
                      children: [
                        { id: "p-repo", type: "block", content: { terminal: localAddress } },
                      ],
                    },
                  },
                ],
              },
            ],
          },
        })
      ).result,
    ).toBeTruthy();
    const localBefore = (await layoutRpc(socketPath, "doc.get")).result as {
      version: number;
      value: Loose | null;
    };
    if (localBefore.value) {
      await layoutRpc(socketPath, "doc.set", {
        version: localBefore.version,
        value: { spaces: [] },
      });
    }

    root = mkdtempSync("/tmp/hbds-real-worktree-");
    local = await startLocalEnvironment({ root, coreSocket: socketPath });
    await local.signIn(page);
    await page.goto(local.href);

    // 侧栏分支来自目标机的只读 git，而不是本机同名目录。
    await expect(rowNamed(page, "仓库测试").locator('[data-slot="space-branch"]')).toHaveText(
      "main",
      { timeout: 15_000 },
    );
    await rowNamed(page, "仓库测试").click();
    await page.getByRole("button", { name: "打开或新建工作树" }).click();
    await expect(
      page.locator(`[data-slot="worktree-choice"][data-worktree-path="${repo}"]`),
    ).toBeVisible();
    await page.getByRole("button", { name: "新建工作树" }).click();
    await page.getByLabel("worktree 名字").fill("sigo-200");
    await page.getByLabel("分支").fill("sigo-200");
    await page.getByRole("button", { name: "新建并打开" }).click();

    const target = `${worktrees}/sigo-200`;
    await expect
      .poll(
        async () =>
          (await machineDoc(socketPath, machine)).value?.spaces.some(
            ({ folder }: { folder?: string }) => folder === target,
          ) ?? false,
        { timeout: 20_000 },
      )
      .toBe(true);
    const created = (await machineDoc(socketPath, machine)).value!.spaces.find(
      ({ folder }: { folder?: string }) => folder === target,
    );
    const createdAddress = created.tabs[0].root.children[0].content.terminal as string;
    terminalAddresses.push(`${machine}/${createdAddress}`);
    const listing = await remoteExec(
      socketPath,
      machine,
      ["git", "worktree", "list", "--porcelain"],
      repo,
    );
    expect(listing.stdout).toContain(target);
    const localAfter = (await layoutRpc(socketPath, "doc.get")).result as { value: Loose | null };
    expect(localAfter.value?.spaces ?? []).toEqual([]);
    await page.screenshot({
      path: `${evidenceDir("SIGO-200")}/real-machine-worktree.png`,
      fullPage: true,
    });
  } finally {
    for (const address of terminalAddresses) {
      await coreRpc(socketPath, "terminal.kill", { terminal: address });
      await coreRpc(socketPath, "terminal.rm", { terminal: address });
    }
    const current = await machineDoc(socketPath, machine);
    if (current.value) {
      await layoutRpc(socketPath, "doc.set", {
        on: machine,
        version: current.version,
        value: { spaces: [] },
      });
    }
    const localAfter = (await layoutRpc(socketPath, "doc.get")).result as {
      version: number;
      value: Loose | null;
    };
    if (localAfter.value) {
      await layoutRpc(socketPath, "doc.set", {
        version: localAfter.version,
        value: { spaces: [] },
      });
    }
    await remoteExec(socketPath, machine, ["rm", "-rf", worktrees]);
    await remoteExec(socketPath, machine, ["rm", "-rf", repo]);
  }
});
