import type {
  HlBookSource,
  HlBookSourceObserver,
  HlBookSourceRequest,
} from "../hl-acl/order-book/HlOrderBook";

export interface FakeHlBookRetention<Snapshot> {
  readonly request: HlBookSourceRequest;
  readonly observer: HlBookSourceObserver<Snapshot>;
  released: boolean;
}

/** 确定性 HL L2 adapter：通过 retain 序号推帧/报错，专测 Module Interface 的 generation 语义。 */
export class FakeHlBookSource<Snapshot> implements HlBookSource<Snapshot> {
  readonly retained: Array<FakeHlBookRetention<Snapshot>> = [];
  readonly lifecycle: string[] = [];
  throwNext: Error | undefined;

  retain(request: HlBookSourceRequest, observer: HlBookSourceObserver<Snapshot>): () => void {
    if (this.throwNext !== undefined) {
      const error = this.throwNext;
      this.throwNext = undefined;
      throw error;
    }
    const retained: FakeHlBookRetention<Snapshot> = { request, observer, released: false };
    this.retained.push(retained);
    this.lifecycle.push(`retain:${request.grouping.id}`);
    return () => {
      if (retained.released) return;
      retained.released = true;
      this.lifecycle.push(`release:${request.grouping.id}`);
    };
  }

  emit(index: number, snapshot: Snapshot): void {
    this.retained[index]?.observer.next(snapshot);
  }

  fail(index: number, error: unknown): void {
    this.retained[index]?.observer.error(error);
  }
}
