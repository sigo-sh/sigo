// 接管被拒（HTTP 409）时的提示（SIGO-175）：本地 Host 收到 `take` 就接管、紧跟的按键当场写进 core；
// 远程 Host 要等租约，被拒时这次输入没有发出。文案必须说清这一点，不诱导用户重复输入。

/**
 * 输入权刚被别的设备占用的提示。
 *
 * @param takesBeforeArbitration Host 是否在仲裁前就已写进终端（本机 Host 是，远程 Host 不是）。
 */
export function takeoverConflictMessage(takesBeforeArbitration: boolean | undefined): string {
  return takesBeforeArbitration
    ? "输入权刚被别的设备占用了。这次输入已经写进终端，不会再发第二遍；要接着输入，请先在这边重新接管。"
    : "输入权刚被别的设备占用了。这次输入没有发出；要接着输入，请先在这边重新接管。";
}

/** 接管失败的整体提示：409 按上面的规则说清这次输入的去向，其余一律「请重试」。 */
export function takeoverFailureMessage(
  conflict: boolean,
  takesBeforeArbitration: boolean | undefined,
): string {
  return conflict ? takeoverConflictMessage(takesBeforeArbitration) : "没能取得输入权，请重试。";
}
