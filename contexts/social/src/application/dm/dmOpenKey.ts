/** 私信开会话（`dm.http.open`）的 queryKey：壳在对端状态变化时据此作废。 */
export function dmOpenKey(userId: string | null, peerId: string) {
  return ["dm-open", userId, peerId] as const;
}
