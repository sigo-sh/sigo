// TrueSheet 的测试替身（vitest alias `@lodev09/react-native-true-sheet` → 本文件）+ 控制面 `nativeSheetFake`
// （经 `ui/testing` 门给测试用）。真库 import 期就要原生模块，jsdom 下加载不了。
//
// 只模拟 JS 可见的契约：懒挂载 body（`header` 槽排在 body 前一起挂）、`present()` / `dismiss()` Promise、will/did 事件与位置事件。默认
// `autoSettle`：呈现 / 关闭在下一个 microtask 自动完成（消费方接线测试用）；生命周期测试关掉它逐步推进。
// 🔴 本替身**不能**作为「关闭期间已露出区域的点击被接收」的证据——那是原生输入投递问题，只能在真实 App 上测。
import { Component, createElement, type ReactNode } from "react";

interface FakeProps {
  readonly children?: ReactNode;
  readonly header?: ReactNode;
  readonly testID?: string;
  readonly detents?: readonly unknown[];
  readonly onDidPresent?: (event: { nativeEvent: unknown }) => void;
  readonly onWillDismiss?: (event: { nativeEvent: unknown }) => void;
  readonly onDidDismiss?: (event: { nativeEvent: unknown }) => void;
  readonly onPositionChange?: (event: { nativeEvent: { position: number } }) => void;
}

interface Pending {
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

export interface NativeSheetHandle {
  readonly testID: string | undefined;
  readonly detents: readonly unknown[] | undefined;
  /** body 已挂载（呈现请求后到关闭完成前）。 */
  readonly mounted: boolean;
  readonly presentCalls: number;
  readonly dismissCalls: number;
  /** 完成呈现：didPresent + resolve `present()`；`position` 为顶边屏坐标（默认半高）。 */
  readonly completePresent: (position?: number) => void;
  readonly failPresent: (error: unknown) => void;
  /** 完成关闭：didDismiss + 卸载 body + resolve `dismiss()`。 */
  readonly completeDismiss: () => void;
  /** 用户经遮罩 / 下拉 / 返回键关闭：willDismiss → didDismiss。 */
  readonly userDismiss: () => void;
  readonly emitPosition: (position: number) => void;
  /** 只落定 `dismiss()` promise（didDismiss 事件晚到的时序）；卸载 body。 */
  readonly resolveDismissOnly: () => void;
  /** 单发一次 didDismiss 事件（模拟晚到）。 */
  readonly emitDidDismiss: () => void;
}

const HALF_HEIGHT_POSITION = 400;
const mountedSheets = new Set<FakeTrueSheet>();

export const nativeSheetFake = {
  autoSettle: true,
  /** 当前挂载的原生 sheet（按挂载顺序）。 */
  sheets(): NativeSheetHandle[] {
    return [...mountedSheets].map((sheet) => sheet.handle);
  },
  sheet(testID: string): NativeSheetHandle {
    const found = [...mountedSheets].find((sheet) => sheet.props.testID === testID);
    if (found === undefined) throw new Error(`Native sheet ${testID} is not mounted`);
    return found.handle;
  },
  reset(): void {
    nativeSheetFake.autoSettle = true;
  },
};

class FakeTrueSheet extends Component<FakeProps, { mounted: boolean }> {
  override state = { mounted: false };
  private presentCalls = 0;
  private dismissCalls = 0;
  private pendingPresent: Pending | null = null;
  private pendingDismiss: Pending | null = null;

  readonly handle: NativeSheetHandle = {
    get testID() {
      return undefined;
    },
    detents: undefined,
    mounted: false,
    presentCalls: 0,
    dismissCalls: 0,
    completePresent: (position = HALF_HEIGHT_POSITION) => this.completePresent(position),
    failPresent: (error) => this.failPresent(error),
    completeDismiss: () => this.completeDismiss(),
    userDismiss: () => {
      this.props.onWillDismiss?.({ nativeEvent: null });
      this.completeDismiss();
    },
    emitPosition: (position) => this.props.onPositionChange?.({ nativeEvent: { position } }),
    resolveDismissOnly: () => {
      const pending = this.pendingDismiss;
      this.pendingDismiss = null;
      this.setState({ mounted: false });
      pending?.resolve();
    },
    emitDidDismiss: () => this.props.onDidDismiss?.({ nativeEvent: null }),
  };

  constructor(props: FakeProps) {
    super(props);
    Object.defineProperties(this.handle, {
      testID: { get: () => this.props.testID },
      detents: { get: () => this.props.detents },
      mounted: { get: () => this.state.mounted },
      presentCalls: { get: () => this.presentCalls },
      dismissCalls: { get: () => this.dismissCalls },
    });
  }

  override componentDidMount(): void {
    mountedSheets.add(this);
  }

  override componentWillUnmount(): void {
    mountedSheets.delete(this);
  }

  present(): Promise<void> {
    this.presentCalls += 1;
    this.setState({ mounted: true });
    return new Promise((resolve, reject) => {
      this.pendingPresent = { resolve, reject };
      if (nativeSheetFake.autoSettle)
        queueMicrotask(() => this.completePresent(HALF_HEIGHT_POSITION));
    });
  }

  dismiss(): Promise<void> {
    this.dismissCalls += 1;
    if (!this.state.mounted) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.pendingDismiss = { resolve, reject };
      if (nativeSheetFake.autoSettle) queueMicrotask(() => this.completeDismiss());
    });
  }

  private completePresent(position: number): void {
    const pending = this.pendingPresent;
    if (pending === null) return;
    this.pendingPresent = null;
    this.props.onPositionChange?.({ nativeEvent: { position } });
    this.props.onDidPresent?.({ nativeEvent: null });
    pending.resolve();
  }

  private failPresent(error: unknown): void {
    const pending = this.pendingPresent;
    if (pending === null) return;
    this.pendingPresent = null;
    this.setState({ mounted: false });
    pending.reject(error);
  }

  private completeDismiss(): void {
    if (!this.state.mounted) return;
    this.props.onDidDismiss?.({ nativeEvent: null });
    this.setState({ mounted: false });
    const pending = this.pendingDismiss;
    this.pendingDismiss = null;
    pending?.resolve();
  }

  override render(): ReactNode {
    return createElement(
      "TrueSheet",
      { testID: this.props.testID, detents: this.props.detents },
      this.state.mounted ? this.props.header : null,
      this.state.mounted ? this.props.children : null,
    );
  }
}

export { FakeTrueSheet as TrueSheet };
