/**
 * 账户切换命令的 Published Language（含 `AccountSwitchError`）。工厂文件再导出，
 * 切换阶段与金库阶段都从这里取类型，避免绕回工厂形成环。
 */
import type { Address } from "@sigla/shared-kernel";
import type {
  CloudBackupUnavailableReason,
  DeriveAccountResult,
  DeviceSecurityRejection,
  LocalWalletCommands,
  RestoreCloudBackupsResult,
  SecretInputHandle,
  WalletNameRejection,
} from "@sigla/wallet";

import type { SavedAccount } from "../../domain/saved-accounts/savedAccount";
import type { InFlightWrites } from "./inFlightWrites";
import type { SavedAccountRegistry } from "./savedAccountRegistry";

export type AccountSwitchState =
  | { readonly phase: "idle" }
  | {
      readonly phase: "switching";
      readonly from: Address | undefined;
      /** 切往的账户；`undefined` = 离开当前账户、落位待定（删除活跃账户 / 会话失效落位）。 */
      readonly to: Address | undefined;
    };

export type AccountSwitchFailureReason =
  /** 目标地址不在已保存账户列表。 */
  | "unknownAccount"
  /** 已有一次切换 / 添加在进行。 */
  | "busy"
  /** 壳没有接本地钱包命令（无密钥金库的宿主）。 */
  | "localWalletUnavailable"
  /** 有在途写动作：结果属于当前账户，切走会落到新账户界面（前置闸）。 */
  | "writeInFlight"
  /** 有本机驱动的活跃 Chase 会话而调用方没确认停止（前置闸）。 */
  | "chaseConfirmationRequired"
  /** 导入私钥账户的地址就是整个本地钱包：不能只移除账户，要走「删除钱包」（前置备份检查）。 */
  | "deleteWalletRequired"
  /** 助记词派生账户只随钱包整组删除（ADR-0181 决策 3），不能单删。 */
  | "derivedAccountNotRemovable"
  /** 移除后已保存账户列表会空：先添加另一个账户（ADR-0181 决策 3）。 */
  | "lastAccount"
  /** 目标是隐藏账户：不能切过去（取消隐藏在助记词详情里，ADR-0182 决策 4）。 */
  | "hiddenAccount"
  /** 只有助记词派生账户能隐藏；导入私钥走「删除钱包」。 */
  | "notHideable"
  /** 它是最后一个可见账户：先添加另一个账户（ADR-0182 决策 4）。 */
  | "lastVisibleAccount";

export class AccountSwitchError extends Error {
  override readonly name = "AccountSwitchError";
  readonly reason: AccountSwitchFailureReason;

  constructor(reason: AccountSwitchFailureReason, options?: { readonly cause?: unknown }) {
    super(`Account switch failed: ${reason}`, options);
    this.reason = reason;
  }
}

export type AccountSwitchOutcome = "switched" | "alreadyActive";

export type CreateLocalWalletOutcome =
  | {
      readonly outcome: "added";
      readonly address: Address;
      readonly vaultId: Address;
      /**
       * 云备份开关开着：秘密已静默排进上传队列（ADR-0183 决策 3），壳不进备份选择；为 false（开关关着）壳必须立即带进
       * 备份流程。两种情形收款都要等 `isBackedUp` 为真（硬门只认结果）。
       */
      readonly backupQueued: boolean;
    }
  /** 已满 `SAVED_ACCOUNT_LIMIT` 条：金库零调用。 */
  | { readonly outcome: "limitReached" }
  /** 设备安全门不过（无锁屏密码 / 无硬件级密钥保护）：壳据此引导，金库零写入。 */
  | { readonly outcome: "rejected"; readonly reason: DeviceSecurityRejection };

export type ImportLocalWalletOutcome =
  | {
      readonly outcome: "added";
      readonly address: Address;
      readonly vaultId: Address;
      /**
       * 钱包还没有任何备份腿（导入私钥）且没有静默排进云备份队列（开关关着）：壳必须立即带进备份流程。导入助记词恒 false
       * （用户手里就有这份助记词）。
       */
      readonly backupRequired: boolean;
    }
  /** 导入到的地址本就在列表里：已切过去（壳提示「已在列表」）。 */
  | { readonly outcome: "existing"; readonly address: Address }
  /** 已满 `SAVED_ACCOUNT_LIMIT` 条：金库零调用。 */
  | { readonly outcome: "limitReached" }
  /** `invalidName`：可选的钱包名超 24 字——金库零调用，输入句柄未消耗。 */
  | {
      readonly outcome: "rejected";
      readonly reason: DeviceSecurityRejection | WalletNameRejection;
    };

export type DeriveLocalAccountOutcome =
  | {
      readonly outcome: "added";
      readonly address: Address;
      readonly index: number;
      /** 建号确认面已为新地址签发 Sigla 登录预授权（ADR-0362）；壳据此接着登录，否则走 Chats 门兜底。 */
      readonly signInAuthorized: boolean;
    }
  /** 已保存账户已满 `SAVED_ACCOUNT_LIMIT` 条：金库零调用。 */
  | { readonly outcome: "limitReached" }
  | {
      readonly outcome: "rejected";
      readonly reason: Extract<DeriveAccountResult, { ok: false }>["reason"];
    };

type RestoreRejection = Extract<RestoreCloudBackupsResult, { ok: false }>;

export type RestoreFromCloudOutcome =
  | {
      readonly outcome: "restored";
      /** 成为活跃账户的那个（恢复出、新入列的第一个可见账户）。 */
      readonly address: Address;
      /** 本次新入列的账户（钱包按封装先后、组内按索引升序）。 */
      readonly addresses: readonly Address[];
      /** 恢复出来、但列表已满没能入列的账户数（金库里有，之后可删掉别的账户再恢复一次）。 */
      readonly skipped: number;
      /** 验签 / 解封没过（伪造 / 篡改）而跳过的云端条目数。 */
      readonly rejectedEntries: number;
    }
  /** 恢复出的账户都已在列表：切到其中第一个可见的。 */
  | { readonly outcome: "existing"; readonly address: Address; readonly rejectedEntries: number }
  /** 云端那套备份里没有任何账户（只有密钥文件 / 全部条目被拒）：列表不动。 */
  | { readonly outcome: "nothingToRestore"; readonly rejectedEntries: number }
  /** 已满 `SAVED_ACCOUNT_LIMIT` 条：金库零调用。 */
  | { readonly outcome: "limitReached" }
  | {
      readonly outcome: "rejected";
      readonly reason: Exclude<RestoreRejection["reason"], "cloudUnavailable">;
    }
  /** 云端落点不可用（如取消 Google Drive 授权）：带原因，壳据此出对应引导。 */
  | {
      readonly outcome: "rejected";
      readonly reason: "cloudUnavailable";
      readonly unavailable: CloudBackupUnavailableReason;
    };

export type DeleteLocalWalletOutcome =
  | {
      readonly outcome: "deleted";
      /** 金库里随钱包一起销毁的账户地址（其中仍在列表里的已本机遗忘）。 */
      readonly removedAddresses: readonly Address[];
      /** 它的云备份文件：已删 / 待补删（离线，见 wallet `DeleteWalletResult`）。 */
      readonly cloudBackup: "deleted" | "pending";
    }
  /**
   * `backupCheckRequired`：删除前没刚过手抄抽查，壳先带人走一遍备份再回来；金库与列表都不动。
   * `wouldEmptyList`：删完已保存账户列表会空（ADR-0181 决策 3：只要列表非空就总有活跃账户）；金库与列表都不动。
   */
  | {
      readonly outcome: "rejected";
      readonly reason: "unknownWallet" | "backupCheckRequired" | "wouldEmptyList";
    };

/** 本机驱动的 Chase 会话（壳把 perps + spot 两条 runner 合成一个 port）。 */
export interface ChaseSessionsPort {
  readonly activeCount: () => number;
  /** 被动停机全部活跃会话（不撤单：当前腿作为普通限价单留在 Open Orders）。 */
  readonly stopAll: () => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export interface AccountSwitchGuards {
  readonly inFlightWrites: Pick<InFlightWrites, "count" | "subscribe">;
  readonly chase: ChaseSessionsPort;
}

/**
 * 切换前置闸此刻的裁决（切换入口据此置灰 / 说明原因 / 弹确认）。在途写动作压过 Chase：
 * 写完之前确认了也必然被拒，不让人白确认一次。
 */
export type AccountSwitchGate =
  | { readonly kind: "open" }
  | { readonly kind: "blocked"; readonly reason: "writeInFlight" }
  | { readonly kind: "confirmStopChase"; readonly chaseCount: number };

export interface AccountSwitchGateOptions {
  /** 调用方已向用户确认「将停止 N 个 Chase 并切换」。 */
  readonly stopChaseSessions?: boolean;
}

export interface AccountSwitcherDeps {
  readonly registry: SavedAccountRegistry;
  /** 作废当前账户的会话（AuthSession：在途连签作废、Ready 撤回）。 */
  readonly invalidateSession: () => void;
  /** 本地钱包命令（wallet context）；缺省 = 壳没有密钥金库（web）。 */
  readonly localWallets?:
    | Pick<
        LocalWalletCommands,
        | "create"
        | "importMnemonic"
        | "importPrivateKey"
        | "deriveAccount"
        | "deleteWallet"
        | "deleteAllWallets"
        | "restoreCloudBackups"
        | "discardPassword"
        | "wallets"
      >
    | undefined;
  /** 前置闸的两个输入；缺省 = 闸恒开（无交易能力的宿主）。 */
  readonly guards?: AccountSwitchGuards | undefined;
  /** 收起旧账户的界面面（打开的 sheet、排队 / 在屏的反馈 toast）；过闸后、进入切换态前调用。 */
  readonly resetAccountSurfaces?: (() => void) | undefined;
  /** 删除账户时清理本机状态（agent key、通知绑定等）；失败收尾后报出，不碰链上授权。 */
  readonly forgetLocalState?: ((account: SavedAccount) => Promise<void>) | undefined;
}

export interface AccountSwitcher {
  readonly state: () => AccountSwitchState;
  /** 发布给读路径的活跃账户：切换中恒 `undefined`（身份未定，不得泄漏旧地址）。 */
  readonly publishedAccount: () => SavedAccount | undefined;
  /** 切换态与前置闸任一变化都通知。 */
  readonly subscribe: (listener: () => void) => () => void;
  /** 前置闸此刻的裁决；未变时引用不变（可直接喂 `useSyncExternalStore`）。 */
  readonly gate: () => AccountSwitchGate;
  /**
   * 本地钱包命令（新建 / 导入 / 派生 / 恢复 / 删除 / 重置）连同它的已保存账户入列 / 移除全部编排完的那一刻同步调用 `run`；
   * 没有在途的立即调用。金库元数据先落盘、已保存账户后入列，中途读两边会读到错开的一对（SIGLA-1564）——要「本地钱包 ×
   * 已保存账户」一致快照的读者（云备份静默同步）经此取。
   */
  readonly whenLocalCommandsSettled: <T>(run: () => T | Promise<T>) => Promise<T>;
  /**
   * 进入不经本命令即时落地的流程（如进入添加账户页，之后的命令自己再过闸）之前在入口处过闸：
   * 闸关 ⇒ 以 `AccountSwitchError` 拒绝；需确认而已确认 ⇒ 立即停止 Chase。
   */
  readonly passGate: (options?: AccountSwitchGateOptions) => void;
  /** 切到列表里的某个账户（免重新认证）。失败以 `AccountSwitchError` 拒绝，活跃账户不变。 */
  readonly switchTo: (
    address: Address,
    options?: AccountSwitchGateOptions,
  ) => Promise<AccountSwitchOutcome>;
  /**
   * 删除这个账户的前置闸：删的是活跃账户时同 `gate()`；删非活跃账户碰不到活跃会话，恒开。
   * 地址不在列表 ⇒ 开（删除本身会拒）。
   */
  readonly removalGate: (address: Address) => AccountSwitchGate;
  /**
   * 从本设备移除一个账户（ADR-0173 决策 6）。列表先移除，本机密钥与本机态尽力清理，失败在收尾后以
   * `AggregateError` 报出——条目已不在。前置闸同 `removalGate`；不在列表 ⇒ `unknownAccount`；切换中 ⇒ `busy`。
   */
  readonly remove: (address: Address, options?: AccountSwitchGateOptions) => Promise<void>;
  /** 隐藏这个账户的前置闸：隐藏活跃账户 = 切到另一个账户，同 `gate()`；隐藏非活跃账户恒开。规则同 `removalGate`。 */
  readonly hideGate: (address: Address) => AccountSwitchGate;
  /**
   * 隐藏一个助记词派生账户（ADR-0182 决策 4）：条目留在列表、key / 备份 / 资金不动。隐藏活跃账户 ⇒ 同一次切换编排
   * 落到最近使用的另一个可见账户（过 `hideGate`）。已隐藏 ⇒ 无事发生。拒绝以 `AccountSwitchError` 报出：
   * 不在列表 `unknownAccount` · 非派生账户 `notHideable` · 最后一个可见账户 `lastVisibleAccount` · 切换中 `busy`。
   */
  readonly hide: (address: Address, options?: AccountSwitchGateOptions) => Promise<void>;
  /**
   * 取消隐藏（助记词详情）：账户回到切换页，活跃账户与会话不动——不过闸。本来可见 ⇒ 无事发生。
   * 不在列表 `unknownAccount` · 切换中 `busy`。
   */
  readonly unhide: (address: Address) => Promise<void>;
  /**
   * 新建本地助记词钱包账户（不登出当前账户）：过闸 → 满额先拦 → wallet 在金库里生成 → 入列为 `localSeed` index 0、
   * 成为活跃账户（账户名按默认命名规则 `Account 1`，钱包名由 wallet 起「Wallet N」；建钱包不再命名）。金库自身失败（用户取消等）以 `KeyVaultError` 原样拒绝，什么都不变。
   */
  readonly createLocalWallet: (
    options?: AccountSwitchGateOptions,
  ) => Promise<CreateLocalWalletOutcome>;
  /**
   * 导入助记词 / 私钥为本地钱包账户（句柄来自原生输入 view，秘密不经 JS）：过闸 → 满额先拦 → wallet 导入 →
   * 地址已在列表 ⇒ 切过去（`existing`）；否则入列（助记词 = `localSeed`，私钥 = `importedKey`）、成为活跃，账户名按默认命名规则（`Account N` / `Imported Account N`）。
   * 金库自身失败（格式不对、句柄过期、用户取消…）以 `KeyVaultError` 原样拒绝，什么都不变。
   */
  readonly importLocalWallet: (
    input: {
      readonly kind: "mnemonic" | "privateKey";
      readonly handle: SecretInputHandle;
      /** 仅导入助记词有效：新钱包的可选钱包名，缺省 / 空白 = 默认「Wallet N」。 */
      readonly walletName?: string;
    },
    options?: AccountSwitchGateOptions,
  ) => Promise<ImportLocalWalletOutcome>;
  /**
   * 新建账户：在归属助记词（`vaultId`）下派生下一个账户（共享 vault 与备份态）：过闸 → 满额先拦（已保存账户上限，派生上限归 wallet）→
   * 金库派生（读 seed 过 user presence）→ 入列为 `localSeed`、成为活跃。`index` = 该助记词当前最大索引 + 1（不回填，ADR-0182 决策 4）；
   * 账户名取 `nickname`（去首尾空白），缺省 / 空白按默认命名规则「Account {index+1}」。
   */
  readonly deriveLocalAccount: (
    input: {
      readonly vaultId: Address;
      readonly nickname?: string;
      /** 派生那一次原生确认同时签发登录预授权（ADR-0362 §2）；金库没有该能力时退回普通派生。 */
      readonly withSignIn?: boolean;
    },
    options?: AccountSwitchGateOptions,
  ) => Promise<DeriveLocalAccountOutcome>;
  /**
   * 一次密码从云备份恢复全部（密码句柄来自原生密码输入 view，由本命令释放）：过闸 → 满额先拦 → wallet 打开云端全部条目、
   * 落金库 → 恢复出的账户（带备份里的账户名与隐藏状态）逐个入列，第一个可见的成为活跃账户。已在列表的跳过；
   * 列表中途满了 ⇒ 余下的回报 `skipped`。错误密码等业务拒绝原样回报、什么都不变。
   */
  readonly restoreFromCloud: (
    input: { readonly handle: SecretInputHandle },
    options?: AccountSwitchGateOptions,
  ) => Promise<RestoreFromCloudOutcome>;
  /**
   * 删除本地钱包（显式命令）：名下账户的删除会动到活跃会话时先过闸 → wallet 的前置备份检查不过 ⇒ 拒绝、什么都不变 →
   * 一次认证销毁全部 key 与 seed → 名下仍在列表里的账户整批本机遗忘（删的是活跃账户则一步落到别的钱包的存活账户）。
   * 本机遗忘的失败收尾后以 `AggregateError` 报出——钱包已不在。
   */
  readonly deleteLocalWallet: (
    vaultId: Address,
    options?: AccountSwitchGateOptions,
  ) => Promise<DeleteLocalWalletOutcome>;
  /**
   * 重置钱包（ADR-0181 决策 3，SIGLA-1531）：回到首次使用的**唯一出口**。过闸（在途写动作 ⇒ 拒绝；活跃 Chase 须带
   * `stopChaseSessions` 确认）→ wallet 一次 user presence 清空金库全部条目与钱包元数据（用户取消认证 ⇒ 抛出、什么都不变）→
   * 全部已保存账户整批本机遗忘（各账户 agent key / 通知 / 本机态清理），列表空、无活跃指针。
   * **云备份不删、不在链上撤销 agent。** 遗忘的失败收尾后以 `AggregateError` 报出——钱包与账户已不在。
   */
  readonly resetLocalWallets: (options?: AccountSwitchGateOptions) => Promise<void>;
}
