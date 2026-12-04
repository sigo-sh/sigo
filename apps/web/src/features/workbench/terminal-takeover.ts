// 接管被拒（HTTP 409）时的提示（SIGO-175）：本地 Host 收到 `take` 就接管、紧跟的按键当场写进 core；
// 远程 Host 要等租约，被拒时这次输入没有发出。文案必须说清这一点，不诱导用户重复输入。

/**
 * 输入权刚被别的设备占用的提示。
 *
 * @param takesBeforeArbitration Host 是否在仲裁前就已写进终端（本机 Host 是，远程 Host 不是）。
 */
export function takeoverConflictMessage(takesBeforeArbitration: boolean | undefined): string {
  return takesBeforeArbitration
    ? "Another device just took control. This input was already written to the terminal and will not be sent again; type here to take control back."
    : "Another device just took control. This input was not sent; type here to take control back.";
}

/** Overall takeover failure notice: 409 explains whether input was sent; other failures ask to retry. */
export function takeoverFailureMessage(
  conflict: boolean,
  takesBeforeArbitration: boolean | undefined,
): string {
  return conflict
    ? takeoverConflictMessage(takesBeforeArbitration)
    : "Could not take control. Please try again.";
}
