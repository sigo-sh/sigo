/**
 * main → 渲染层的深链投递握手：页面还没挂上监听（冷启动加载中、页面重载）时 IPC 会丢，
 * 故先存着，等渲染层报「已订阅」再投。只留最新一条——连点几个链接只该落到最后那个页面。
 */
export class DeepLinkInbox {
  private ready = false;
  private pending: string | null = null;

  private readonly deliver: (route: string) => void;

  constructor(deliver: (route: string) => void) {
    this.deliver = deliver;
  }

  open(route: string): void {
    if (this.ready) this.deliver(route);
    else this.pending = route;
  }

  /** 渲染层挂上了监听（preload 的 `deepLinks.onOpen` 订阅时上报）。 */
  rendererReady(): void {
    this.ready = true;
    if (this.pending === null) return;
    const route = this.pending;
    this.pending = null;
    this.deliver(route);
  }

  /** 主 frame 开始整页导航（重载 / 崩溃重开）：旧页面的监听随之作废。 */
  rendererReset(): void {
    this.ready = false;
  }
}
