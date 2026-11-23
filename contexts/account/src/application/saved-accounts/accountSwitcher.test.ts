// 账户切换命令整机测试（ADR-0173 主接缝）：真注册表 + 真 domain 规则；存储用内存假件。
// 只断言对外可观察行为——发布给读路径的账户、切换阶段、活跃账户与「最近使用」、命令结果 / 拒绝原因、
// 会话是否被作废。mobile 三元来源（ADR-0182）都没有登录会话可切：身份就是列表里那一条。
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import type { LocalWallet, LocalWalletCommands } from "@sigla/wallet";
import {
  createFakeCloud,
  createFakeKeyVault,
  createLocalWalletCommands,
  createMemoryLocalWalletRepository,
  type FakeCloud,
} from "@sigla/wallet/testing";

import type { AccountSource } from "../../domain/saved-accounts/accountSource";
import { receiveAccess } from "../../domain/saved-accounts/receiveAccess";
import {
  activeSavedAccount,
  SAVED_ACCOUNT_LIMIT,
  type SavedAccounts,
} from "../../domain/saved-accounts/savedAccount";
import { AccountSwitchError, createAccountSwitcher } from "./accountSwitcher";
import { cloudBackupAccounts } from "./cloudBackupAccounts";
import { createInFlightWrites } from "./inFlightWrites";
import { createSavedAccountRegistry, type SavedAccountStore } from "./savedAccountRegistry";

function address(n: number): Address {
  return `0x${n.toString(16).padStart(40, "0")}` as Address;
}

const A = address(0xa);
const B = address(0xb);
const C = address(0xc);
const D = address(0xd);

/** 来源无关的切换 / 入列测试用的「导入私钥」账户（金库 id = 自己的地址）。 */
const keyAccount = (address: Address): AccountSource => ({ kind: "importedKey", vaultId: address });

function memoryStore(seed?: SavedAccounts): SavedAccountStore {
  let persisted = seed;
  return {
    load: () => persisted,
    save: (state) => {
      persisted = state;
    },
  };
}

/** 本机驱动的 Chase 会话假件（perps + spot runner 合计）：活跃数可变，`stopAll` 被动停机全部。 */
function fakeChase() {
  let active = 0;
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    port: {
      activeCount: () => active,
      stopAll: () => {
        active = 0;
        emit();
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    start: (n: number) => {
      active += n;
      emit();
    },
    active: () => active,
  };
}

function setup(options: {
  readonly accounts: ReadonlyArray<{ address: Address; source: AccountSource }>;
  readonly forgetLocalState?: (account: { address: Address }) => Promise<void>;
  readonly localWallets?: LocalWalletCommands;
}) {
  const writes = createInFlightWrites();
  const chase = fakeChase();
  let surfaceResets = 0;
  const forgottenKeys: Address[] = [];
  let t = 1_000;
  const registry = createSavedAccountRegistry({ store: memoryStore(), now: () => t });
  for (const account of options.accounts) {
    t += 10;
    registry.add(account);
  }
  let invalidations = 0;
  const switcher = createAccountSwitcher({
    registry,
    invalidateSession: () => {
      invalidations += 1;
    },
    localWallets: options.localWallets,
    guards: { inFlightWrites: writes, chase: chase.port },
    resetAccountSurfaces: () => {
      surfaceResets += 1;
    },
    forgetLocalState:
      options.forgetLocalState ??
      ((account) => {
        forgottenKeys.push(account.address);
        return Promise.resolve();
      }),
  });
  // 读路径看到的每一帧：每次通知都记下此刻发布的账户地址（undefined = 身份未定骨架）。
  const published: Array<Address | undefined> = [];
  switcher.subscribe(() => published.push(switcher.publishedAccount()?.address));
  return {
    registry,
    switcher,
    published,
    invalidations: () => invalidations,
    writes,
    chase,
    surfaceResets: () => surfaceResets,
    forgottenKeys,
    tick: (ms: number) => (t += ms),
    now: () => t,
  };
}

/** 加入顺序 A、B ⇒ B 是活跃账户。 */
const TWO_KEYS = {
  accounts: [
    { address: A, source: keyAccount(A) },
    { address: B, source: keyAccount(B) },
  ],
};

/** 造旧版遗留的稀疏态：钱包元数据与金库里都没有该派生账户的 key（旧版允许单删，命令层已不再提供）。 */
async function dropLegacyAccount(
  env: {
    readonly repository: {
      list(): Promise<readonly LocalWallet[]>;
      save(wallet: LocalWallet): Promise<void>;
    };
    readonly keyVault: { remove(address: Address): Promise<void> };
  },
  address: Address,
) {
  const wallet = (await env.repository.list()).find(
    (item) => item.kind === "seed" && item.accounts.some((account) => account.address === address),
  );
  if (wallet?.kind !== "seed") throw new Error("seed wallet expected");
  await env.keyVault.remove(address);
  await env.repository.save({
    ...wallet,
    accounts: wallet.accounts.filter((account) => account.address !== address),
  });
}

describe("accountSwitcher", () => {
  it("免认证切过去：活跃账户与最近使用更新，旧会话作废", async () => {
    const env = setup(TWO_KEYS);
    env.tick(500);

    await expect(env.switcher.switchTo(A)).resolves.toBe("switched");

    expect(env.invalidations()).toBe(1);
    expect(env.switcher.state()).toEqual({ phase: "idle" });
    expect(env.switcher.publishedAccount()?.address).toBe(A);
    expect(activeSavedAccount(env.registry.snapshot())?.lastUsedAt).toBe(env.now());

    await expect(env.switcher.switchTo(B)).resolves.toBe("switched");
    expect(env.switcher.publishedAccount()?.address).toBe(B);
    expect(env.invalidations()).toBe(2);
  });

  it("身份未定期间不发布旧地址：切换中的帧是骨架，落定后直接是新账户", async () => {
    const env = setup(TWO_KEYS);
    const phases: string[] = [];
    env.switcher.subscribe(() => phases.push(env.switcher.state().phase));

    await env.switcher.switchTo(A);

    // 第一帧起就是骨架；B（旧账户）在切换开始后一帧都没出现过，最后一帧是 A。
    expect(phases[0]).toBe("switching");
    expect(env.published[0]).toBeUndefined();
    expect(env.published).not.toContain(B);
    expect(env.published.at(-1)).toBe(A);
  });

  it("切到当前活跃账户 ⇒ alreadyActive，不作废会话", async () => {
    const env = setup(TWO_KEYS);
    await expect(env.switcher.switchTo(B)).resolves.toBe("alreadyActive");
    expect(env.invalidations()).toBe(0);
  });

  it("不在列表 ⇒ unknownAccount；删除进行中再切 ⇒ busy", async () => {
    let finishForget: () => void = () => undefined;
    const env = setup({
      accounts: [...TWO_KEYS.accounts, { address: C, source: keyAccount(C) }],
      forgetLocalState: () =>
        new Promise<void>((resolve) => {
          finishForget = resolve;
        }),
    });
    await expect(env.switcher.switchTo(D)).rejects.toMatchObject({ reason: "unknownAccount" });

    const removing = env.switcher.remove(C);
    await expect(env.switcher.switchTo(A)).rejects.toMatchObject({ reason: "busy" });
    finishForget();
    await removing;
  });

  it("列表上限与重复地址由注册表裁决（切换命令不新增条目）", () => {
    const accounts = Array.from({ length: SAVED_ACCOUNT_LIMIT }, (_, i) => ({
      address: address(i + 1),
      source: keyAccount(address(i + 1)),
    }));
    const env = setup({ accounts });
    expect(env.registry.add({ address: address(99), source: keyAccount(address(99)) })).toBe(
      "limitReached",
    );
    expect(env.registry.add({ address: address(1), source: keyAccount(address(1)) })).toBe(
      "existing",
    );
    expect(env.registry.snapshot().accounts).toHaveLength(SAVED_ACCOUNT_LIMIT);
    expect(env.registry.snapshot().activeAddress).toBe(address(1));
  });
});

describe("accountSwitcher · 切换前置闸（SIGLA-1437）", () => {
  it("无在途写动作、无 Chase ⇒ 闸开，切换时关闭账户面（sheet / 旧账户 toast）", async () => {
    const env = setup(TWO_KEYS);
    expect(env.switcher.gate()).toEqual({ kind: "open" });

    await env.switcher.switchTo(A);
    expect(env.surfaceResets()).toBe(1);
  });

  it("在途写动作 ⇒ 闸关并给原因；切换被拒（writeInFlight），什么都不动", async () => {
    const env = setup(TWO_KEYS);
    const release = env.writes.begin();
    expect(env.switcher.gate()).toEqual({ kind: "blocked", reason: "writeInFlight" });

    await expect(env.switcher.switchTo(A)).rejects.toMatchObject({ reason: "writeInFlight" });
    expect(env.switcher.publishedAccount()?.address).toBe(B);
    expect(env.invalidations()).toBe(0);
    expect(env.surfaceResets()).toBe(0);

    // 写动作结束 ⇒ 闸重新打开（订阅方收到通知），可以切了。
    let notified = 0;
    env.switcher.subscribe(() => (notified += 1));
    release();
    expect(notified).toBeGreaterThan(0);
    expect(env.switcher.gate()).toEqual({ kind: "open" });
    await expect(env.switcher.switchTo(A)).resolves.toBe("switched");
  });

  it("在途写动作压过 Chase 确认：先等写完，不让人确认一个必然被拒的切换", () => {
    const env = setup(TWO_KEYS);
    env.chase.start(2);
    env.writes.begin();
    expect(env.switcher.gate()).toEqual({ kind: "blocked", reason: "writeInFlight" });
  });

  it("活跃 Chase ⇒ 需确认；未确认的切换被拒，Chase 不停、账户不动", async () => {
    const env = setup(TWO_KEYS);
    env.chase.start(2);
    expect(env.switcher.gate()).toEqual({ kind: "confirmStopChase", chaseCount: 2 });

    await expect(env.switcher.switchTo(A)).rejects.toMatchObject({
      reason: "chaseConfirmationRequired",
    });
    expect(env.chase.active()).toBe(2);
    expect(env.switcher.publishedAccount()?.address).toBe(B);
    expect(env.invalidations()).toBe(0);
  });

  it("确认停止 Chase ⇒ 先停 Chase 再切换", async () => {
    const env = setup(TWO_KEYS);
    env.chase.start(1);

    await expect(env.switcher.switchTo(A, { stopChaseSessions: true })).resolves.toBe("switched");
    expect(env.chase.active()).toBe(0);
    expect(env.switcher.publishedAccount()?.address).toBe(A);
  });

  it("切到当前活跃账户 ⇒ alreadyActive，不过闸、不停 Chase、不关账户面", async () => {
    const env = setup(TWO_KEYS);
    env.chase.start(1);
    await expect(env.switcher.switchTo(B)).resolves.toBe("alreadyActive");
    expect(env.chase.active()).toBe(1);
    expect(env.surfaceResets()).toBe(0);
  });

  it("passGate：添加账户入口过闸（在途写拒绝 / Chase 需确认，确认即停）", () => {
    const env = setup(TWO_KEYS);
    const release = env.writes.begin();
    expect(() => env.switcher.passGate()).toThrow(AccountSwitchError);
    release();

    env.chase.start(1);
    expect(() => env.switcher.passGate()).toThrow(
      expect.objectContaining({ reason: "chaseConfirmationRequired" }),
    );
    expect(env.chase.active()).toBe(1);
    env.switcher.passGate({ stopChaseSessions: true });
    expect(env.chase.active()).toBe(0);
  });
});

describe("accountSwitcher · 删除账户 = 本机遗忘（SIGLA-1438）", () => {
  const THREE_KEYS = {
    accounts: [
      { address: A, source: keyAccount(A) },
      { address: B, source: keyAccount(B) },
      { address: C, source: keyAccount(C) },
    ],
  };

  it("删除活跃账户 ⇒ 移出列表、删本机密钥，落到最近使用的另一个", async () => {
    const env = setup(THREE_KEYS);
    // 最近使用：先用 A，再回到 C ⇒ 删 C 时应落到 A（不是加入更晚的 B）。
    env.tick(100);
    await env.switcher.switchTo(A);
    env.tick(100);
    await env.switcher.switchTo(C);
    const framesBefore = env.published.length;
    const resetsBefore = env.surfaceResets();
    const invalidationsBefore = env.invalidations();

    await env.switcher.remove(C);

    expect(env.registry.snapshot().accounts.map((account) => account.address)).toEqual([A, B]);
    expect(env.forgottenKeys).toEqual([C]);
    expect(env.switcher.publishedAccount()?.address).toBe(A);
    expect(env.invalidations()).toBe(invalidationsBefore + 1);
    // 旧账户一帧都不再发布；账户面收起。
    expect(env.published.slice(framesBefore)).not.toContain(C);
    expect(env.surfaceResets()).toBe(resetsBefore + 1);
    expect(env.switcher.state()).toEqual({ phase: "idle" });
  });

  it("删除非活跃账户 ⇒ 不碰活跃会话、不过闸、不收账户面", async () => {
    const env = setup(THREE_KEYS);
    env.writes.begin(); // 在途写动作：删一个不相干的账户不受影响
    const framesBefore = env.published.length;

    expect(env.switcher.removalGate(A)).toEqual({ kind: "open" });
    await env.switcher.remove(A);

    expect(env.registry.snapshot().accounts.map((account) => account.address)).toEqual([B, C]);
    expect(env.forgottenKeys).toEqual([A]);
    expect(env.invalidations()).toBe(0);
    expect(env.surfaceResets()).toBe(0);
    expect(env.switcher.publishedAccount()?.address).toBe(C);
    expect(env.published.slice(framesBefore)).not.toContain(undefined);
  });

  it("删除最后一个账户 ⇒ 拒绝（lastAccount），列表与本机密钥都不动", async () => {
    const env = setup({ accounts: [{ address: A, source: keyAccount(A) }] });

    await expect(env.switcher.remove(A)).rejects.toMatchObject({ reason: "lastAccount" });

    expect(env.registry.snapshot().accounts.map((account) => account.address)).toEqual([A]);
    expect(env.registry.snapshot().activeAddress).toBe(A);
    expect(env.forgottenKeys).toEqual([]);
    expect(env.switcher.state()).toEqual({ phase: "idle" });
  });

  it("删除活跃账户时过闸：在途写动作 ⇒ 拒绝、什么都不动；Chase 需确认，确认即停", async () => {
    const env = setup(THREE_KEYS);
    const release = env.writes.begin();

    expect(env.switcher.removalGate(C)).toEqual({ kind: "blocked", reason: "writeInFlight" });
    await expect(env.switcher.remove(C)).rejects.toMatchObject({ reason: "writeInFlight" });
    expect(env.registry.snapshot().accounts).toHaveLength(3);
    release();

    env.chase.start(2);
    await expect(env.switcher.remove(C)).rejects.toMatchObject({
      reason: "chaseConfirmationRequired",
    });
    await env.switcher.remove(C, { stopChaseSessions: true });
    expect(env.chase.active()).toBe(0);
    expect(env.registry.snapshot().accounts).toHaveLength(2);
  });

  it("本机遗忘失败 ⇒ 条目照样移除、照样落位，收尾后报出失败", async () => {
    const env = setup({
      ...THREE_KEYS,
      forgetLocalState: () => Promise.reject(new Error("keychain locked")),
    });

    const error = await env.switcher.remove(C).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AggregateError);
    expect(env.registry.snapshot().accounts.map((account) => account.address)).not.toContain(C);
    expect(env.switcher.publishedAccount()).toBeDefined();
    expect(env.switcher.state()).toEqual({ phase: "idle" });
  });

  it("不在列表 ⇒ unknownAccount", async () => {
    const env = setup(THREE_KEYS);
    await expect(env.switcher.remove(D)).rejects.toMatchObject({ reason: "unknownAccount" });
  });
});

describe("accountSwitcher · 新建本地钱包账户（SIGLA-1483）", () => {
  function localWallets(options: { passcodeSet?: boolean } = {}) {
    const keyVault = createFakeKeyVault({ passcodeSet: options.passcodeSet ?? true });
    const repository = createMemoryLocalWalletRepository();
    const commands = createLocalWalletCommands({
      keyVault,
      repository,
      deviceSecurity: keyVault.deviceSecurity,
    });
    return { keyVault, repository, commands };
  }

  it("金库生成 → 入列为 localSeed index 0、成为活跃、账户名「Account 1」、钱包名「Recovery phrase 1」；旧账户保留，旧会话作废一次；钱包未备份", async () => {
    const wallet = localWallets();
    const env = setup({
      accounts: [{ address: A, source: keyAccount(A) }],
      localWallets: wallet.commands,
    });

    const result = await env.switcher.createLocalWallet();

    if (result.outcome !== "added") throw new Error(`expected added, got ${result.outcome}`);
    const { accounts, activeAddress } = env.registry.snapshot();
    expect(accounts.map((account) => account.address)).toEqual([A, result.address]);
    expect(activeAddress).toBe(result.address);
    expect(accounts[1]?.source).toEqual({
      kind: "localSeed",
      vaultId: result.vaultId,
      index: 0,
    });
    expect(accounts[1]?.nickname).toBe("Account 1");
    expect(env.invalidations()).toBe(1);
    expect(env.switcher.state().phase).toBe("idle");
    const [saved] = await wallet.repository.list();
    expect(saved?.vaultId).toBe(result.vaultId);
    expect(saved?.backup).toBe("unbacked");
    // 钱包名与账户名两层各管各：建钱包不再命名，钱包名由 wallet 自起
    expect(saved?.kind === "seed" ? saved.name : undefined).toBe("Recovery phrase 1");
  });

  it("建钱包不带命名入参：账户名恒为「Account 1」（SIGLA-1528）", async () => {
    const wallet = localWallets();
    const env = setup({
      accounts: [],
      localWallets: wallet.commands,
    });
    const result = await env.switcher.createLocalWallet();
    expect(result.outcome).toBe("added");
    expect(env.registry.snapshot().accounts[0]?.nickname).toBe("Account 1");
  });

  it("设备没有锁屏密码 ⇒ 拒绝且什么都不变：金库零调用、列表不动、会话不作废", async () => {
    const wallet = localWallets({ passcodeSet: false });
    const env = setup({
      accounts: [{ address: A, source: keyAccount(A) }],
      localWallets: wallet.commands,
    });

    await expect(env.switcher.createLocalWallet()).resolves.toEqual({
      outcome: "rejected",
      reason: "deviceNotSecure",
    });
    expect(wallet.keyVault.calls).toEqual([]);
    expect(env.registry.snapshot().accounts).toHaveLength(1);
    expect(env.registry.snapshot().activeAddress).toBe(A);
    expect(env.invalidations()).toBe(0);
  });

  it("列表已满 ⇒ limitReached，且不为一个加不进来的账户去金库生成助记词", async () => {
    const wallet = localWallets();
    const accounts = Array.from({ length: SAVED_ACCOUNT_LIMIT }, (_, i) => ({
      address: address(i + 1),
      source: keyAccount(address(i + 1)),
    }));
    const env = setup({ accounts, localWallets: wallet.commands });

    await expect(env.switcher.createLocalWallet()).resolves.toEqual({
      outcome: "limitReached",
    });
    expect(wallet.keyVault.callsOf("createMnemonic")).toHaveLength(0);
  });

  it("有在途写动作 ⇒ 前置闸拒绝，金库零调用", async () => {
    const wallet = localWallets();
    const env = setup({
      accounts: [{ address: A, source: keyAccount(A) }],
      localWallets: wallet.commands,
    });
    env.writes.begin();

    await expect(env.switcher.createLocalWallet()).rejects.toMatchObject({
      reason: "writeInFlight",
    });
    expect(wallet.keyVault.calls).toEqual([]);
  });

  it("连点两次 ⇒ 第二次 busy，金库只生成一粒 seed", async () => {
    const wallet = localWallets();
    const env = setup({
      accounts: [],
      localWallets: wallet.commands,
    });

    const first = env.switcher.createLocalWallet();
    await expect(env.switcher.createLocalWallet()).rejects.toMatchObject({
      reason: "busy",
    });
    await expect(first).resolves.toMatchObject({ outcome: "added" });
    expect(wallet.keyVault.callsOf("createMnemonic")).toHaveLength(1);
    expect(env.registry.snapshot().accounts).toHaveLength(1);
  });

  it("壳没接本地钱包 ⇒ localWalletUnavailable", async () => {
    const env = setup({ accounts: [] });
    await expect(env.switcher.createLocalWallet()).rejects.toMatchObject({
      reason: "localWalletUnavailable",
    });
  });
});

describe("accountSwitcher · 导入 / 派生 / 移除 / 删除本地钱包（SIGLA-1485，原型场景 ⑦）", () => {
  // 公开测试向量（BIP-39 / Hardhat、Anvil），不是任何真实资产的密钥。
  const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
  const H0 = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address;
  const H1 = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address;
  const H2 = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc" as Address;
  const ANVIL_KEY_9 = "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6";
  const ANVIL_9 = "0xa0ee7a142d267c1f36714e4a8f75612f20a79720" as Address;

  function localEnv(
    accounts: ReadonlyArray<{ address: Address; source: AccountSource }> = [
      { address: A, source: keyAccount(A) },
    ],
  ) {
    const keyVault = createFakeKeyVault();
    const repository = createMemoryLocalWalletRepository();
    const commands = createLocalWalletCommands({
      keyVault,
      repository,
      deviceSecurity: keyVault.deviceSecurity,
    });
    const env = setup({
      accounts,
      localWallets: commands,
    });
    return { ...env, keyVault, repository, commands };
  }

  const addresses = (env: ReturnType<typeof localEnv>) =>
    env.registry.snapshot().accounts.map((account) => account.address);

  it("⑦ 导入助记词 → 派生 2 个 → 单删派生被拒 → 删除钱包被备份检查拦 → 抽查后可删", async () => {
    const env = localEnv();

    // 导入：句柄来自原生输入 view，切换命令与 wallet 都只经手句柄。
    const handle = env.keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC);
    const imported = await env.switcher.importLocalWallet({
      kind: "mnemonic",
      handle,
    });
    expect(imported).toEqual({
      outcome: "added",
      address: H0,
      vaultId: H0,
      backupRequired: false,
    });
    expect(env.keyVault.callsOf("importMnemonic")).toEqual([{ method: "importMnemonic", handle }]);
    expect(JSON.stringify(env.keyVault.calls)).not.toContain("junk");

    // 派生两个：共享 vault，各自成为活跃账户。
    await expect(env.switcher.deriveLocalAccount({ vaultId: H0 })).resolves.toEqual({
      outcome: "added",
      address: H1,
      index: 1,
      signInAuthorized: false,
    });
    await expect(env.switcher.deriveLocalAccount({ vaultId: H0 })).resolves.toEqual({
      outcome: "added",
      address: H2,
      index: 2,
      signInAuthorized: false,
    });
    expect(addresses(env)).toEqual([A, H0, H1, H2]);
    expect(env.registry.snapshot().activeAddress).toBe(H2);
    // 收款可用：派生账户共享 vault 的备份态（导入助记词视为已手抄），资金入口硬门对它们是开的。
    const snapshot = env.registry.snapshot();
    for (const account of snapshot.accounts.filter((a) => a.address !== A)) {
      expect(
        receiveAccess({
          account,
          savedAccounts: snapshot.accounts,
          localWallets: await env.repository.list(),
        }).kind,
      ).toBe("open");
    }
    expect(env.registry.snapshot().accounts.find((a) => a.address === H1)?.source).toEqual({
      kind: "localSeed",
      vaultId: H0,
      index: 1,
    });

    // 派生账户不能单删（只随钱包整组删）：被拒，账户、key 与钱包元数据都不变。
    await expect(env.switcher.remove(H2)).rejects.toMatchObject({
      reason: "derivedAccountNotRemovable",
    });
    expect(addresses(env)).toEqual([A, H0, H1, H2]);
    expect(env.forgottenKeys).toEqual([]);
    expect(env.keyVault.keyTier(H2)).toBe("confirmed");
    expect(env.keyVault.hasSeed(H0)).toBe(true);

    // 删除钱包：导入时「视为已手抄」不算本次删除前的检查 ⇒ 被拦，什么都不动。
    await expect(env.switcher.deleteLocalWallet(H0)).resolves.toEqual({
      outcome: "rejected",
      reason: "backupCheckRequired",
    });
    expect(env.keyVault.callsOf("destroyWallet")).toHaveLength(0);
    expect(addresses(env)).toEqual([A, H0, H1, H2]);

    // 过一次手抄抽查后：一次认证销毁全部，名下账户本机遗忘，落回非本地钱包的那个账户。
    await env.commands.recordManualBackupVerified(H0);
    await expect(env.switcher.deleteLocalWallet(H0)).resolves.toEqual({
      outcome: "deleted",
      removedAddresses: [H0, H1, H2],
      cloudBackup: "deleted",
    });
    expect(env.keyVault.callsOf("destroyWallet")).toHaveLength(1);
    expect(env.keyVault.hasSeed(H0)).toBe(false);
    expect(await env.keyVault.listAccounts()).toEqual([]);
    expect(await env.repository.list()).toEqual([]);
    expect(addresses(env)).toEqual([A]);
    expect(env.forgottenKeys).toEqual([H0, H1, H2]);
    expect(env.switcher.state().phase).toBe("idle");
  });

  it("删除钱包时活跃账户在其中：指针一步落到存活账户，不经过同钱包即将被删的兄弟账户", async () => {
    const env = localEnv();
    await env.switcher.importLocalWallet({
      kind: "mnemonic",
      handle: env.keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    });
    await env.switcher.deriveLocalAccount({ vaultId: H0 });
    await env.switcher.deriveLocalAccount({ vaultId: H0 });
    // H2 最近使用过，随后活跃账户回到 H0：旧的逐个移除会让指针先落到最近使用的兄弟 H2
    await env.switcher.switchTo(H0);
    await env.commands.recordManualBackupVerified(H0);
    const actives: Array<Address | undefined> = [];
    env.registry.subscribe(() => actives.push(env.registry.snapshot().activeAddress));

    await env.switcher.deleteLocalWallet(H0);

    expect(actives.length).toBeGreaterThan(0);
    expect(actives.every((active) => active === A)).toBe(true);
    expect(env.registry.snapshot().activeAddress).toBe(A);
    expect(env.forgottenKeys).toEqual([H0, H1, H2]);
  });

  it("导入私钥 ⇒ importedKey 账户、要求先备份；移除账户被拒（地址就是整个钱包），要走删除钱包", async () => {
    const env = localEnv();
    const imported = await env.switcher.importLocalWallet({
      kind: "privateKey",
      handle: env.keyVault.stageSecretInput("privateKey", ANVIL_KEY_9),
    });

    expect(imported).toEqual({
      outcome: "added",
      address: ANVIL_9,
      vaultId: ANVIL_9,
      backupRequired: true,
    });
    expect(env.registry.snapshot().accounts[1]?.source).toEqual({
      kind: "importedKey",
      vaultId: ANVIL_9,
    });
    await expect(env.switcher.remove(ANVIL_9)).rejects.toMatchObject({
      reason: "deleteWalletRequired",
    });
    expect(env.keyVault.keyTier(ANVIL_9)).toBe("confirmed");
    expect(addresses(env)).toEqual([A, ANVIL_9]);
  });

  it("云备份开关开着（ADR-0183 决策 3）：新建 / 导入私钥静默排进上传队列 ⇒ 不要求先进备份选择，收款仍等上传结果", async () => {
    const env = localEnv();
    await env.commands.enableCloudBackup(
      env.keyVault.stageSecretInput("backupPassword", "violet-harbor-71-quietly"),
      { accountOf: () => undefined },
    );

    const created = await env.switcher.createLocalWallet();
    const imported = await env.switcher.importLocalWallet({
      kind: "privateKey",
      handle: env.keyVault.stageSecretInput("privateKey", ANVIL_KEY_9),
    });

    expect(created).toMatchObject({ outcome: "added", backupQueued: true });
    expect(imported).toMatchObject({ outcome: "added", backupRequired: false });
    expect(env.repository.snapshot().map((wallet) => wallet.backup)).toEqual([
      "unbacked",
      "unbacked",
    ]);
  });

  it("导入到已在列表的地址 ⇒ 切过去、不重复入列", async () => {
    const env = localEnv();
    await env.switcher.importLocalWallet({
      kind: "mnemonic",
      handle: env.keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    });
    await env.switcher.switchTo(A);

    await expect(
      env.switcher.importLocalWallet({
        kind: "mnemonic",
        handle: env.keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
      }),
    ).resolves.toEqual({ outcome: "existing", address: H0 });
    expect(addresses(env)).toEqual([A, H0]);
    expect(env.registry.snapshot().activeAddress).toBe(H0);
  });

  it("移除过的 index-0 账户再导入同一份助记词 ⇒ 重新入列为 index 0", async () => {
    const env = localEnv();
    await env.switcher.importLocalWallet({
      kind: "mnemonic",
      handle: env.keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    });
    // 存量场景：升级前用户已单删过 index-0 账户（现在命令层不再允许），列表里没有它但 seed 还在。
    env.registry.removeMany([H0]);
    await dropLegacyAccount(env, H0);
    expect(env.keyVault.hasSeed(H0)).toBe(true);

    await expect(
      env.switcher.importLocalWallet({
        kind: "mnemonic",
        handle: env.keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
      }),
    ).resolves.toMatchObject({ outcome: "added", address: H0 });
    expect(env.registry.snapshot().accounts[1]?.source).toEqual({
      kind: "localSeed",
      vaultId: H0,
      index: 0,
    });
  });

  it("移除派生账户 ⇒ 拒绝（derivedAccountNotRemovable），不弹认证、账户 key 与钱包元数据都不变", async () => {
    const env = localEnv();
    await env.switcher.importLocalWallet({
      kind: "mnemonic",
      handle: env.keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    });
    await env.switcher.deriveLocalAccount({ vaultId: H0 });
    const callsBefore = env.keyVault.calls.length;

    await expect(env.switcher.remove(H1)).rejects.toMatchObject({
      reason: "derivedAccountNotRemovable",
    });
    await expect(env.switcher.remove(H0)).rejects.toMatchObject({
      reason: "derivedAccountNotRemovable",
    });
    expect(env.keyVault.calls).toHaveLength(callsBefore);
    expect(addresses(env)).toEqual([A, H0, H1]);
    expect(env.keyVault.keyTier(H1)).toBe("confirmed");
    expect((await env.repository.list())[0]).toMatchObject({
      accounts: [{ index: 0 }, { index: 1 }],
    });
    expect(env.forgottenKeys).toEqual([]);
  });

  it("已保存账户满 10 条 ⇒ 导入 / 派生都 limitReached，且不动金库", async () => {
    const env = localEnv();
    await env.switcher.importLocalWallet({
      kind: "mnemonic",
      handle: env.keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    });
    for (let i = 2; env.registry.snapshot().accounts.length < SAVED_ACCOUNT_LIMIT; i += 1) {
      env.registry.add({ address: address(0x100 + i), source: keyAccount(address(0x100 + i)) });
    }
    const handle = env.keyVault.stageSecretInput("privateKey", ANVIL_KEY_9);
    const callsBefore = env.keyVault.calls.length;

    await expect(env.switcher.importLocalWallet({ kind: "privateKey", handle })).resolves.toEqual({
      outcome: "limitReached",
    });
    await expect(env.switcher.deriveLocalAccount({ vaultId: H0 })).resolves.toEqual({
      outcome: "limitReached",
    });
    expect(env.keyVault.calls).toHaveLength(callsBefore);
  });

  it("派生非 seed 钱包 / 未知钱包 ⇒ wallet 的拒绝原因原样回报，列表不动", async () => {
    const env = localEnv();
    await env.switcher.importLocalWallet({
      kind: "privateKey",
      handle: env.keyVault.stageSecretInput("privateKey", ANVIL_KEY_9),
    });

    await expect(env.switcher.deriveLocalAccount({ vaultId: ANVIL_9 })).resolves.toEqual({
      outcome: "rejected",
      reason: "notSeedWallet",
    });
    await expect(env.switcher.deriveLocalAccount({ vaultId: H0 })).resolves.toEqual({
      outcome: "rejected",
      reason: "unknownWallet",
    });
    expect(addresses(env)).toEqual([A, ANVIL_9]);
  });

  it("删除钱包时有在途写动作且会动到活跃账户 ⇒ 前置闸拒绝，连认证都不弹", async () => {
    const env = localEnv();
    await env.switcher.importLocalWallet({
      kind: "privateKey",
      handle: env.keyVault.stageSecretInput("privateKey", ANVIL_KEY_9),
    });
    await env.commands.recordManualBackupVerified(ANVIL_9);
    env.writes.begin();

    await expect(env.switcher.deleteLocalWallet(ANVIL_9)).rejects.toMatchObject({
      reason: "writeInFlight",
    });
    expect(env.keyVault.callsOf("destroyWallet")).toHaveLength(0);
    expect(addresses(env)).toEqual([A, ANVIL_9]);
  });

  it("删除钱包时用户取消认证 ⇒ 账户与钱包都不变", async () => {
    const env = localEnv();
    await env.switcher.importLocalWallet({
      kind: "privateKey",
      handle: env.keyVault.stageSecretInput("privateKey", ANVIL_KEY_9),
    });
    await env.commands.recordManualBackupVerified(ANVIL_9);
    env.keyVault.failNext("destroyWallet", "ERR_VAULT_USER_CANCELED");

    await expect(env.switcher.deleteLocalWallet(ANVIL_9)).rejects.toMatchObject({
      code: "ERR_VAULT_USER_CANCELED",
    });
    expect(addresses(env)).toEqual([A, ANVIL_9]);
    expect(env.keyVault.keyTier(ANVIL_9)).toBe("confirmed");
  });

  it("删钱包会让列表为空 ⇒ 拒绝（wouldEmptyList），金库与列表都不动、不弹认证", async () => {
    const env = localEnv([]);
    await env.switcher.importLocalWallet({
      kind: "privateKey",
      handle: env.keyVault.stageSecretInput("privateKey", ANVIL_KEY_9),
    });
    await env.commands.recordManualBackupVerified(ANVIL_9);

    await expect(env.switcher.deleteLocalWallet(ANVIL_9)).resolves.toEqual({
      outcome: "rejected",
      reason: "wouldEmptyList",
    });
    expect(env.keyVault.callsOf("destroyWallet")).toHaveLength(0);
    expect(addresses(env)).toEqual([ANVIL_9]);
  });
});

describe("accountSwitcher · iCloud 开关 → 换机 → 一次恢复全部（ADR-0183）", () => {
  // 公开测试向量（BIP-39 / Hardhat），不是任何真实资产的密钥。
  const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
  const H0 = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address;
  const H1 = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address;
  const H2 = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc" as Address;
  const ATTACKER_MNEMONIC =
    "letter advice cage absurd amount doctor acoustic avoid letter advice cage above";
  const PASSWORD = "violet-harbor-71-quietly";

  /** 一台设备：自己的金库 / 元数据 / 已保存账户，云端可与别的设备共享。 */
  function deviceEnv(
    cloud: FakeCloud,
    accounts: ReadonlyArray<{ address: Address; source: AccountSource }> = [],
  ) {
    const keyVault = createFakeKeyVault({ mnemonics: [HARDHAT_MNEMONIC], cloud });
    const repository = createMemoryLocalWalletRepository();
    const commands = createLocalWalletCommands({
      keyVault,
      repository,
      deviceSecurity: keyVault.deviceSecurity,
    });
    const env = setup({
      accounts,
      localWallets: commands,
    });
    const password = (text = PASSWORD) => keyVault.stageSecretInput("backupPassword", text);
    return { ...env, keyVault, repository, commands, password };
  }

  /** 旧设备：新建钱包 → 派生两个（第三个改名并隐藏）→ 打开 iCloud 开关。 */
  async function backedUpDevice(cloud: FakeCloud) {
    const env = deviceEnv(cloud);
    await env.switcher.createLocalWallet();
    await env.switcher.deriveLocalAccount({ vaultId: H0 });
    await env.switcher.deriveLocalAccount({ vaultId: H0, nickname: "Cold" });
    await env.switcher.hide(H2);
    const { accounts } = env.registry.snapshot();
    const enabled = await env.commands.enableCloudBackup(env.password(), {
      accountOf: (target) => {
        const account = accounts.find((candidate) => candidate.address === target);
        return account && { name: account.nickname, hidden: account.hidden };
      },
    });
    expect(enabled.ok).toBe(true);
    return env;
  }

  it("恢复出相同地址集、账户名与隐藏状态；第一个可见账户成为活跃，收款硬门开着", async () => {
    const cloud = createFakeCloud();
    await backedUpDevice(cloud);

    // 卸载重装：金库、元数据、已保存账户全空，只剩云端
    const env = deviceEnv(cloud);
    const handle = env.password();
    const result = await env.switcher.restoreFromCloud({ handle });

    expect(result).toEqual({
      outcome: "restored",
      address: H0,
      addresses: [H0, H1, H2],
      skipped: 0,
      rejectedEntries: 0,
    });
    const snapshot = env.registry.snapshot();
    expect(
      snapshot.accounts.map(({ address, nickname, source, hidden }) => ({
        address,
        nickname,
        source,
        hidden,
      })),
    ).toEqual([
      {
        address: H0,
        nickname: "Account 1",
        source: { kind: "localSeed", vaultId: H0, index: 0 },
        hidden: false,
      },
      {
        address: H1,
        nickname: "Account 2",
        source: { kind: "localSeed", vaultId: H0, index: 1 },
        hidden: false,
      },
      {
        address: H2,
        nickname: "Cold",
        source: { kind: "localSeed", vaultId: H0, index: 2 },
        hidden: true,
      },
    ]);
    expect(snapshot.activeAddress).toBe(H0);
    expect(env.invalidations()).toBe(1);
    for (const account of snapshot.accounts) {
      expect(
        receiveAccess({
          account,
          savedAccounts: snapshot.accounts,
          localWallets: await env.repository.list(),
        }).kind,
      ).toBe("open");
    }
    // 切换命令与 wallet 只经手句柄：密码不出现在任何金库调用里，句柄由命令释放
    expect(env.keyVault.callsOf("restoreCloudBackups")).toEqual([
      { method: "restoreCloudBackups", password: handle },
    ]);
    expect(env.keyVault.callsOf("discardSecretInput")).toEqual([
      { method: "discardSecretInput", handle },
    ]);
    expect(JSON.stringify(env.keyVault.calls)).not.toContain(PASSWORD);
    // agent 不在备份里：新设备没有任何静默档 key，开启交易要重新授权
    expect(env.keyVault.callsOf("createSilentKey")).toEqual([]);
    // 新设备的开关随恢复置开
    expect((await env.commands.cloudBackupSettings()).enabled).toBe(true);
  });

  it("伪造条目被拒：攻击者塞进云端的助记词不入列，只回报 rejectedEntries", async () => {
    const cloud = createFakeCloud();
    await backedUpDevice(cloud);
    const forged = cloud.forgeSeedEntry(ATTACKER_MNEMONIC);
    const env = deviceEnv(cloud);

    const result = await env.switcher.restoreFromCloud({ handle: env.password() });

    expect(result).toMatchObject({ outcome: "restored", rejectedEntries: 1 });
    expect(env.registry.snapshot().accounts.map((account) => account.address)).not.toContain(
      forged,
    );
  });

  it("错误密码 ⇒ rejected / decryptionFailed，列表与活跃账户都不变", async () => {
    const cloud = createFakeCloud();
    await backedUpDevice(cloud);
    const env = deviceEnv(cloud, [{ address: A, source: keyAccount(A) }]);

    await expect(
      env.switcher.restoreFromCloud({ handle: env.password("wrong-password-123") }),
    ).resolves.toEqual({ outcome: "rejected", reason: "decryptionFailed" });
    expect(env.registry.snapshot().accounts.map((account) => account.address)).toEqual([A]);
    expect(env.registry.snapshot().activeAddress).toBe(A);
    expect(env.invalidations()).toBe(0);
  });

  it("恢复时取消 Google Drive 授权 ⇒ rejected / cloudUnavailable 带 authRequired，列表不变", async () => {
    const cloud = createFakeCloud();
    await backedUpDevice(cloud);
    const env = deviceEnv(cloud, [{ address: A, source: keyAccount(A) }]);
    env.keyVault.failNext("restoreCloudBackups", "ERR_VAULT_CLOUD_UNAVAILABLE", "AuthRequired");

    await expect(env.switcher.restoreFromCloud({ handle: env.password() })).resolves.toEqual({
      outcome: "rejected",
      reason: "cloudUnavailable",
      unavailable: "authRequired",
    });
    expect(env.registry.snapshot().accounts.map((account) => account.address)).toEqual([A]);
  });

  it("恢复出的账户都已在列表 ⇒ 切到第一个可见的（existing），不重复入列", async () => {
    const cloud = createFakeCloud();
    const env = await backedUpDevice(cloud);
    await env.switcher.switchTo(H1);

    await expect(env.switcher.restoreFromCloud({ handle: env.password() })).resolves.toEqual({
      outcome: "existing",
      address: H0,
      rejectedEntries: 0,
    });
    expect(env.registry.snapshot().accounts).toHaveLength(3);
    expect(env.registry.snapshot().activeAddress).toBe(H0);
  });

  it("恢复在途时请求的静默同步等入列完才取快照：恢复出的元数据不重封、不删（SIGLA-1564）", async () => {
    const cloud = createFakeCloud();
    await backedUpDevice(cloud);
    const env = deviceEnv(cloud);

    const restoring = env.switcher.restoreFromCloud({ handle: env.password() });
    // 壳的触发时机：恢复一写盘就请求同步，此刻恢复出的账户还没入列
    const synced = env.switcher.whenLocalCommandsSettled(() =>
      env.commands.syncCloudBackup(cloudBackupAccounts(env.registry.snapshot().accounts)),
    );

    await expect(restoring).resolves.toMatchObject({ outcome: "restored" });
    await expect(synced).resolves.toMatchObject({ ok: true });
    expect(env.keyVault.callsOf("queueCloudBackupEntries")).toEqual([]);
  });

  it("已有部分账户 ⇒ 只入列缺的（跳过已有）", async () => {
    const cloud = createFakeCloud();
    await backedUpDevice(cloud);
    const env = deviceEnv(cloud, [
      { address: H0, source: { kind: "localSeed", vaultId: H0, index: 0 } },
    ]);

    await expect(env.switcher.restoreFromCloud({ handle: env.password() })).resolves.toMatchObject({
      outcome: "restored",
      addresses: [H1, H2],
      skipped: 0,
    });
    expect(env.registry.snapshot().accounts).toHaveLength(3);
  });

  it("列表剩一格 ⇒ 入列一个、其余回报 skipped；已满 ⇒ limitReached、金库零调用、句柄照样释放", async () => {
    const cloud = createFakeCloud();
    await backedUpDevice(cloud);
    const others = Array.from({ length: SAVED_ACCOUNT_LIMIT - 1 }, (_, i) => ({
      address: address(100 + i),
      source: keyAccount(address(100 + i)),
    }));

    const nearlyFull = deviceEnv(cloud, others);
    await expect(
      nearlyFull.switcher.restoreFromCloud({ handle: nearlyFull.password() }),
    ).resolves.toEqual({
      outcome: "restored",
      address: H0,
      addresses: [H0],
      skipped: 2,
      rejectedEntries: 0,
    });

    const full = deviceEnv(cloud, [
      ...others,
      { address: address(999), source: keyAccount(address(999)) },
    ]);
    const handle = full.password();
    await expect(full.switcher.restoreFromCloud({ handle })).resolves.toEqual({
      outcome: "limitReached",
    });
    expect(full.keyVault.callsOf("restoreCloudBackups")).toEqual([]);
    expect(full.keyVault.callsOf("discardSecretInput")).toEqual([
      { method: "discardSecretInput", handle },
    ]);
  });

  it("云端只有密钥文件、没有任何条目 ⇒ nothingToRestore，列表不动", async () => {
    const cloud = createFakeCloud();
    const empty = deviceEnv(cloud);
    await empty.commands.enableCloudBackup(empty.password(), {
      accountOf: () => undefined,
    });
    const env = deviceEnv(cloud, [{ address: A, source: keyAccount(A) }]);

    await expect(env.switcher.restoreFromCloud({ handle: env.password() })).resolves.toEqual({
      outcome: "nothingToRestore",
      rejectedEntries: 0,
    });
    expect(env.invalidations()).toBe(0);
  });
});

describe("accountSwitcher · 默认命名规则（ADR-0181，SIGLA-1528）", () => {
  const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
  const H0 = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address;
  const H1 = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address;
  const H2 = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc" as Address;
  const H3 = "0x90f79bf6eb2c4f870365e785982e1f101e93b906" as Address;
  const KEY_9 = "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6";
  const KEY_8 = "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97";

  function env() {
    const keyVault = createFakeKeyVault({ mnemonics: [HARDHAT_MNEMONIC] });
    const repository = createMemoryLocalWalletRepository();
    const commands = createLocalWalletCommands({
      keyVault,
      repository,
      deviceSecurity: keyVault.deviceSecurity,
    });
    const base = setup({ accounts: [], localWallets: commands });
    const names = () => base.registry.snapshot().accounts.map((account) => account.nickname);
    return { ...base, keyVault, repository, commands, names };
  }

  it("导入助记词填的是钱包名；账户名仍是 Account 1（两层各管各）", async () => {
    const e = env();
    const handle = e.keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC);
    await e.switcher.importLocalWallet({ kind: "mnemonic", handle, walletName: "  Savings " });
    expect(e.names()).toEqual(["Account 1"]);
    const [wallet] = await e.repository.list();
    expect(wallet?.kind === "seed" ? wallet.name : undefined).toBe("Savings");
  });

  it("新建账户：缺省命名 Account {index+1}；派生取「当前最大索引 + 1」，不回填空位（ADR-0182 决策 4）", async () => {
    const e = env();
    await e.switcher.createLocalWallet();
    await e.switcher.deriveLocalAccount({ vaultId: H0 });
    await e.switcher.deriveLocalAccount({ vaultId: H0 });
    expect(e.names()).toEqual(["Account 1", "Account 2", "Account 3"]);

    // 列表与钱包元数据都缺了中间的 H1：新建账户也不复活它，派生下一个从未出现过的索引。
    e.registry.removeMany([H1]);
    await dropLegacyAccount(e, H1);
    const again = await e.switcher.deriveLocalAccount({ vaultId: H0 });

    expect(again).toEqual({
      outcome: "added",
      address: H3,
      index: 3,
      signInAuthorized: false,
    });
    expect(e.names()).toEqual(["Account 1", "Account 3", "Account 4"]);
    expect(e.registry.snapshot().activeAddress).toBe(H3);
  });

  it("新建账户收可选名字：给了用给的（去首尾空白），空白回落默认名", async () => {
    const e = env();
    await e.switcher.createLocalWallet();
    await e.switcher.deriveLocalAccount({ vaultId: H0, nickname: "  Savings " });
    await e.switcher.deriveLocalAccount({ vaultId: H0, nickname: "   " });

    expect(e.names()).toEqual(["Account 1", "Savings", "Account 3"]);
    expect(e.registry.snapshot().activeAddress).toBe(H2);
  });

  it("新建账户落在指定的那粒助记词下（归属），成为活跃账户", async () => {
    const e = env();
    // 第一粒是固定助记词（H0），第二粒随机生成：活跃账户落在第二粒上。
    await e.switcher.createLocalWallet();
    await e.switcher.createLocalWallet();
    const second = e.registry.snapshot().activeAddress;
    expect(second).not.toBe(H0);

    const added = await e.switcher.deriveLocalAccount({ vaultId: H0, nickname: "Hedge" });

    expect(added).toEqual({
      outcome: "added",
      address: H1,
      index: 1,
      signInAuthorized: false,
    });
    const account = e.registry.snapshot().accounts.find((a) => a.address === H1);
    expect(account).toMatchObject({
      nickname: "Hedge",
      source: { kind: "localSeed", vaultId: H0, index: 1 },
    });
    expect(e.registry.snapshot().activeAddress).toBe(H1);
  });

  it("导入私钥依次命名 Imported Account 1 / 2；缺省名取最小未占用序号", async () => {
    const e = env();
    await e.switcher.importLocalWallet({
      kind: "privateKey",
      handle: e.keyVault.stageSecretInput("privateKey", KEY_9),
    });
    await e.switcher.importLocalWallet({
      kind: "privateKey",
      handle: e.keyVault.stageSecretInput("privateKey", KEY_8),
    });
    expect(e.names()).toEqual(["Imported Account 1", "Imported Account 2"]);
  });
});

describe("accountSwitcher · 重置钱包（SIGLA-1531，ADR-0181 决策 3）", () => {
  const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
  const H0 = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address;
  const H1 = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address;
  /** 导入私钥账户 A + 助记词钱包（H0 H1）：来源齐全的一台设备。 */
  async function deviceWithEverything() {
    const keyVault = createFakeKeyVault();
    const repository = createMemoryLocalWalletRepository();
    const commands = createLocalWalletCommands({
      keyVault,
      repository,
      deviceSecurity: keyVault.deviceSecurity,
    });
    const env = setup({
      accounts: [{ address: A, source: keyAccount(A) }],
      localWallets: commands,
    });
    await env.switcher.importLocalWallet({
      kind: "mnemonic",
      handle: keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    });
    await env.switcher.deriveLocalAccount({ vaultId: H0 });
    return { ...env, keyVault, repository, commands };
  }

  it("一次认证清空金库与钱包元数据，全部账户整批遗忘，列表空、无活跃指针，回到 idle", async () => {
    const env = await deviceWithEverything();
    expect(env.registry.snapshot().accounts).toHaveLength(3);
    env.forgottenKeys.length = 0;

    await expect(env.switcher.resetLocalWallets()).resolves.toBeUndefined();

    expect(env.keyVault.callsOf("destroyAll")).toHaveLength(1);
    expect(env.keyVault.callsOf("destroyWallet")).toHaveLength(0);
    expect(await env.keyVault.listAccounts()).toEqual([]);
    expect(env.keyVault.hasSeed(H0)).toBe(false);
    expect(await env.repository.list()).toEqual([]);
    expect(env.registry.snapshot()).toEqual({ accounts: [], activeAddress: undefined });
    expect([...env.forgottenKeys].sort()).toEqual([A, H0, H1].sort());
    expect(env.switcher.state().phase).toBe("idle");
    expect(env.switcher.publishedAccount()).toBeUndefined();
  });

  it("活跃指针只会从「某账户」直接变成「无」：不落到同批即将被移除的账户上", async () => {
    const env = await deviceWithEverything();
    await env.switcher.switchTo(H1);
    const actives: Array<Address | undefined> = [];
    env.registry.subscribe(() => actives.push(env.registry.snapshot().activeAddress));

    await env.switcher.resetLocalWallets();

    expect(actives.every((active) => active === undefined)).toBe(true);
  });

  it("在途写动作 ⇒ 拒绝（writeInFlight），连认证都不弹、金库与列表一字不动", async () => {
    const env = await deviceWithEverything();
    const release = env.writes.begin();

    await expect(env.switcher.resetLocalWallets()).rejects.toMatchObject({
      reason: "writeInFlight",
    });

    expect(env.keyVault.callsOf("destroyAll")).toHaveLength(0);
    expect(env.registry.snapshot().accounts).toHaveLength(3);
    expect(await env.repository.list()).toHaveLength(1);
    release();
  });

  it("活跃 Chase ⇒ 须带 stopChaseSessions 确认；确认后先停 Chase 再重置", async () => {
    const env = await deviceWithEverything();
    env.chase.start(1);

    await expect(env.switcher.resetLocalWallets()).rejects.toMatchObject({
      reason: "chaseConfirmationRequired",
    });
    expect(env.keyVault.callsOf("destroyAll")).toHaveLength(0);

    await env.switcher.resetLocalWallets({ stopChaseSessions: true });
    expect(env.chase.active()).toBe(0);
    expect(env.registry.snapshot().accounts).toEqual([]);
  });

  it("用户取消认证 ⇒ 抛出，列表、金库、元数据都不变，可重试", async () => {
    const env = await deviceWithEverything();
    env.keyVault.failNext("destroyAll", "ERR_VAULT_USER_CANCELED");

    await expect(env.switcher.resetLocalWallets()).rejects.toMatchObject({
      code: "ERR_VAULT_USER_CANCELED",
    });

    expect(env.registry.snapshot().accounts).toHaveLength(3);
    expect(env.keyVault.hasSeed(H0)).toBe(true);
    expect(await env.repository.list()).toHaveLength(1);
    expect(env.switcher.state().phase).toBe("idle");

    await env.switcher.resetLocalWallets();
    expect(env.registry.snapshot().accounts).toEqual([]);
  });

  it("云备份不动：重置不调任何云备份删除", async () => {
    const env = await deviceWithEverything();
    await env.switcher.resetLocalWallets();
    expect(env.keyVault.callsOf("deleteCloudBackup")).toHaveLength(0);
  });

  it("本机遗忘部分失败 ⇒ 以 AggregateError 报出，但钱包与账户已清空", async () => {
    const keyVault = createFakeKeyVault();
    const repository = createMemoryLocalWalletRepository();
    const failing = setup({
      accounts: [{ address: A, source: keyAccount(A) }],
      forgetLocalState: () => Promise.reject(new Error("keychain locked")),
      localWallets: createLocalWalletCommands({
        keyVault,
        repository,
        deviceSecurity: keyVault.deviceSecurity,
      }),
    });

    await expect(failing.switcher.resetLocalWallets()).rejects.toBeInstanceOf(AggregateError);

    expect(failing.registry.snapshot().accounts).toEqual([]);
    expect(failing.switcher.state().phase).toBe("idle");
  });

  it("壳没有密钥金库（web）⇒ localWalletUnavailable", async () => {
    const env = setup(TWO_KEYS);
    await expect(env.switcher.resetLocalWallets()).rejects.toMatchObject({
      reason: "localWalletUnavailable",
    });
  });
});

describe("accountSwitcher · 隐藏派生账户（SIGLA-1547，ADR-0182 决策 4）", () => {
  const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
  const H0 = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address;
  const H1 = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address;
  const H2 = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc" as Address;
  const H3 = "0x90f79bf6eb2c4f870365e785982e1f101e93b906" as Address;

  /** 导入私钥 A + 助记词 H0 派生 H1 H2；加入顺序 A、H0、H1、H2 ⇒ H2 活跃。 */
  async function deviceWithPhrase() {
    const keyVault = createFakeKeyVault();
    const repository = createMemoryLocalWalletRepository();
    const commands = createLocalWalletCommands({
      keyVault,
      repository,
      deviceSecurity: keyVault.deviceSecurity,
    });
    const env = setup({
      accounts: [{ address: A, source: keyAccount(A) }],
      localWallets: commands,
    });
    await env.switcher.importLocalWallet({
      kind: "mnemonic",
      handle: keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    });
    env.tick(10);
    await env.switcher.deriveLocalAccount({ vaultId: H0 });
    env.tick(10);
    await env.switcher.deriveLocalAccount({ vaultId: H0 });
    return { ...env, keyVault, repository };
  }

  const hiddenOf = (env: { registry: { snapshot(): SavedAccounts } }) =>
    env.registry
      .snapshot()
      .accounts.filter((account) => account.hidden)
      .map((account) => account.address);

  it("隐藏非活跃派生账户：条目留在列表、只改展示状态，活跃账户与会话不动，key 不动", async () => {
    const env = await deviceWithPhrase();
    const invalidations = env.invalidations();

    await expect(env.switcher.hide(H1)).resolves.toBeUndefined();

    expect(hiddenOf(env)).toEqual([H1]);
    expect(env.registry.snapshot().accounts.map((account) => account.address)).toEqual([
      A,
      H0,
      H1,
      H2,
    ]);
    expect(env.registry.snapshot().activeAddress).toBe(H2);
    expect(env.invalidations()).toBe(invalidations);
    expect(env.keyVault.callsOf("destroyWallet")).toHaveLength(0);
    expect((await env.repository.list())[0]?.kind === "seed").toBe(true);
    expect(env.switcher.hideGate(H1)).toEqual({ kind: "open" });
  });

  it("隐藏活跃账户 ⇒ 落到最近使用的另一个可见账户（跳过隐藏账户），旧会话作废、刷新最近使用", async () => {
    const env = await deviceWithPhrase();
    // 最近使用顺序：H1（隐藏）比 H0 新，落位必须跳过它。
    await env.switcher.switchTo(H0);
    env.tick(10);
    await env.switcher.switchTo(H1);
    env.tick(10);
    await env.switcher.switchTo(H2);
    await env.switcher.hide(H1);
    env.tick(10);
    const invalidations = env.invalidations();
    const resets = env.surfaceResets();
    env.published.length = 0;

    await env.switcher.hide(H2);

    expect(hiddenOf(env)).toEqual([H1, H2]);
    expect(env.registry.snapshot().activeAddress).toBe(H0);
    expect(activeSavedAccount(env.registry.snapshot())?.lastUsedAt).toBe(env.now());
    expect(env.invalidations()).toBe(invalidations + 1);
    expect(env.surfaceResets()).toBe(resets + 1);
    // 切换中读路径只看到骨架，落定后才发布新账户。
    expect(env.published[0]).toBeUndefined();
    expect(env.published.at(-1)).toBe(H0);
    expect(env.switcher.state().phase).toBe("idle");
  });

  it("隐藏活跃账户过切换前置闸：在途写动作 ⇒ 拒绝，状态一字不动", async () => {
    const env = await deviceWithPhrase();
    const release = env.writes.begin();

    expect(env.switcher.hideGate(H2)).toEqual({ kind: "blocked", reason: "writeInFlight" });
    await expect(env.switcher.hide(H2)).rejects.toMatchObject({ reason: "writeInFlight" });
    expect(hiddenOf(env)).toEqual([]);
    expect(env.registry.snapshot().activeAddress).toBe(H2);

    release();
    await env.switcher.hide(H2);
    expect(hiddenOf(env)).toEqual([H2]);
  });

  it("只有助记词派生账户可隐藏：导入私钥 ⇒ notHideable", async () => {
    const env = await deviceWithPhrase();

    await expect(env.switcher.hide(A)).rejects.toMatchObject({ reason: "notHideable" });
    await expect(env.switcher.hide(address(0x999))).rejects.toMatchObject({
      reason: "unknownAccount",
    });
    expect(hiddenOf(env)).toEqual([]);
  });

  it("不能隐藏最后一个可见账户", async () => {
    const keyVault = createFakeKeyVault();
    const repository = createMemoryLocalWalletRepository();
    const env = setup({
      accounts: [],
      localWallets: createLocalWalletCommands({
        keyVault,
        repository,
        deviceSecurity: keyVault.deviceSecurity,
      }),
    });
    await env.switcher.importLocalWallet({
      kind: "mnemonic",
      handle: keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    });
    await env.switcher.deriveLocalAccount({ vaultId: H0 });
    await env.switcher.hide(H0);

    await expect(env.switcher.hide(H1)).rejects.toMatchObject({ reason: "lastVisibleAccount" });
    expect(hiddenOf(env)).toEqual([H0]);
    expect(env.registry.snapshot().activeAddress).toBe(H1);
  });

  it("已隐藏 ⇒ 再隐藏无事发生；隐藏账户不能切过去", async () => {
    const env = await deviceWithPhrase();
    await env.switcher.hide(H1);

    await expect(env.switcher.hide(H1)).resolves.toBeUndefined();
    await expect(env.switcher.switchTo(H1)).rejects.toMatchObject({ reason: "hiddenAccount" });
    expect(env.registry.snapshot().activeAddress).toBe(H2);
  });

  it("新建账户不复用已隐藏的索引：隐藏 H2 后再派生 ⇒ index 3", async () => {
    const env = await deviceWithPhrase();
    await env.switcher.hide(H2);

    await expect(env.switcher.deriveLocalAccount({ vaultId: H0 })).resolves.toEqual({
      outcome: "added",
      address: H3,
      index: 3,
      signInAuthorized: false,
    });
    expect(hiddenOf(env)).toEqual([H2]);
  });

  it("每粒助记词 10 个上限含隐藏账户", async () => {
    const env = await deviceWithPhrase();
    for (let i = 3; i < 10; i += 1) await env.switcher.deriveLocalAccount({ vaultId: H0 });
    await env.switcher.hide(H1);
    await env.switcher.hide(H2);

    await expect(env.switcher.deriveLocalAccount({ vaultId: H0 })).resolves.toEqual({
      outcome: "rejected",
      reason: "accountLimitReached",
    });
  });

  it("删除唯一的可见账户 ⇒ 落到最近使用的隐藏账户并取消隐藏，列表不留全隐藏的卡死态", async () => {
    // 不挂本地钱包命令：导入私钥账户可直接移除（挂了要走「删除钱包」）。
    const env = setup({
      accounts: [
        { address: H0, source: { kind: "localSeed", vaultId: H0, index: 0 } },
        { address: H1, source: { kind: "localSeed", vaultId: H0, index: 1 } },
        { address: H2, source: { kind: "localSeed", vaultId: H0, index: 2 } },
        { address: A, source: keyAccount(A) },
      ],
    });
    await env.switcher.switchTo(A);
    await env.switcher.hide(H0);
    await env.switcher.hide(H1);
    await env.switcher.hide(H2);
    // 只剩导入私钥 A 可见；删掉它（它是活跃账户）。
    expect(env.registry.snapshot().activeAddress).toBe(A);

    await env.switcher.remove(A);

    const visible = env.registry.snapshot().accounts.filter((account) => !account.hidden);
    expect(visible.map((account) => account.address)).toEqual([H2]);
    expect(env.registry.snapshot().activeAddress).toBe(H2);
  });

  it("再次导入同一粒助记词、命中隐藏的 index 0 ⇒ 取消隐藏并切过去（不报 hiddenAccount）", async () => {
    const env = await deviceWithPhrase();
    await env.switcher.hide(H0);

    await expect(
      env.switcher.importLocalWallet({
        kind: "mnemonic",
        handle: env.keyVault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
      }),
    ).resolves.toEqual({ outcome: "existing", address: H0 });
    expect(hiddenOf(env)).toEqual([]);
    expect(env.registry.snapshot().activeAddress).toBe(H0);
  });

  it("重置钱包照常清掉隐藏账户（列在被遗忘的批里）", async () => {
    const env = await deviceWithPhrase();
    await env.switcher.hide(H1);
    env.forgottenKeys.length = 0;

    await env.switcher.resetLocalWallets();

    expect(env.forgottenKeys).toContain(H1);
    expect(env.registry.snapshot().accounts).toEqual([]);
  });

  it("取消隐藏（助记词详情）：回到列表，活跃账户与会话不动；本来可见 ⇒ 无事发生", async () => {
    const env = await deviceWithPhrase();
    await env.switcher.hide(H1);
    const invalidations = env.invalidations();

    await expect(env.switcher.unhide(H1)).resolves.toBeUndefined();
    await expect(env.switcher.unhide(H2)).resolves.toBeUndefined();

    expect(hiddenOf(env)).toEqual([]);
    expect(env.registry.snapshot().activeAddress).toBe(H2);
    expect(env.invalidations()).toBe(invalidations);
    // 取消隐藏后照常可切过去
    await expect(env.switcher.switchTo(H1)).resolves.toBe("switched");
  });

  it("取消隐藏不在列表的地址 ⇒ unknownAccount", async () => {
    const env = await deviceWithPhrase();

    await expect(env.switcher.unhide(address(0x999))).rejects.toMatchObject({
      reason: "unknownAccount",
    });
  });
});
