/**
 * 已保存账户（Saved Account）列表规则——ADR-0173 决策 1。React-free，两壳共享（web 以后直接复用）。
 *
 * 列表是**本设备记住的可进入账户**，身份键 = master 地址。条目只引用进入方式（账户来源），**不含凭据、
 * 不含金融数值**；凭据（助记词 / 私钥 / agent 私钥）都在 wallet 密钥金库里。
 *
 * 不变量（每个导出函数的出参都满足，`normalizeSavedAccounts` 把任意落盘数据修回满足）：
 * - 按地址去重；条数 ≤ `SAVED_ACCOUNT_LIMIT`；
 * - `activeAddress` 要么在列表里，要么列表为空且它为 `undefined`（列表空 = 未登录，不留「有列表无活跃」悬空态）；
 * - 列表非空时至少一个可见账户，且活跃账户恒可见（隐藏账户，ADR-0182 决策 4）。
 *
 * 所有函数纯函数、不改入参；时间戳（epoch ms）由调用方传入，便于整机测试控制时钟。
 */
import type { Address } from "@sigla/shared-kernel";

import { defaultAccountName } from "./accountNaming";
import type { AccountSource } from "./accountSource";

/** 本机最多记住的账户数（ADR-0173 决策 1；ADR-0181 决策 7 由 10 放到 50——账户按钱包分组后不再轻易撞线，每粒助记词仍最多 10 个）。 */
export const SAVED_ACCOUNT_LIMIT = 50;

/** 本机昵称的最大字符数（按 code point 计，不劈开 emoji 代理对；SIGLA-1439）。与钱包名、云备份里的昵称同为 24（ADR-0181）；存量更长的不截断，下次改名才受限。 */
export const SAVED_ACCOUNT_NICKNAME_MAX_LENGTH = 24;

export interface SavedAccount {
  readonly address: Address;
  /** 进入方式（账户来源）：只存引用与展示用名字，不存会话本身。 */
  readonly source: AccountSource;
  /** 用户起的本机昵称；未起为 `undefined`（显示名回落规则归壳，需要本地化兜底串）。 */
  readonly nickname: string | undefined;
  /** 加入本机列表的时间（epoch ms）。 */
  readonly addedAt: number;
  /** 最近一次成为活跃账户的时间（epoch ms）；删除活跃账户后据此落位。 */
  readonly lastUsedAt: number;
  /**
   * 隐藏账户（ADR-0182 决策 4）：只有助记词派生账户（`localSeed`）可隐藏。纯展示状态——不进账户切换页、不进资产汇总，
   * key / 备份 / 资金不动，仍占已保存账户上限与所属助记词的派生上限，重置清单照常列出。
   */
  readonly hidden: boolean;
}

export interface SavedAccounts {
  /** 按加入顺序排列。 */
  readonly accounts: readonly SavedAccount[];
  /** 活跃账户地址；列表空时恒 `undefined`。 */
  readonly activeAddress: Address | undefined;
}

export const EMPTY_SAVED_ACCOUNTS: SavedAccounts = { accounts: [], activeAddress: undefined };

export function activeSavedAccount(state: SavedAccounts): SavedAccount | undefined {
  if (state.activeAddress === undefined) return undefined;
  return state.accounts.find((account) => account.address === state.activeAddress);
}

/** 可见账户（账户切换页的列表、跨账户资产汇总的口径）：隐藏账户不在其中，保持加入顺序。 */
export function visibleSavedAccounts(accounts: readonly SavedAccount[]): readonly SavedAccount[] {
  return accounts.filter((account) => !account.hidden);
}

/** 这个账户能不能隐藏：只有助记词派生账户；导入私钥走「删除钱包」、观察地址走「停止观察」。 */
export function canHideSavedAccount(account: Pick<SavedAccount, "source">): boolean {
  return account.source.kind === "localSeed";
}

/** 新增 / 重新进入一个账户的入参：地址 + 这次的进入方式。 */
export interface SavedAccountEntry {
  readonly address: Address;
  readonly source: AccountSource;
  /**
   * 新入列时的账户名（用户填的观察账户名 / 备份里的昵称）；缺省或空白 ⇒ 按来源套默认命名规则
   * （`defaultAccountName`）。只对「新增」生效：已在列表的账户昵称原样保留。
   */
  readonly nickname?: string | undefined;
}

export type AddSavedAccountOutcome =
  /** 新条目已加入并成为活跃账户。 */
  | "added"
  /** 地址已在列表：不新增，切为活跃并刷新进入方式（产品层提示「已在账户列表中」）。 */
  | "existing"
  /** 已满 `SAVED_ACCOUNT_LIMIT` 条且地址不在列表：拒绝，状态不变。 */
  | "limitReached";

export interface AddSavedAccountResult {
  readonly outcome: AddSavedAccountOutcome;
  readonly state: SavedAccounts;
}

// 来源是只含原始值的扁平记录：同 kind 且逐字段相等即同一来源。
function sameSource(a: AccountSource, b: AccountSource): boolean {
  if (a.kind !== b.kind) return false;
  const left = a as Readonly<Record<string, unknown>>;
  const right = b as Readonly<Record<string, unknown>>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => left[key] === right[key]);
}

/**
 * 添加账户：地址已在列表 ⇒ 切过去（不新增）并刷新进入方式；否则在未满时追加。
 * 两条成功路都把该账户设为活跃并刷新「最近使用」。
 *
 * 已是活跃账户、进入方式未变时原样返回同一个 `state` 引用——调用方据此跳过落盘与通知。
 */
export function addSavedAccount(
  state: SavedAccounts,
  entry: SavedAccountEntry,
  now: number,
): AddSavedAccountResult {
  const existing = state.accounts.find((account) => account.address === entry.address);
  if (existing !== undefined) {
    const { source } = entry;
    // 活跃账户恒可见：「已是活跃 + 来源未变」不会命中隐藏账户。
    const unchanged = state.activeAddress === entry.address && sameSource(existing.source, source);
    if (unchanged) return { outcome: "existing", state };
    // 显式再添加一个隐藏账户（重新导入同一粒助记词）= 用户要用它：取消隐藏再切过去。
    const refreshed: SavedAccount = { ...existing, source, lastUsedAt: now, hidden: false };
    return {
      outcome: "existing",
      state: {
        accounts: state.accounts.map((account) =>
          account.address === entry.address ? refreshed : account,
        ),
        activeAddress: entry.address,
      },
    };
  }
  if (state.accounts.length >= SAVED_ACCOUNT_LIMIT) return { outcome: "limitReached", state };
  const added: SavedAccount = {
    address: entry.address,
    source: entry.source,
    nickname:
      normalizeNickname(entry.nickname) ??
      defaultAccountName(
        entry.source,
        state.accounts.map((account) => account.nickname),
      ),
    addedAt: now,
    lastUsedAt: now,
    hidden: false,
  };
  return {
    outcome: "added",
    state: { accounts: [...state.accounts, added], activeAddress: entry.address },
  };
}

/**
 * 账户切换落定：把列表里已有的一个账户设为活跃并刷新「最近使用」（ADR-0173 决策 5）。
 * 地址不在列表 / 是隐藏账户 ⇒ 原样返回（调用方据引用未变判定「切不过去」）。已是活跃账户同样刷新「最近使用」。
 */
export function activateSavedAccount(
  state: SavedAccounts,
  address: Address,
  now: number,
): SavedAccounts {
  if (!state.accounts.some((account) => account.address === address && !account.hidden)) {
    return state;
  }
  return {
    accounts: state.accounts.map((account) =>
      account.address === address ? { ...account, lastUsedAt: now } : account,
    ),
    activeAddress: address,
  };
}

/** 去首尾空白、按 code point 截到上限；空 ⇒ `undefined`。截断可能停在空白上 ⇒ 截完再收一次尾。 */
function normalizeNickname(raw: string | undefined): string | undefined {
  const clipped = Array.from((raw ?? "").trim())
    .slice(0, SAVED_ACCOUNT_NICKNAME_MAX_LENGTH)
    .join("")
    .trimEnd();
  return clipped.length === 0 ? undefined : clipped;
}

/**
 * 给已保存账户起 / 改 / 清本机昵称（ADR-0173 决策 7，SIGLA-1439）。去首尾空白后为空 ⇒ 清掉昵称
 * （显示名回落默认）；超长按 code point 截到 `SAVED_ACCOUNT_NICKNAME_MAX_LENGTH`。只动昵称，
 * 活跃指针与时间戳不变。地址不在列表 / 昵称未变 ⇒ 原样返回（调用方据引用跳过落盘与通知）。
 */
export function renameSavedAccount(
  state: SavedAccounts,
  address: Address,
  nickname: string,
): SavedAccounts {
  const target = state.accounts.find((account) => account.address === address);
  if (target === undefined) return state;
  const next = normalizeNickname(nickname);
  if (next === target.nickname) return state;
  return {
    accounts: state.accounts.map((account) =>
      account === target ? { ...account, nickname: next } : account,
    ),
    activeAddress: state.activeAddress,
  };
}

// 最近使用的那个（并列时取先加入的，保证确定性）。
function mostRecentlyUsed(accounts: readonly SavedAccount[]): SavedAccount | undefined {
  let best: SavedAccount | undefined;
  for (const account of accounts) {
    if (best === undefined || account.lastUsedAt > best.lastUsedAt) best = account;
  }
  return best;
}

/**
 * 修回可见性不变量（落位规则跳过隐藏账户）：活跃账户可见则不动；否则落到最近使用的可见账户。
 * 一个可见账户都不剩（如删掉了唯一的可见账户）⇒ 取消隐藏最近使用的那个并落到它上面——
 * 用户此时没有任何可切的账户，取消隐藏的入口又不在切换页，留着全隐藏的列表 = 卡死。
 */
function settleVisibility(
  accounts: readonly SavedAccount[],
  activeAddress: Address | undefined,
): SavedAccounts {
  const active = accounts.find((account) => account.address === activeAddress);
  if (active !== undefined && !active.hidden) return { accounts, activeAddress };
  const landing = mostRecentlyUsed(visibleSavedAccounts(accounts));
  if (landing !== undefined) return { accounts, activeAddress: landing.address };
  const revived = mostRecentlyUsed(accounts);
  if (revived === undefined) return { accounts, activeAddress: undefined };
  return {
    accounts: accounts.map((account) =>
      account === revived ? { ...account, hidden: false } : account,
    ),
    activeAddress: revived.address,
  };
}

export type HideSavedAccountOutcome =
  /** 已隐藏；是活跃账户则活跃指针已落到最近使用的另一个可见账户。 */
  | "hidden"
  /** 本来就是隐藏的：状态不变。 */
  | "alreadyHidden"
  /** 地址不在列表：状态不变。 */
  | "unknownAccount"
  /** 不是助记词派生账户（导入私钥 / 观察地址不可隐藏）：状态不变。 */
  | "notHideable"
  /** 它是最后一个可见账户：状态不变。 */
  | "lastVisibleAccount";

export interface HideSavedAccountResult {
  readonly outcome: HideSavedAccountOutcome;
  readonly state: SavedAccounts;
}

/**
 * 隐藏一个助记词派生账户（ADR-0182 决策 4）：只改展示状态，不动 key / 备份 / 资金，条目留在列表里。
 * 不能隐藏最后一个可见账户；隐藏活跃账户 ⇒ 活跃指针落到最近使用的另一个可见账户（「最近使用」由调用方在切换落定时刷新）。
 * 未成功时原样返回同一个 `state` 引用。
 */
export function hideSavedAccount(state: SavedAccounts, address: Address): HideSavedAccountResult {
  const target = state.accounts.find((account) => account.address === address);
  if (target === undefined) return { outcome: "unknownAccount", state };
  if (!canHideSavedAccount(target)) return { outcome: "notHideable", state };
  if (target.hidden) return { outcome: "alreadyHidden", state };
  if (visibleSavedAccounts(state.accounts).length <= 1) {
    return { outcome: "lastVisibleAccount", state };
  }
  const accounts = state.accounts.map((account) =>
    account === target ? { ...account, hidden: true } : account,
  );
  return { outcome: "hidden", state: settleVisibility(accounts, state.activeAddress) };
}

/**
 * 取消隐藏（助记词详情，ADR-0182 决策 4）：账户回到切换页，活跃指针不动（人留在当前账户上）。
 * 地址不在列表 / 本来可见 ⇒ 原样返回同一引用（调用方据引用跳过落盘与通知）。
 */
export function unhideSavedAccount(state: SavedAccounts, address: Address): SavedAccounts {
  const target = state.accounts.find((account) => account.address === address);
  if (target === undefined || !target.hidden) return state;
  return {
    accounts: state.accounts.map((account) =>
      account === target ? { ...account, hidden: false } : account,
    ),
    activeAddress: state.activeAddress,
  };
}

/**
 * 从本机列表移除一批账户（移除单个账户 / 删除钱包 / 重置钱包）。活跃账户在批里 ⇒ 指针**一步**落到最近使用的**存活可见**账户上——
 * 逐个移除会让指针先落到同批、马上也要被移除的兄弟账户上，期间读身份会短暂指向一个即将消失的账户。
 * 批里没有任何在列表的地址 ⇒ 原样返回；全部移除 ⇒ 列表空、无活跃指针（列表空 = 未登录）。移除非活跃账户不影响活跃账户。
 */
export function removeSavedAccounts(
  state: SavedAccounts,
  addresses: readonly Address[],
): SavedAccounts {
  const doomed = new Set(addresses);
  const accounts = state.accounts.filter((account) => !doomed.has(account.address));
  if (accounts.length === state.accounts.length) return state;
  return settleVisibility(accounts, state.activeAddress);
}

/**
 * 把任意来源（落盘读回 / 迁移）的列表修回满足不变量：同地址只留先出现的那条、超限截掉最久未用的、
 * 活跃指针悬空或指向隐藏账户时落到最近使用的可见账户（一个可见的都没有 ⇒ 取消隐藏最近使用者）。已满足时原样返回同一引用。
 */
export function normalizeSavedAccounts(state: SavedAccounts): SavedAccounts {
  const seen = new Set<Address>();
  let accounts = state.accounts.filter((account) => {
    if (seen.has(account.address)) return false;
    seen.add(account.address);
    return true;
  });
  if (accounts.length > SAVED_ACCOUNT_LIMIT) {
    // 活跃账户永不被截；其余按最近使用降序保留，再还原加入顺序。
    const keep = new Set(
      [...accounts]
        .sort((a, b) => {
          if (a.address === state.activeAddress) return -1;
          if (b.address === state.activeAddress) return 1;
          return b.lastUsedAt - a.lastUsedAt;
        })
        .slice(0, SAVED_ACCOUNT_LIMIT)
        .map((account) => account.address),
    );
    accounts = accounts.filter((account) => keep.has(account.address));
  }
  const settled = settleVisibility(accounts, state.activeAddress);
  if (
    settled.accounts.length === state.accounts.length &&
    settled.accounts.every((account, i) => account === state.accounts[i]) &&
    settled.activeAddress === state.activeAddress
  ) {
    return state;
  }
  return settled;
}
