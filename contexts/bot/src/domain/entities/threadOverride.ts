/**
 * 一条线程消息的编辑 / 撤回覆写（SIG-256）：消息本体仍在 Think session，这里只按 message id 落差量。
 * `body` = 编辑后的纯文字（撤回后为 null）；`editedAt` / `removedAt` 至多一个时刻表达当前状态（可先编辑后撤回，
 * 保留 editedAt 作历史，正文已清空）。
 */
export interface ThreadOverrideRecord {
  readonly messageId: string;
  readonly body: string | null;
  readonly editedAt: string | null;
  readonly removedAt: string | null;
}
