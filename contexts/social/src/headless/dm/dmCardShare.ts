// 分享卡片的壳层交接的订阅 hook（SIGLA-2145）；内存 store 与动作在 application/dm/dmCardShareStore.ts（React-free，进 `/shell` 门）。
import { useSyncExternalStore } from "react";

import {
  dmCardShareState,
  pendingDmCardForGroup,
  pendingDmCardForPeer,
  subscribeDmCardShare,
  type DmCardShareState,
} from "../../application/dm/dmCardShareStore";
import type { DmCardInput } from "../../domain/dm/dmCard";

export {
  closeDmCardShare,
  dropDmCardForGroup,
  dropDmCardForPeer,
  openDmCardShare,
  queueDmCardForGroup,
  queueDmCardForPeer,
  takeDmCardForGroup,
  takeDmCardForPeer,
} from "../../application/dm/dmCardShareStore";
export type { DmCardShareState } from "../../application/dm/dmCardShareStore";

export function useDmCardShareState(): DmCardShareState {
  return useSyncExternalStore(subscribeDmCardShare, dmCardShareState, dmCardShareState);
}

/** 某个 peer 是否有待发卡片（私信页就绪时取走）。 */
export function usePendingDmCardForPeer(peerId: string): DmCardInput | null {
  return useSyncExternalStore(
    subscribeDmCardShare,
    () => pendingDmCardForPeer(peerId),
    () => null,
  );
}

/** 某个群是否有待发卡片（群页就绪时取走）。 */
export function usePendingDmCardForGroup(groupId: string): DmCardInput | null {
  return useSyncExternalStore(
    subscribeDmCardShare,
    () => pendingDmCardForGroup(groupId),
    () => null,
  );
}
