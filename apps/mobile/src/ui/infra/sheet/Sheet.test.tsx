// 功能自持原生 sheet 的公共行为（ADR-0233，SIGLA-1908）：经 `ui` 门的 `Sheet` / `useSheet` 驱动，原生库是
// `nativeSheetFake` 替身——验结果恰好一次、无悬挂请求、关闭中接续、叠放保留父状态、让位顺序与观察信号。
// 🔴 这里**不**证明关闭期间已露出区域的点击被接收（原生输入投递），那条只认真实 App 实测。
import {
  act,
  createContext,
  useContext,
  useEffect,
  useState,
  type ComponentType,
  type ReactElement,
  type ReactNode,
} from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  DATA_ONLY_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import {
  ScreenDemandContext,
  useScreenDemand,
} from "../../../platform/navigation/screenDemandContext";
import {
  dismissAllSheets,
  isSheetOpen,
  publishSheetPresence,
  subscribeSheetIdle,
  useIsSheetOccludingScreen,
  withdrawSheetPresence,
} from "../sheet-presence/sheetPresence";
import { nativeSheetFake } from "./nativeSheetFake";
import { Sheet } from "./Sheet";
import { SheetScrollView } from "./SheetScrollView";
import type { SheetController, SheetOutcome } from "./sheetSession";
import { useSheet, useSheetWith } from "./useSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** 宿主探针：把状态 / 回调挂在 props 上供断言。 */
const Probe = "Probe" as unknown as ComponentType<Record<string, unknown>>;

const STATUS_BAR = 47;
const mocks = vi.hoisted(() => ({ notify: vi.fn(), dismissKeyboard: vi.fn() }));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: mocks.dismissKeyboard },
  Platform: { OS: "ios" },
  View: "View",
  Text: "Text",
  ScrollView: "ScrollView",
  Pressable: "Pressable",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: STATUS_BAR, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (d: string | { id: string; message?: string }) =>
      typeof d === "string" ? d : (d.message ?? d.id),
  }),
}));
vi.mock("../../../platform/feedback/feedback", () => ({
  notify: mocks.notify,
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("../../../platform/theme/ThemeScope", () => ({
  ThemeScope: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ background: "#ffffff" }),
}));

beforeEach(() => {
  nativeSheetFake.autoSettle = false;
  mocks.notify.mockReset();
  mocks.dismissKeyboard.mockReset();
});
const roots: ReturnType<typeof createRoot>[] = [];
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  nativeSheetFake.reset();
});

/** 捕获每次 `present()` 的结果，并记录结算次数。 */
function track<T>(promise: Promise<SheetOutcome<T>>) {
  const record: { outcome?: SheetOutcome<T>; settlements: number } = { settlements: 0 };
  void promise.then((outcome) => {
    record.outcome = outcome;
    record.settlements += 1;
  });
  return record;
}

const flush = () => act(async () => Promise.resolve());

function render(element: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(element));
  roots.push(renderer);
  return renderer;
}

function byTestID(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((node) => node.props.testID === testID)[0];
}

let controllers: Record<string, SheetController<string>> = {};

function Owned({ name, children }: { name: string; children?: ReactNode }) {
  const sheet = useSheet<string>();
  useEffect(() => {
    controllers[name] = sheet;
  });
  return (
    <Sheet controller={sheet} testID={name}>
      {children ?? <SheetScrollView testID={`${name}-body`} />}
    </Sheet>
  );
}

beforeEach(() => {
  controllers = {};
});

describe("Sheet —— 请求结果恰好结算一次", () => {
  it("确认后关闭完成才结算 confirmed；body 只在呈现期间挂载", async () => {
    const { container } = render(<Owned name="a" />);
    expect(byTestID(container, "a-body")).toBeUndefined();

    const result = track(controllers.a!.present());
    await flush();
    const native = nativeSheetFake.sheet("a");
    expect(byTestID(container, "a-body")).toBeDefined();

    await act(async () => native.completePresent());
    act(() => controllers.a!.confirm("BTC"));
    await flush();
    expect(native.dismissCalls).toBe(1);
    expect(result.settlements).toBe(0);

    await act(async () => native.completeDismiss());
    expect(result).toEqual({ outcome: { status: "confirmed", value: "BTC" }, settlements: 1 });
    expect(byTestID(container, "a-body")).toBeUndefined();

    act(() => controllers.a!.confirm("ETH"));
    act(() => controllers.a!.cancel());
    await flush();
    expect(result.settlements).toBe(1);
  });

  it("呈现时把输入焦点交给原生，不从 JS 全局关闭键盘", async () => {
    render(<Owned name="form" />);
    mocks.dismissKeyboard.mockClear();
    const record = track(controllers.form!.present());
    await flush();
    expect(mocks.dismissKeyboard).not.toHaveBeenCalled();
    expect(nativeSheetFake.sheet("form").presentCalls).toBe(1);
    act(() => nativeSheetFake.sheet("form").completePresent());
    act(() => controllers.form!.cancel());
    await act(async () => nativeSheetFake.sheet("form").completeDismiss());
    expect(record.outcome).toEqual({ status: "cancelled" });
  });

  it("遮罩 / 下拉 / 返回键关闭 = cancelled", async () => {
    render(<Owned name="a" />);
    const result = track(controllers.a!.present());
    await flush();
    await act(async () => nativeSheetFake.sheet("a").completePresent());
    await act(async () => nativeSheetFake.sheet("a").userDismiss());
    expect(result).toEqual({ outcome: { status: "cancelled" }, settlements: 1 });
  });

  it("已有被接纳的请求时重复 present 明确 declined，不覆盖前一个", async () => {
    render(<Owned name="a" />);
    const first = track(controllers.a!.present());
    const second = track(controllers.a!.present());
    await flush();
    expect(second.outcome).toEqual({ status: "declined" });
    expect(first.settlements).toBe(0);
    expect(nativeSheetFake.sheet("a").presentCalls).toBe(1);

    await act(async () => nativeSheetFake.sheet("a").completePresent());
    act(() => controllers.a!.confirm("first"));
    await act(async () => nativeSheetFake.sheet("a").completeDismiss());
    expect(first.outcome).toEqual({ status: "confirmed", value: "first" });
  });

  it("关闭中再次 present：排队，原生关闭完成后接续呈现，两个请求各结算一次", async () => {
    render(<Owned name="a" />);
    const first = track(controllers.a!.present());
    await flush();
    const native = nativeSheetFake.sheet("a");
    await act(async () => native.completePresent());
    act(() => controllers.a!.cancel());
    const second = track(controllers.a!.present());
    await flush();
    expect(native.presentCalls).toBe(1);

    await act(async () => native.completeDismiss());
    expect(first.outcome).toEqual({ status: "cancelled" });
    expect(native.presentCalls).toBe(2);
    expect(second.settlements).toBe(0);

    await act(async () => native.completePresent());
    act(() => controllers.a!.confirm("next"));
    await act(async () => native.completeDismiss());
    expect(second).toEqual({ outcome: { status: "confirmed", value: "next" }, settlements: 1 });
  });

  it("dismiss() 先落定、didDismiss 事件晚到：不得结算接续的新请求", async () => {
    render(<Owned name="a" />);
    const first = track(controllers.a!.present());
    await flush();
    const native = nativeSheetFake.sheet("a");
    await act(async () => native.completePresent());
    act(() => controllers.a!.confirm("one"));
    const second = track(controllers.a!.present());
    await act(async () => native.resolveDismissOnly());
    expect(first.outcome).toEqual({ status: "confirmed", value: "one" });
    expect(native.presentCalls).toBe(2);

    await act(async () => native.emitDidDismiss()); // 上一次呈现的事件晚到
    expect(second.settlements).toBe(0);
    await act(async () => native.completePresent());
    await act(async () => native.userDismiss());
    expect(second).toEqual({ outcome: { status: "cancelled" }, settlements: 1 });
  });

  it("呈现失败 = failed，之后可再次打开", async () => {
    render(<Owned name="a" />);
    const failure = new Error("present failed");
    const first = track(controllers.a!.present());
    await flush();
    await act(async () => nativeSheetFake.sheet("a").failPresent(failure));
    expect(first.outcome).toEqual({ status: "failed", error: failure });
    expect(isSheetOpen()).toBe(false);

    const retry = track(controllers.a!.present());
    await flush();
    await act(async () => nativeSheetFake.sheet("a").completePresent());
    await act(async () => nativeSheetFake.sheet("a").userDismiss());
    expect(retry.outcome).toEqual({ status: "cancelled" });
  });

  it("呈现动画中取消：呈现完成后再关闭，结算 cancelled", async () => {
    render(<Owned name="a" />);
    const result = track(controllers.a!.present());
    await flush();
    act(() => controllers.a!.cancel());
    expect(nativeSheetFake.sheet("a").dismissCalls).toBe(0);
    await act(async () => nativeSheetFake.sheet("a").completePresent());
    expect(nativeSheetFake.sheet("a").dismissCalls).toBe(1);
    await act(async () => nativeSheetFake.sheet("a").completeDismiss());
    expect(result).toEqual({ outcome: { status: "cancelled" }, settlements: 1 });
  });

  it("所属组件卸载：在场与排队请求都按 cancelled 结算，在场信号撤销", async () => {
    const renderer = render(<Owned name="a" />);
    const active = track(controllers.a!.present());
    await flush();
    await act(async () => nativeSheetFake.sheet("a").completePresent());
    act(() => controllers.a!.cancel());
    const queued = track(controllers.a!.present());
    expect(isSheetOpen()).toBe(true);

    act(() => renderer.render(<></>));
    await flush();
    expect(active.outcome).toEqual({ status: "cancelled" });
    expect(queued.outcome).toEqual({ status: "cancelled" });
    expect(isSheetOpen()).toBe(false);
  });

  it("body 渲染期异常：关闭本 sheet 按 cancelled 结算并提示，不炸所属屏", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    function Broken(): ReactNode {
      throw new Error("boom");
    }
    const { container } = render(
      <>
        <Owned name="a">
          <Broken />
        </Owned>
        <SheetScrollView testID="host-screen" />
      </>,
    );
    const result = track(controllers.a!.present());
    await flush();
    await act(async () => nativeSheetFake.sheet("a").completePresent());
    expect(nativeSheetFake.sheet("a").dismissCalls).toBe(1);
    await act(async () => nativeSheetFake.sheet("a").completeDismiss());
    expect(result.outcome).toEqual({ status: "cancelled" });
    expect(mocks.notify).toHaveBeenCalledWith(
      "This action ran into a problem and was closed",
      "error",
    );
    expect(byTestID(container, "host-screen")).toBeDefined();
  });
});

const FeatureContext = createContext("none");

/** 父表单：输入态在 body 里，子选择器声明在父 body 内（叠放）。 */
function ParentForm() {
  const parent = useSheet<string>();
  const child = useSheet<string>();
  const [coin, setCoin] = useState("BTC");
  const [note, setNote] = useState("");
  useEffect(() => {
    controllers.parent = parent;
    controllers.child = child;
  });
  return (
    <FeatureContext value="trade-scope">
      <Sheet controller={parent} testID="parent">
        <ContextProbe />
        <Probe testID="parent-form" note={note} coin={coin} onNote={setNote} />
        <Sheet controller={child} testID="child">
          <SheetScrollView testID="child-body" />
        </Sheet>
      </Sheet>
      <Probe
        testID="pick"
        onPick={async () => {
          const outcome = await child.present();
          if (outcome.status === "confirmed") setCoin(outcome.value);
        }}
      />
    </FeatureContext>
  );
}

function ContextProbe() {
  return <Probe testID="context-probe" scope={useContext(FeatureContext)} />;
}

describe("Sheet —— 局部 context 与叠放", () => {
  it("body 读得到所属功能的局部 context；子选择器叠放，确认 / 取消后父表单状态保留", async () => {
    const { container } = render(<ParentForm />);
    void controllers.parent!.present();
    await flush();
    await act(async () => nativeSheetFake.sheet("parent").completePresent());
    expect(byTestID(container, "context-probe")?.props.scope).toBe("trade-scope");
    act(() => (byTestID(container, "parent-form")?.props.onNote as (v: string) => void)("keep me"));

    // 选币：子层叠放，父层不被请求关闭
    act(() => void (byTestID(container, "pick")?.props.onPick as () => Promise<void>)());
    await flush();
    const child = nativeSheetFake.sheet("child");
    expect(child.presentCalls).toBe(1);
    expect(nativeSheetFake.sheet("parent").dismissCalls).toBe(0);
    expect(mocks.dismissKeyboard).not.toHaveBeenCalled();
    await act(async () => child.completePresent());
    act(() => controllers.child!.confirm("ETH"));
    await act(async () => child.completeDismiss());
    await flush();

    const form = byTestID(container, "parent-form");
    expect(form?.props.note).toBe("keep me");
    expect(form?.props.coin).toBe("ETH");

    // 取消子层：父值不变
    act(() => void (byTestID(container, "pick")?.props.onPick as () => Promise<void>)());
    await flush();
    await act(async () => child.completePresent());
    await act(async () => child.userDismiss());
    await flush();
    expect(byTestID(container, "parent-form")?.props.coin).toBe("ETH");
    expect(nativeSheetFake.sheet("parent").mounted).toBe(true);
  });

  it("互不相关的 sheet：先请在场者关闭（按 cancelled 结算），收到其原生关闭完成后才呈现", async () => {
    render(
      <>
        <Owned name="a" />
        <Owned name="b" />
      </>,
    );
    const a = track(controllers.a!.present());
    await flush();
    await act(async () => nativeSheetFake.sheet("a").completePresent());

    const b = track(controllers.b!.present());
    await flush();
    expect(nativeSheetFake.sheet("a").dismissCalls).toBe(1);
    expect(nativeSheetFake.sheet("b").presentCalls).toBe(0);

    await act(async () => nativeSheetFake.sheet("a").completeDismiss());
    expect(a.outcome).toEqual({ status: "cancelled" });
    expect(nativeSheetFake.sheet("b").presentCalls).toBe(1);
    expect(b.settlements).toBe(0);
  });

  it("其他发布源在场：请其让位并等它撤销后才呈现", async () => {
    const release = vi.fn();
    publishSheetPresence("other-source", {
      active: true,
      covering: false,
      parentId: null,
      release,
    });
    render(<Owned name="a" />);
    void controllers.a!.present();
    await flush();
    expect(release).toHaveBeenCalledTimes(1);
    expect(nativeSheetFake.sheet("a").presentCalls).toBe(0);
    act(() => withdrawSheetPresence("other-source"));
    await flush();
    expect(nativeSheetFake.sheet("a").presentCalls).toBe(1);
    await act(async () => nativeSheetFake.sheet("a").completePresent());
    await act(async () => nativeSheetFake.sheet("a").userDismiss());
  });
});

describe("Sheet —— 整栈收起（账户切换等离场）", () => {
  it("在场请求关闭完成后按 cancelled 结算；等呈现位与排队接续的请求立即 cancelled，永不呈现", async () => {
    render(
      <>
        <Owned name="a" />
        <Owned name="b" />
      </>,
    );
    const a = track(controllers.a!.present());
    await flush();
    await act(async () => nativeSheetFake.sheet("a").completePresent());
    const b = track(controllers.b!.present()); // 等 a 让位
    await flush();

    act(() => dismissAllSheets());
    await flush();
    expect(b.outcome).toEqual({ status: "cancelled" });
    await act(async () => nativeSheetFake.sheet("a").completeDismiss());
    expect(a).toEqual({ outcome: { status: "cancelled" }, settlements: 1 });
    await flush();
    expect(nativeSheetFake.sheet("b").presentCalls).toBe(0);
    expect(isSheetOpen()).toBe(false);
  });

  it("关闭中排队的接续请求：整栈收起后不再接续呈现", async () => {
    render(<Owned name="a" />);
    const first = track(controllers.a!.present());
    await flush();
    const native = nativeSheetFake.sheet("a");
    await act(async () => native.completePresent());
    act(() => controllers.a!.cancel());
    const queued = track(controllers.a!.present());
    act(() => dismissAllSheets());
    await act(async () => native.completeDismiss());
    expect(first.outcome).toEqual({ status: "cancelled" });
    expect(queued.outcome).toEqual({ status: "cancelled" });
    expect(native.presentCalls).toBe(1);
  });
});

let subjectSheet: ReturnType<typeof useSheetWith<string, void>> | null = null;

function SubjectOwned() {
  const sheet = useSheetWith<string>();
  useEffect(() => {
    subjectSheet = sheet;
  });
  return (
    <Sheet controller={sheet.controller} testID="subject">
      <Probe testID="subject-body" subject={sheet.subject} />
    </Sheet>
  );
}

describe("Sheet —— 带主体的呈现（useSheetWith）", () => {
  it("主体在 body 挂载前已提交；在场时再请求 declined，正在看的内容不被换掉", async () => {
    const { container } = render(<SubjectOwned />);
    const first = track(subjectSheet!.present("req-1"));
    await flush();
    expect(byTestID(container, "subject-body")?.props.subject).toBe("req-1");
    await act(async () => nativeSheetFake.sheet("subject").completePresent());

    const second = track(subjectSheet!.present("req-2"));
    await flush();
    expect(second.outcome).toEqual({ status: "declined" });
    expect(byTestID(container, "subject-body")?.props.subject).toBe("req-1");

    act(() => subjectSheet!.controller.cancel());
    await act(async () => nativeSheetFake.sheet("subject").completeDismiss());
    expect(first.outcome).toEqual({ status: "cancelled" });
  });

  it("关闭中排队的请求：上一张关闭完成、接续呈现时才换成新主体", async () => {
    const { container } = render(<SubjectOwned />);
    void subjectSheet!.present("req-1");
    await flush();
    const native = nativeSheetFake.sheet("subject");
    await act(async () => native.completePresent());
    act(() => subjectSheet!.controller.confirm());
    const next = track(subjectSheet!.present("req-2"));
    await flush();
    expect(byTestID(container, "subject-body")?.props.subject).toBe("req-1");

    await act(async () => native.completeDismiss());
    await flush();
    expect(native.presentCalls).toBe(2);
    expect(byTestID(container, "subject-body")?.props.subject).toBe("req-2");
    await act(async () => native.completePresent());
    await act(async () => native.userDismiss());
    expect(next.outcome).toEqual({ status: "cancelled" });
  });
});

function OcclusionProbe() {
  return <Probe testID="occlusion" occluding={useIsSheetOccludingScreen()} />;
}

describe("Sheet —— 观察信号", () => {
  it("半高不算盖满、按实际位置盖满才算；关闭完成后恢复并只发一次 idle", async () => {
    const idle = vi.fn();
    const unsubscribe = subscribeSheetIdle(idle);
    const { container } = render(
      <>
        <Owned name="a" />
        <OcclusionProbe />
      </>,
    );
    const occluding = () => byTestID(container, "occlusion")?.props.occluding;
    void controllers.a!.present();
    await flush();
    const native = nativeSheetFake.sheet("a");
    expect(isSheetOpen()).toBe(true);

    await act(async () => native.completePresent(420));
    expect(occluding()).toBe(false);
    act(() => native.emitPosition(STATUS_BAR + 10));
    expect(occluding()).toBe(true);
    // 下拉离开顶边即解除（关闭首帧恢复实时）
    act(() => native.emitPosition(STATUS_BAR + 200));
    expect(occluding()).toBe(false);

    act(() => native.emitPosition(STATUS_BAR));
    await act(async () => native.userDismiss());
    expect(occluding()).toBe(false);
    expect(isSheetOpen()).toBe(false);
    expect(idle).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("尺寸档映射到原生 detent：content = auto，large = 盖满", () => {
    function Sized() {
      const content = useSheet();
      const large = useSheet();
      return (
        <>
          <Sheet controller={content} testID="content">
            {null}
          </Sheet>
          <Sheet controller={large} size="large" testID="large">
            {null}
          </Sheet>
        </>
      );
    }
    render(<Sized />);
    expect(nativeSheetFake.sheet("content").detents).toEqual(["auto"]);
    expect(nativeSheetFake.sheet("large").detents).toEqual([1]);
  });
});

describe("Sheet —— body 的屏级需求（SIGLA-1910）", () => {
  function DemandProbe() {
    return <Probe testID="demand" demand={useScreenDemand()} />;
  }
  async function bodyDemand(screen: MarketDataDemand) {
    const renderer = render(
      <ScreenDemandContext value={screen}>
        <Owned name="picker">
          <DemandProbe />
        </Owned>
      </ScreenDemandContext>,
    );
    const presenting = controllers.picker!.present();
    await flush();
    act(() => nativeSheetFake.sheet("picker").completePresent(STATUS_BAR));
    await flush();
    const demand = byTestID(renderer.container, "demand")?.props.demand;
    act(() => controllers.picker!.cancel());
    await act(async () => nativeSheetFake.sheet("picker").completeDismiss());
    await presenting;
    return demand;
  }

  it("所在屏被（这只 sheet）盖满只停屏的展示：body 照常展示 + 数据", async () => {
    expect(await bodyDemand(DATA_ONLY_MARKET_DATA_DEMAND)).toBe(ACTIVE_MARKET_DATA_DEMAND);
  });

  it("所在屏失焦 / App 进后台：body 随屏一起停", async () => {
    expect(await bodyDemand(IDLE_MARKET_DATA_DEMAND)).toBe(IDLE_MARKET_DATA_DEMAND);
  });
});
