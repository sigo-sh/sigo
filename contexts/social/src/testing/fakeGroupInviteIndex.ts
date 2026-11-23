// `@sigla/social/testing`：邀请 token → 群 ID 全局索引（`GroupInviteIndex`）的内存实现（SIG-32）。
// 语义照 D1 版：同一 token 首写为准（`ON CONFLICT DO NOTHING`）。
import type { GroupInviteIndex } from "../application/group/access/groupInviteService";

export interface FakeGroupInviteIndex {
  readonly index: GroupInviteIndex;
  /** token → 群 ID；测试可直接摆数据。 */
  readonly entries: Map<string, string>;
}

export function createFakeGroupInviteIndex(): FakeGroupInviteIndex {
  const entries = new Map<string, string>();
  return {
    entries,
    index: {
      record(token, groupId) {
        if (!entries.has(token)) entries.set(token, groupId);
        return Promise.resolve();
      },
      groupIdOf: (token) => Promise.resolve(entries.get(token) ?? null),
    },
  };
}
