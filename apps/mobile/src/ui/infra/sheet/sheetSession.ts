// 功能自持 sheet 的请求生命周期——React-free，原生 sheet 经 SheetDriver 注入。
//
// 一个 SheetController 对应一只功能内声明的 <Sheet>；每次 present() 是一个请求，结果恰好结算一次：
//   · confirmed：功能调 confirm(value)；cancelled：取消键 / 遮罩 / 下拉 / 返回键 / 让位 / 卸载；
//   · failed：原生呈现抛错；declined：本 sheet 已有被接纳的请求在跑，新请求被明确谢绝。
// 结算时机 = 原生关闭完成（didDismiss 或 dismiss() 落定）：调用方在结果里接下一张 sheet 时，当前这张已真正离场。
// 关闭中再次 present() 排队，等原生关闭完成后接续呈现。
import {
  acquirePresentationSlot,
  reportSheetPresence,
  type PresentationSlot,
} from "../sheet-presence/sheetPresence.ts";

export type SheetOutcome<T> =
  | { readonly status: "confirmed"; readonly value: T }
  | { readonly status: "cancelled" }
  | { readonly status: "failed"; readonly error: unknown }
  | { readonly status: "declined" };

export interface SheetController<T> {
  /** 呈现并返回本次请求的结果；永不 reject。 */
  readonly present: () => Promise<SheetOutcome<T>>;
  /** 以 value 确认本次请求并关闭（结果在关闭完成后结算）。无在场请求时无操作。 */
  readonly confirm: (value: T) => void;
  /** 取消本次请求并关闭。无在场请求时无操作。 */
  readonly cancel: () => void;
}

/** 原生 sheet 的最小驱动面（生产 = TrueSheet 实例）。 */
export interface SheetDriver {
  readonly present: () => Promise<void>;
  readonly dismiss: () => Promise<void>;
}

type Phase = "idle" | "waiting" | "presenting" | "presented" | "dismissing";
type Decision<T> =
  | { readonly status: "confirmed"; readonly value: T }
  | { readonly status: "cancelled" };

interface Request<T> {
  readonly resolve: (outcome: SheetOutcome<T>) => void;
  readonly prepare: (() => void) | undefined;
  settled: boolean;
}

interface Binding {
  readonly id: string;
  readonly parentId: string | null;
  readonly driver: SheetDriver;
}

const CANCELLED = { status: "cancelled" } as const;

const sessions = new WeakMap<object, SheetSession<never>>();

/** 控制器 → 会话（只给 `<Sheet>` 用，不进 ui 入口）。 */
export function sessionOf<T>(controller: SheetController<T>): SheetSession<T> {
  const session = sessions.get(controller);
  if (session === undefined) throw new Error("Sheet controller must come from useSheet()");
  return session as unknown as SheetSession<T>;
}

export class SheetSession<T> {
  private phase: Phase = "idle";
  private binding: Binding | null = null;
  private active: Request<T> | null = null;
  private queued: Request<T> | null = null;
  private decision: Decision<T> | null = null;
  private slot: PresentationSlot | null = null;
  private covering = false;
  private dismissEventSeen = false;
  /** 已由 dismiss() 落定结算、其 didDismiss 事件尚未到达的次数（到达即吞掉）。 */
  private staleDismissEvents = 0;
  /** 每次呈现 +1：`<Sheet>` 用作错误边界的 key，崩过的 body 下次打开重新挂载。 */
  private presentations = 0;
  private readonly listeners = new Set<() => void>();

  readonly controller: SheetController<T> = {
    present: () => this.request(undefined),
    confirm: (value) => this.decide({ status: "confirmed", value }),
    cancel: () => this.decide(CANCELLED),
  };

  constructor() {
    sessions.set(this.controller, this as unknown as SheetSession<never>);
  }

  /** `<Sheet>` 挂载时绑定原生驱动与叠放父层；返回解绑（卸载 = 结算未决请求为取消）。 */
  attach(binding: Binding): () => void {
    this.binding = binding;
    return () => {
      if (this.binding !== binding) return;
      this.teardown();
      this.binding = null;
    };
  }

  presentationCount(): number {
    return this.presentations;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 带开场准备的请求；`prepare` 只在本请求被接纳并轮到它呈现时调用一次。 */
  request(prepare: (() => void) | undefined): Promise<SheetOutcome<T>> {
    return new Promise((resolve) => {
      const request: Request<T> = { resolve, prepare, settled: false };
      if (this.binding === null) {
        this.settle(request, { status: "failed", error: new Error("Sheet is not mounted") });
        return;
      }
      if (this.active === null) {
        this.active = request;
        void this.start();
        return;
      }
      const leaving = this.phase === "dismissing" || this.decision !== null;
      if (leaving && this.queued === null) {
        this.queued = request;
        return;
      }
      this.settle(request, { status: "declined" });
    });
  }

  private async start(): Promise<void> {
    const binding = this.binding;
    const request = this.active;
    if (binding === null || request === null) return;
    this.decision = null;
    request.prepare?.();
    this.setPhase("waiting");
    const slot = acquirePresentationSlot(binding.id, binding.parentId, this.release);
    this.slot = slot;
    await slot.ready;
    if (this.slot !== slot) return;
    this.slot = null;
    this.presentations += 1;
    this.setPhase("presenting");
    try {
      await binding.driver.present();
    } catch (error) {
      if (this.active === request) this.finish({ status: "failed", error });
      return;
    }
    if (this.active === request && this.phase === "presenting") this.nativeDidPresent();
  }

  private decide(decision: Decision<T>): void {
    if (this.active === null || this.decision !== null) return;
    this.decision = decision;
    switch (this.phase) {
      case "waiting":
        this.slot?.abort();
        this.slot = null;
        this.finish(decision);
        return;
      case "presented":
        this.beginDismiss();
        return;
      default:
        return;
    }
  }

  private beginDismiss(): void {
    const binding = this.binding;
    const request = this.active;
    if (binding === null || request === null) return;
    this.setPhase("dismissing");
    this.dismissEventSeen = false;
    const done = () => {
      if (this.active !== request) return;
      if (!this.dismissEventSeen) this.staleDismissEvents += 1;
      this.finish(this.decision ?? CANCELLED);
    };
    binding.driver.dismiss().then(done, done);
  }

  /** 让位：互不相关的 sheet 要呈现 / 整栈收起，本 sheet 按取消关闭。 */
  private release = () => {
    const queued = this.queued;
    this.queued = null;
    if (queued !== null) this.settle(queued, CANCELLED);
    this.decide(CANCELLED);
  };

  nativeDidPresent(): void {
    if (this.phase !== "presenting") return;
    this.setPhase("presented");
    if (this.decision !== null) this.beginDismiss();
  }

  nativeWillDismiss(): void {
    if (this.phase === "presented" || this.phase === "presenting") {
      this.dismissEventSeen = false;
      this.setPhase("dismissing");
    }
  }

  nativeDidDismiss(): void {
    if (this.staleDismissEvents > 0) {
      this.staleDismissEvents -= 1;
      return;
    }
    this.dismissEventSeen = true;
    if (this.active === null) return;
    if (this.phase !== "presented" && this.phase !== "dismissing") return;
    this.finish(this.decision ?? CANCELLED);
  }

  nativePosition(covering: boolean): void {
    if (covering === this.covering) return;
    this.covering = covering;
    this.publish();
  }

  private finish(outcome: SheetOutcome<T>): void {
    const request = this.active;
    this.active = null;
    this.decision = null;
    this.covering = false;
    this.setPhase("idle");
    if (request !== null) this.settle(request, outcome);
    const next = this.queued;
    this.queued = null;
    if (next !== null && this.binding !== null) {
      this.active = next;
      void this.start();
    } else if (next !== null) {
      this.settle(next, CANCELLED);
    }
  }

  private teardown(): void {
    this.slot?.abort();
    this.slot = null;
    const decision = this.decision ?? CANCELLED;
    const request = this.active;
    const queued = this.queued;
    this.active = null;
    this.queued = null;
    this.decision = null;
    this.covering = false;
    this.setPhase("idle");
    if (request !== null) this.settle(request, decision);
    if (queued !== null) this.settle(queued, CANCELLED);
  }

  private settle(request: Request<T>, outcome: SheetOutcome<T>): void {
    if (request.settled) return;
    request.settled = true;
    request.resolve(outcome);
  }

  private setPhase(phase: Phase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    this.publish();
    this.listeners.forEach((listener) => listener());
  }

  private publish(): void {
    const binding = this.binding;
    if (binding === null) return;
    const active =
      this.phase === "presenting" || this.phase === "presented" || this.phase === "dismissing";
    reportSheetPresence(binding.id, {
      active,
      covering: active && this.covering,
      parentId: binding.parentId,
      release: this.release,
    });
  }
}
