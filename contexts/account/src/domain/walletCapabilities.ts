/**
 * 钱包能力谓词 —— `custody` 判别式的**唯一读法**（#107，定案见 #86）。
 *
 * 判别式本身（`SessionWallet.custody`）由**壳适配层**填（Web 配对手机→SessionWallet / mobile 密钥金库
 * →SessionWallet / 本地私钥 source），domain 只读。
 *
 * 🔴 **为什么是「一个枚举 + 一组谓词」而不是几个正交能力字段**：这几条能力今天与 `custody`
 * **100% 相关**。开成 `SessionWallet` 的几个字段 = 凭空造一个不存在的变化维度。**变化维度建模成字段、读法建模成
 * 谓词**：调用点读到的是意图（`approvesOnPhone(master)`）而非实现（`custody === "phone"`）；
 * 将来真出现「app 托管但有活动链」的钱包，改这一个文件（或把那**一个**谓词提升成字段），
 * **调用点一行不动**。
 */

/**
 * 钱包托管形态 —— master 签名器的私钥归谁拿着（ADR-0177 值域）。
 *
 * - `"local"`：**wallet 密钥金库确认档**（本地助记词 / 导入私钥）——同样无活动链、无钱包弹窗
 *   （由本机原生确认面 + user presence 把关）、私钥经原生 view 导出。
 * - `"phone"`：**配对手机**（Web / 桌面扫码登录，ADR-0207 §1）——浏览器不碰 master 私钥；每签经手机待签请求，
 *   手机原生确认面所见即所签 + Face ID，签名回传后浏览器自己提交 HL（硬件钱包模型）。
 *
 * `SessionWallet` 只为 `canSignMaster` 的来源构造：观察账户没有 master，不是「custody 为空」。
 */
export type WalletCustody = "local" | "phone";

/** 谓词入参：只要求带 `custody` 的结构子集（`SessionWallet` 天然满足）。 */
interface WalletCustodyHolder {
  readonly custody: WalletCustody;
}

interface CustodyCapabilities {
  readonly signsSilently: boolean;
  readonly needsChainSwitch: boolean;
  readonly canExportPrivateKey: boolean;
  readonly canSpendOutsideApp: boolean;
  readonly signerProvesPresence: boolean;
  readonly approvesOnPhone: boolean;
  /** 本设备能否发链上交易（Arbitrum 充值 / HyperEVM 转账等）。 */
  readonly canSignOnChainTransactions: boolean;
  /** 本设备能否签 staking 主动作（`cDeposit` / `tokenDelegate`）。 */
  readonly canSignStakingActions: boolean;
  /** 本设备能否签账户模式切换（`userSetAbstraction`）。 */
  readonly canSignAccountModeChange: boolean;
}

/**
 * 能力表——判别式的唯一读法。`Record<WalletCustody, …>` 让 tsc 管穷尽：加一个托管形态，本表编译红。
 *
 * `local.canSpendOutsideApp = false`（ADR-0160）：本地钱包地址在外链上没有 gas、
 * 本 App 也不提供外链转出界面，提现目的地不能默认固定为它，必须由用户填写。
 *
 * `phone` 的链上交易 / staking / `userSetAbstraction` 恒假（ADR-0207 修订）：不在手机待签
 * 种类清单里，Web 不得渲染会抛 `PhoneSignerUnsupportedError` 的提交钮——改成交接态（SIGLA-1800）。
 */
const CAPABILITIES: Record<WalletCustody, CustodyCapabilities> = {
  local: {
    signsSilently: true,
    needsChainSwitch: false,
    canExportPrivateKey: true,
    canSpendOutsideApp: false,
    signerProvesPresence: true,
    approvesOnPhone: false,
    canSignOnChainTransactions: true,
    canSignStakingActions: true,
    canSignAccountModeChange: true,
  },
  // 手机签：每签都要用户在手机上确认（非静默）；签 HL 域不需切链；私钥在手机金库里，浏览器无导出入口；
  // master 地址在外链上的资产只能在手机上动用（本机不是它的钱包），提现目的地必须由用户填写。
  phone: {
    signsSilently: false,
    needsChainSwitch: false,
    canExportPrivateKey: false,
    canSpendOutsideApp: false,
    signerProvesPresence: true,
    approvesOnPhone: true,
    canSignOnChainTransactions: false,
    canSignStakingActions: false,
    canSignAccountModeChange: false,
  },
};

/**
 * 能不能**不弹钱包确认窗**地签一笔（`local`）。`local` 仍有本机确认面 + user presence，进度文案按相位不按类型。
 * 用于：连签进度文案（「签名中…」vs「请在钱包中确认」）、充值自动桥分流。
 */
export function signsSilently(wallet: WalletCustodyHolder): boolean {
  return CAPABILITIES[wallet.custody].signsSilently;
}

/**
 * 签非 HL 链的 EIP-712 前要不要先切链。
 * 现役托管形态都无「活动网络」概念（`local` 签任意链域、`phone` 只签 HL 域）⇒ 恒不用切；
 * 有活动链的签名器停错链会被硬拒（「Provided chainId 137 must match active chainId …」）⇒ 必须先 `ensureViemChain`。
 */
export function needsChainSwitch(wallet: WalletCustodyHolder): boolean {
  return CAPABILITIES[wallet.custody].needsChainSwitch;
}

/**
 * 私钥能不能由我们这边发起导出（自托管逃生口，ADR-0044；`local`）。
 * 配对手机的私钥在手机金库里 ⇒ 本机无导出入口可渲染。
 */
export function canExportPrivateKey(wallet: WalletCustodyHolder): boolean {
  return CAPABILITIES[wallet.custody].canExportPrivateKey;
}

/**
 * 钱包地址在外链上收到的资产，用户能不能**在本 App 之外**自行动用（ADR-0160）。
 * app 内签名器（`local`）在目标链上没有 gas、本 App 也不提供转出界面，唯一出口是导出私钥 ⇒ 不能；
 * 配对手机同理（本机不是它的钱包）。用于：USDC 提现目的地址——能则固定为已连钱包，不能则必须由用户填写。
 */
export function canSpendOutsideApp(wallet: WalletCustodyHolder): boolean {
  return CAPABILITIES[wallet.custody].canSpendOutsideApp;
}

/**
 * 签名器自己会不会证明「人在场」（ADR-0177 决策 4 的 user presence）：`local` = 金库确认档 key 的
 * Keychain / Keystore ACL 每签弹系统认证；`phone` = 手机确认面 + Face ID。签名不经本机任何认证的签名器
 * ⇒ 否，确认面之后要由本机门（生物识别 / 设备密码）补上。
 * 用于：master 动作确认门决定确认后要不要再过一次本机 user presence（不重复弹两次认证）。
 */
export function signerProvesPresence(wallet: WalletCustodyHolder): boolean {
  return CAPABILITIES[wallet.custody].signerProvesPresence;
}

/**
 * 签名要不要等用户在**配对手机**上确认（ADR-0207 §1，custody `phone`）。
 * 用于：进度与等待文案（「在手机上确认」而非「在钱包中确认」）、全局「等待手机」弹窗。
 */
export function approvesOnPhone(wallet: WalletCustodyHolder): boolean {
  return CAPABILITIES[wallet.custody].approvesOnPhone;
}

/**
 * 本设备能不能签并广播**链上交易**（Arbitrum CCTP / Legacy 充值、HyperEVM 入金等）。
 * `phone` 的配对签名器只转发白名单 HL typed-data，链上 `eth_sendTransaction` / CCTP 直接拒绝
 * （ADR-0207）⇒ Web 上这些入口改「在 Sigla App 完成」交接态，不渲染会失败的提交钮（SIGLA-1800）。
 */
export function canSignOnChainTransactions(wallet: WalletCustodyHolder): boolean {
  return CAPABILITIES[wallet.custody].canSignOnChainTransactions;
}

/**
 * 本设备能不能签 staking 主动作（`cDeposit` / `tokenDelegate`）。
 * 不在手机待签种类清单里 ⇒ `phone` 为假；Web Portfolio Stake 弹窗改交接态（SIGLA-1800）。
 */
export function canSignStakingActions(wallet: WalletCustodyHolder): boolean {
  return CAPABILITIES[wallet.custody].canSignStakingActions;
}

/**
 * 本设备能不能签账户模式切换（`userSetAbstraction`）。
 * 不在手机待签种类清单里 ⇒ `phone` 为假；Web Account Type 弹窗改交接态（SIGLA-1800）。
 */
export function canSignAccountModeChange(wallet: WalletCustodyHolder): boolean {
  return CAPABILITIES[wallet.custody].canSignAccountModeChange;
}
