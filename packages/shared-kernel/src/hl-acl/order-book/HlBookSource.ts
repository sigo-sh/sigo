import type { HlBookSource, HlBookSourceRequest } from "./HlOrderBook";
import type { HlRawBookSource } from "./HlRawBookSource";
import type { HlRawBook } from "./L2IncrementalBook";

export interface CreateHlBookSourceOptions<Snapshot> {
  readonly rawSource: HlRawBookSource;
  readonly decode: (raw: HlRawBook, request: HlBookSourceRequest) => Snapshot | undefined;
}

/**
 * context只解码自己的entity；实际wire模式和恢复信号由共享raw source提供。
 */
export function createHlBookSource<Snapshot>({
  rawSource,
  decode,
}: CreateHlBookSourceOptions<Snapshot>): HlBookSource<Snapshot> {
  return {
    retain: (request, observer) =>
      rawSource.retain(request, {
        next: (raw, info) => {
          const snapshot = decode(raw, request);
          if (snapshot !== undefined) observer.next(snapshot, info);
        },
        error: observer.error,
        ...(observer.status === undefined ? {} : { status: observer.status }),
      }),
  };
}
