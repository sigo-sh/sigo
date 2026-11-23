/**
 * 账户切换命令（ADR-0173 决策 5）——把[活跃账户]换成另一个[已保存账户]的**唯一编排点**。React-free。
 *
 * mobile 账户来源只有二元（ADR-0182 决策 1，SIGLA-2077 修订：助记词派生 / 导入私钥），都没有要切的登录会话——身份就是列表里那一条。
 * 编排顺序（每一步对外可观察）：
 * 1. 进入「切换中」：`state().phase === "switching"`，`publishedAccount()` 恒 `undefined`（身份未定）——
 *    壳的读身份据此发布骨架态，账户读屏一律卸掉旧地址的读与用户态 WS 订阅（它们都以 master 地址为 key，
 *    ADR-0083 不落盘，故不做全局清空）。
 * 2. 作废旧账户 AuthSession（`invalidateSession`：在途连签作废、Ready 撤回）。
 * 3. 切活跃指针并刷新「最近使用」，回到 idle。
 *
 * 第 1 步之前先过**前置闸**（`gate()`，SIGLA-1437）：有在途写动作 ⇒ 拒绝（`writeInFlight`）——它的结果属于
 * 旧账户；有本机驱动的活跃 Chase 会话 ⇒ 必须带 `stopChaseSessions` 确认，确认后先被动停机全部会话
 * （不撤单，残留腿留在 Open Orders）再切。过闸后经 `resetAccountSurfaces` 收起旧账户的界面面
 * （打开的 sheet、排队 / 在屏的反馈 toast）——它们都对着旧账户。
 *
 * 新建本地钱包账户（`createLocalWallet`，ADR-0177，SIGLA-1483）：过闸、判满额之后才让 wallet 在密钥金库里生成助记词，
 * 生成成功即入列为 `localSeed` index 0 并成为活跃账户（带本机昵称）；设备安全门不过 ⇒ 业务拒绝、什么都不变。
 * 壳拿到 `vaultId` 后必须立即带进备份流程（资金入口硬门由 `receiveAccess` 守）。
 * 导入助记词 / 私钥（`importLocalWallet`）与从同一粒 seed 派生下一个账户（`deriveLocalAccount`，SIGLA-1485）同一套：
 * 过闸、判满额之后才动金库，成功即入列并成为活跃账户；导入到的地址已在列表 = 切过去（`existing`）。
 * 从云备份恢复（`restoreFromCloud`，ADR-0183 决策 6）同一套：过闸、判满额 → wallet 一次密码打开云端全部条目、秘密与派生
 * 账户落金库 → 恢复出的账户（带备份里的账户名与隐藏状态）逐个入列，第一个可见的成为活跃账户；已在列表的跳过、
 * 列表中途满了余下的回报 `skipped`，全在 ⇒ 切过去（`existing`）。
 * agent 不在备份里：恢复出的账户在本机都没有 agent，AuthSession 照链上 `extraAgents` 重查后落 NeedsApproval，壳提示重新开启交易。
 * 本地钱包账户的删除（SIGLA-1485，ADR-0181 决策 3）：`localSeed` 派生账户只随钱包整组删，`remove` 拒绝（`derivedAccountNotRemovable`）；
 * `importedKey` 的地址就是整个钱包，不能只移除账户——拒绝（`deleteWalletRequired`），由「删除钱包」（`deleteLocalWallet`：
 * wallet 的前置备份检查 + 一次认证销毁全部 key 与 seed，
 * 再把它名下仍在列表里的账户整批本机遗忘）收口。
 * 删除（`remove`，ADR-0173 决策 6，SIGLA-1438）= 本机遗忘，同归此处：移出列表 → 删本机密钥与本机态（`forgetLocalState`）→
 * 删的是活跃账户则落到最近使用的另一个账户；移除后列表会空则拒绝（`lastAccount`），只要列表非空就总有活跃账户。
 * **不在链上撤销 agent**。「登出 = 删除活跃账户」语义已作废（ADR-0181）。
 * 清理只在这里编排：各 context **不得**自行监听地址变化做清理（CONTEXT「账户切换」）。
 *
 * 切换 / 移除 / 隐藏 与金库生命周期分在同目录两个模块。闸、`localInFlight`、registry 仍在
 * `accountSwitchContext` 这一份协作上下文里；对外仍是本工厂这一个编排点（ADR-0173 决策 5）。
 */
import { createAccountSwitchCommands } from "./accountSwitchCommands";
import { createAccountSwitchContext } from "./accountSwitchContext";
import type { AccountSwitcher, AccountSwitcherDeps } from "./accountSwitcherTypes";
import { createAccountSwitchVault } from "./accountSwitchVault";

export { AccountSwitchError } from "./accountSwitcherTypes";
export type {
  AccountSwitcher,
  AccountSwitcherDeps,
  AccountSwitchFailureReason,
  AccountSwitchGate,
  AccountSwitchGateOptions,
  AccountSwitchGuards,
  AccountSwitchOutcome,
  AccountSwitchState,
  ChaseSessionsPort,
  CreateLocalWalletOutcome,
  DeleteLocalWalletOutcome,
  DeriveLocalAccountOutcome,
  ImportLocalWalletOutcome,
  RestoreFromCloudOutcome,
} from "./accountSwitcherTypes";

export function createAccountSwitcher(deps: AccountSwitcherDeps): AccountSwitcher {
  const ctx = createAccountSwitchContext(deps);
  const commands = createAccountSwitchCommands(ctx);
  const vault = createAccountSwitchVault(ctx, {
    enterExisting: commands.enterExisting,
    removeAccounts: commands.removeAccounts,
  });
  return {
    state: ctx.state,
    publishedAccount: ctx.publishedAccount,
    subscribe: ctx.subscribe,
    gate: ctx.gate,
    whenLocalCommandsSettled: ctx.whenLocalCommandsSettled,
    passGate: ctx.passGate,
    switchTo: commands.switchTo,
    removalGate: commands.removalGate,
    remove: commands.remove,
    hideGate: commands.removalGate,
    hide: commands.hide,
    unhide: commands.unhide,
    createLocalWallet: ctx.asLocalCommand(vault.createLocalWallet),
    importLocalWallet: ctx.asLocalCommand(vault.importLocalWallet),
    deriveLocalAccount: ctx.asLocalCommand(vault.deriveLocalAccount),
    restoreFromCloud: ctx.asLocalCommand(vault.restoreFromCloud),
    deleteLocalWallet: ctx.asLocalCommand(vault.deleteLocalWallet),
    resetLocalWallets: ctx.asLocalCommand(vault.resetLocalWallets),
  };
}
