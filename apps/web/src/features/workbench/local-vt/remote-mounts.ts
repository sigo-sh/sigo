// 远程电脑的挂载策略（ADR-0028「挂载策略」，SIGO-293）：本机终端全部常挂；经中继的电脑带宽有限，按这里决定
// 哪些终端挂着数据流——
// - 正在看的终端一直挂；
// - 当前 Space 的终端全挂；
// - 另按最近访问（看过的先后）保留 `recent` 个（默认 8）；
// - 每台电脑总流量上限 `budget`（默认 2 MB/s，1 秒滑动窗口）：超出时在「最近访问」多挂的终端里先断最久没看的
//   （正在看的与当前 Space 的保证常挂；没有流量的断了也不省带宽，不断）；断掉的终端在再次被看之前不自动挂回。
// 一台电脑一份策略。授权仍由 Companion 按设备身份执行（数据通道的 observe 证明、撤权即结束）；这里只决定挂不挂。
// React-free：窗格连接按终端地址领一份 lease，挂载变化经回调通知。

export const REMOTE_RECENT_MOUNTS = 8;
export const REMOTE_BUDGET_BYTES_PER_SECOND: number = 2 * 1024 * 1024;
const WINDOW_MS = 1000;

export interface RemoteMountLease {
  /** 此刻该不该挂数据流。 */
  readonly mounted: boolean;
  /** 用户看了它（窗格成为前台可见、点到它）：算最近访问，流量断过的也挂回。 */
  viewed(): void;
  /** 窗格是否正在显示；变为可见同时算看了它。 */
  setVisible(visible: boolean): void;
  /** 这个终端刚收到的输出字节（数据通道 worker 定时报告）。 */
  traffic(bytes: number): void;
  release(): void;
}

export interface RemoteMountSnapshot {
  readonly mounted: readonly string[];
  /** 因流量超出断掉、等再次被看的终端。 */
  readonly throttled: readonly string[];
  /** 第一屏已在本地的终端。 */
  readonly ready: readonly string[];
  /** 当前 1 秒窗口内的总字节数。 */
  readonly bytesPerSecond: number;
}

interface Entry {
  readonly leases: Set<Lease>;
  mounted: boolean;
}

interface Lease {
  readonly address: string;
  readonly onChange: (mounted: boolean) => void;
  /** 用户点了它、正等它就绪：按窗格尺寸先接管，程序按新尺寸重画完再算就绪（切过去后不再 reflow 出空白）。 */
  readonly onPrepare?: () => void;
  visible: boolean;
}

export class RemoteMountPolicy {
  readonly #recent: number;
  readonly #budget: number;
  readonly #now: () => number;
  readonly #entries = new Map<string, Entry>();
  #space: ReadonlySet<string> = new Set();
  readonly #spaces = new Map<string, ReadonlySet<string>>();
  /** 看过的先后：值越大越近。 */
  readonly #viewed = new Map<string, number>();
  #sequence = 0;
  readonly #throttled = new Set<string>();
  #samples: { at: number; address: string; bytes: number }[] = [];
  readonly #ready = new Set<string>();
  readonly #waiters = new Set<{
    readonly addresses: readonly string[];
    readonly resolve: (ready: boolean) => void;
  }>();

  constructor(options: { recent?: number; budget?: number; now?: () => number } = {}) {
    this.#recent = options.recent ?? REMOTE_RECENT_MOUNTS;
    this.#budget = options.budget ?? REMOTE_BUDGET_BYTES_PER_SECOND;
    this.#now = options.now ?? (() => performance.now());
  }

  /** 一个窗格连接领一份：同一终端多个窗格共用一份挂载判断。 */
  lease(
    address: string,
    onChange: (mounted: boolean) => void,
    onPrepare?: () => void,
  ): RemoteMountLease {
    const lease: Lease = { address, onChange, ...(onPrepare && { onPrepare }), visible: false };
    let entry = this.#entries.get(address);
    if (!entry) {
      entry = { leases: new Set(), mounted: false };
      this.#entries.set(address, entry);
    }
    entry.leases.add(lease);
    entry.mounted = this.#wanted(address);
    const mounted = () => this.#entries.get(address)?.mounted ?? false;
    return {
      get mounted() {
        return mounted();
      },
      viewed: () => this.visit(address),
      setVisible: (visible) => {
        if (lease.visible === visible) return;
        lease.visible = visible;
        if (visible) this.visit(address);
        else this.#settle();
      },
      traffic: (bytes) => this.#traffic(address, bytes),
      release: () => {
        const current = this.#entries.get(address);
        if (!current?.leases.delete(lease)) return;
        if (!current.leases.size) this.#entries.delete(address);
        this.#settle();
      },
    };
  }

  /**
   * 当前 Space 里的终端（`group` 区分同一台电脑上的不同 core，各自的当前 Space 都算）。
   */
  setSpace(addresses: ReadonlySet<string>, group = ""): void {
    if (addresses.size) this.#spaces.set(group, addresses);
    else this.#spaces.delete(group);
    const space = new Set<string>();
    for (const set of this.#spaces.values()) for (const address of set) space.add(address);
    this.#space = space;
    this.#settle();
  }

  /** 看了这个终端（也用于切换前先挂上未挂载的目标）。 */
  visit(address: string): void {
    this.#viewed.set(address, ++this.#sequence);
    this.#throttled.delete(address);
    this.#settle();
  }

  /** 某终端的第一屏完整画面是否已在本地（挂上并收齐重放；卸下或断线后不算）。 */
  screenReady(address: string, ready: boolean): void {
    if (ready) this.#ready.add(address);
    else this.#ready.delete(address);
    if (!ready) return;
    for (const waiter of this.#waiters)
      if (waiter.addresses.every((item) => this.#ready.has(item))) {
        this.#waiters.delete(waiter);
        waiter.resolve(true);
      }
  }

  isReady(address: string): boolean {
    return this.#ready.has(address);
  }

  /**
   * 切到这些终端前等第一屏（全系统唯一的等待）：先算看了它们（未挂载的随即挂上）、请窗格准备（按窗格尺寸接管），
   * 全部收齐时兑现 true；
   * `signal` 中止（用户又点了别处）时兑现 false。
   */
  whenReady(addresses: readonly string[], signal: AbortSignal): Promise<boolean> {
    for (const address of addresses) {
      this.visit(address);
      for (const lease of this.#entries.get(address)?.leases ?? []) lease.onPrepare?.();
    }
    if (addresses.every((address) => this.#ready.has(address))) return Promise.resolve(true);
    if (signal.aborted) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const waiter = { addresses, resolve };
      this.#waiters.add(waiter);
      signal.addEventListener(
        "abort",
        () => {
          if (this.#waiters.delete(waiter)) resolve(false);
        },
        { once: true },
      );
    });
  }

  snapshot(): RemoteMountSnapshot {
    this.#prune();
    return {
      mounted: [...this.#entries].filter(([, entry]) => entry.mounted).map(([address]) => address),
      throttled: [...this.#throttled],
      ready: [...this.#ready],
      bytesPerSecond: this.#samples.reduce((total, sample) => total + sample.bytes, 0),
    };
  }

  #visible(address: string): boolean {
    const entry = this.#entries.get(address);
    return !!entry && [...entry.leases].some((lease) => lease.visible);
  }

  /** 按最近访问排在前 `recent` 个里的终端（只算还有窗格的）。 */
  #recentSet(): Set<string> {
    const ranked = [...this.#viewed]
      .filter(([address]) => this.#entries.has(address))
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, this.#recent);
    return new Set(ranked.map(([address]) => address));
  }

  #wanted(address: string, recent = this.#recentSet()): boolean {
    if (this.#visible(address)) return true;
    if (this.#throttled.has(address)) return false;
    return this.#space.has(address) || recent.has(address);
  }

  #settle() {
    const recent = this.#recentSet();
    const changed: Entry[] = [];
    for (const [address, entry] of this.#entries) {
      const mounted = this.#wanted(address, recent);
      if (mounted === entry.mounted) continue;
      entry.mounted = mounted;
      changed.push(entry);
    }
    for (const entry of changed) for (const lease of entry.leases) lease.onChange(entry.mounted);
  }

  #prune() {
    const since = this.#now() - WINDOW_MS;
    if (this.#samples.some((sample) => sample.at <= since))
      this.#samples = this.#samples.filter((sample) => sample.at > since);
  }

  #traffic(address: string, bytes: number) {
    if (bytes <= 0 || !this.#entries.get(address)?.mounted) return;
    this.#samples.push({ at: this.#now(), address, bytes });
    this.#prune();
    let total = this.#samples.reduce((sum, sample) => sum + sample.bytes, 0);
    if (total <= this.#budget) return;
    // 超出：在「最近访问」多挂的那几个里按最久没看的先断（正在看的、当前 Space 的保证常挂，不断）；只断确实有流量的，
    // 断一个就把它的流量从窗口里去掉，直到不超出。
    const contributing = new Set(this.#samples.map((sample) => sample.address));
    const candidates = [...this.#entries]
      .filter(
        ([candidate, entry]) =>
          entry.mounted &&
          contributing.has(candidate) &&
          !this.#visible(candidate) &&
          !this.#space.has(candidate),
      )
      .map(([candidate]) => candidate)
      .toSorted((a, b) => (this.#viewed.get(a) ?? 0) - (this.#viewed.get(b) ?? 0));
    for (const candidate of candidates) {
      if (total <= this.#budget) break;
      this.#throttled.add(candidate);
      this.#samples = this.#samples.filter((sample) => sample.address !== candidate);
      total = this.#samples.reduce((sum, sample) => sum + sample.bytes, 0);
    }
    this.#settle();
  }
}

/** 策略里一个终端的键：同一台电脑上不同 core 的终端地址可能相同。 */
export function remoteMountKey(coreId: string, address: string): string {
  return `${coreId}\u0000${address}`;
}

const policies = new Map<string, RemoteMountPolicy>();
/** 验收埋点（只在开发服务器与测试构建里）：e2e 按电脑读挂载与流量状态。 */
const snapshots: Record<string, () => RemoteMountSnapshot> = {};

/** 某台远程电脑的挂载策略（按电脑共用一份）。 */
export function remoteMountPolicy(environmentId: string): RemoteMountPolicy {
  let policy = policies.get(environmentId);
  if (!policy) {
    const created = new RemoteMountPolicy();
    policies.set(environmentId, created);
    policy = created;
    if (import.meta.env.DEV || import.meta.env.VITE_SIGO_TEST_HOOKS === "1") {
      snapshots[environmentId] = () => created.snapshot();
      Reflect.set(globalThis, "sigoRemoteMounts", snapshots);
    }
  }
  return policy;
}
