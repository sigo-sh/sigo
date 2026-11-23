// Add-account 子流程完成后的落点（SIGLA-1567）：默认收起整条流程回到栈底（新账户已是活跃账户，回主页即以新身份呈现；
// 账户列表已是 sheet，不再有可回的列表页，ADR-0286 §3-1 2026-11-20），与 NewAccountScreen 一致；
// onboarding / Backup & recovery 等入口传 `returnTo=previous`，保留原 back() 语义。
export function leaveAfterAccountFlow(
  router: { back: () => void; dismissAll: () => void },
  returnTo?: string,
): void {
  if (returnTo === "previous") router.back();
  else router.dismissAll();
}
