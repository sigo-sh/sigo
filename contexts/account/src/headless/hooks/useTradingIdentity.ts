import { useMemo, useSyncExternalStore } from "react";

import { TradingIdentity } from "../../application/TradingIdentity";
import { useAccountContext } from "../providers/accountContext";

/** 生命周期资源按会话稳定；接收层代次在 React 发布暂停期间仍同步推进。 */
export function useTradingIdentity(): { readonly isCurrent: () => boolean } {
  const { session } = useAccountContext();
  const source = useMemo(() => new TradingIdentity(session), [session]);
  const revision = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
  return useMemo(
    () => ({ isCurrent: () => source.getSnapshot() === revision }),
    [source, revision],
  );
}
