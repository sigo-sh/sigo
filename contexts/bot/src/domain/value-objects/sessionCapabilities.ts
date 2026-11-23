/**
 * users 会话按签发端分级（ADR-0197 §2）：判定在服务端按会话的 `client` 做，不信客户端自报。
 * `client` 由 server 的 `SessionRpc.verifySession` 给出，会话生命周期内不可改。
 *
 * 资金写审批（`venue_write`）只认手机批准（ADR-0306 §7，0338-funds-write-approval-phone-only-on-all-shells，SIG-186）：不进本表，
 * 因为端点（答卡）在读到审批之前不知道它是不是资金写；闸在 `ApprovalService.answer` 按审批 `kind` 判，非手机端批准回
 * `phone_required`。拒绝不限端。
 *
 * SIGLA-1830（ADR-0207 / 0217）：委托授权拆两档——`requestAgentGrant`（签发激活 / 续签请求、停用即销毁 key）三端都能发起：
 * 签发只产出要 master 签的 attested 请求，停用只收窄能力，Web / 桌面拿到请求后转成手机待签请求；`manageAgentGrant`（交回签名、
 * 放弃请求）仍只在手机——签与交都在手机上完成，Web / 桌面没有本地签 `approveAgent` 的路径。
 */
export type BotSessionClient = "mobile" | "web" | "desktop";

export type BotCapability =
  | "chat"
  | "confirmProposal"
  | "manageBots"
  | "deleteOwnerData"
  | "requestAgentGrant"
  | "manageAgentGrant"
  | "raisePolicyLimit";

const PHONE_ONLY: ReadonlySet<BotCapability> = new Set(["manageAgentGrant", "raisePolicyLimit"]);

export function sessionCan(client: BotSessionClient, capability: BotCapability): boolean {
  return client === "mobile" || !PHONE_ONLY.has(capability);
}
