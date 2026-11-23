import type { HlOrderBookState } from "@sigla/shared-kernel";

import type { SpotL2BookSnapshot } from "../../infrastructure/spotChannels";

type State = HlOrderBookState<SpotL2BookSnapshot>;
interface Source {
  readonly getState: () => State;
}
const snapshots = new WeakMap<Source, { received: State; displayed: State }>();

/** 分组选项按实际内容复用；盘口仍取同一次已发布快照，不再创建调度器。 */
export function readSpotOrderBookDisplay(source: Source): State {
  const received = source.getState();
  const previous = snapshots.get(source);
  if (previous?.received === received) return previous.displayed;
  const options = previous?.displayed.options;
  const stableOptions =
    options &&
    options.length === received.options.length &&
    options.every((option, index) => {
      const next = received.options[index];
      return option.id === next?.id && option.label === next.label;
    });
  const displayed = stableOptions ? { ...received, options } : received;
  snapshots.set(source, { received, displayed });
  return displayed;
}
