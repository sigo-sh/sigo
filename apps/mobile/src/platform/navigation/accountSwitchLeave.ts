// 账户 sheet 切换成功会自己回 Chats。本人页 / 交易员本人态等「切账户即离开」若再 `router.back()`，
// 会在回首页之后再弹一层。切换命令发出前压住，失败或「已是当前账户」立刻放开；成功则等回首页的导航提交后再放开。

let suppressed = false;

export function suppressAccountScopedLeave(): void {
  suppressed = true;
}

export function releaseAccountScopedLeave(): void {
  suppressed = false;
}

export function isAccountScopedLeaveSuppressed(): boolean {
  return suppressed;
}
