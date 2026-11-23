// 静默同步协调件（SIGLA-1551）：真 wallet 命令 + `/testing` 门的 fake 金库 / 云端 / 内存仓储，壳只替换已保存账户列表与提示。
// 断言：秘密传上去出「Added to iCloud backup」（一次，不重复）；持续失败报 stalled、恢复后清掉；开关关着什么都不做。
import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SavedAccount } from "@sigla/account";

import type { CloudBackupSyncStatus } from "./cloudBackupSyncRunner";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const env = vi.hoisted(() => ({
  accounts: [] as SavedAccount[],
  notify: vi.fn(),
}));

vi.mock("./keyVault", async () => {
  const { createFakeKeyVault } = await import("@sigla/wallet/testing");
  const keyVault = createFakeKeyVault({
    mnemonics: ["test test test test test test test test test test test junk"],
  });
  return { keyVault, deviceSecurity: keyVault.deviceSecurity };
});
vi.mock("./localWalletStorage", async () => {
  const { createMemoryLocalWalletRepository } = await import("@sigla/wallet/testing");
  return { createLocalWalletStorage: () => createMemoryLocalWalletRepository() };
});
vi.mock("../../../modules/sigla-key-vault/src", () => ({ SiglaKeyVault: {} }));
vi.mock("../auth/activeAccountStore", () => ({
  savedAccountRegistry: { snapshot: () => ({ accounts: env.accounts, activeAddress: undefined }) },
}));
// 账户切换命令的编排时机由 account 的 accountSwitcher 测试钉；这里没有在途的本地钱包命令，即刻取快照
vi.mock("../auth/accountSwitch", () => ({
  accountSwitcher: { whenLocalCommandsSettled: async <T>(run: () => T) => run() },
}));
vi.mock("../feedback/feedback", () => ({ notify: env.notify }));
vi.mock("@lingui/core", () => ({
  i18n: {
    _: (descriptor: { message?: string; id?: string }) => descriptor.message ?? descriptor.id,
  },
}));

const { keyVault } = (await import("./keyVault")) as unknown as {
  keyVault: import("@sigla/wallet/testing").FakeKeyVault;
};
const { localWalletCommands } = await import("./localWallets");
const { requestCloudBackupSync, useCloudBackupSyncStatus } =
  await import("./cloudBackupSyncRunner");

/** 同步一轮后，经 hook 读一次状态（与屏上订阅同一条路）。 */
async function syncAndReadStatus(): Promise<CloudBackupSyncStatus> {
  await requestCloudBackupSync();
  let status: CloudBackupSyncStatus | undefined;
  function Probe() {
    status = useCloudBackupSyncStatus();
    return null;
  }
  const renderer = createRoot();
  await act(async () => renderer.render(createElement(Probe)));
  await act(async () => renderer.unmount());
  return status!;
}

describe("requestCloudBackupSync", () => {
  beforeEach(() => {
    env.notify.mockReset();
  });

  it("开关关着：不排队不上传、不提示", async () => {
    await localWalletCommands.create();
    await requestCloudBackupSync();

    expect(keyVault.callsOf("flushCloudBackupQueue")).toHaveLength(0);
    expect(env.notify).not.toHaveBeenCalled();
  });

  it("开着导入私钥：传上去后提示一次「Added to iCloud backup」；失败满一分钟报 stalled，恢复后清掉并提示", async () => {
    await localWalletCommands.enableCloudBackup(
      keyVault.stageSecretInput("backupPassword", "violet-harbor-71-quietly"),
      { accountOf: () => undefined },
    );
    keyVault.cloud.setAvailability({ available: false, reason: "noAccount" });
    await localWalletCommands.importPrivateKey(
      keyVault.stageSecretInput(
        "privateKey",
        "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6",
      ),
    );

    vi.useFakeTimers({ toFake: ["Date"] });
    expect((await syncAndReadStatus()).stalled).toBe(false);
    expect((await syncAndReadStatus()).stalled).toBe(false);
    vi.setSystemTime(Date.now() + 60_000);
    expect((await syncAndReadStatus()).stalled).toBe(true);
    vi.useRealTimers();
    expect(env.notify).not.toHaveBeenCalled();

    keyVault.cloud.setAvailability({ available: true, provider: "icloud" });
    expect(await syncAndReadStatus()).toEqual({ pending: [], stalled: false });
    expect(env.notify).toHaveBeenCalledExactlyOnceWith("Added to iCloud backup", "success");

    await requestCloudBackupSync();
    expect(env.notify).toHaveBeenCalledTimes(1);
  });
});
