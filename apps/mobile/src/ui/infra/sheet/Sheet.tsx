// 功能自持的原生 bottom sheet（ADR-0233，承 SIGLA-1907）——双端 TrueSheet 4.0.1（带关闭吞点击原生 patch，
// `patches/@lodev09__react-native-true-sheet@4.0.1.patch`，证据 `docs/spikes/mobile-true-sheet/2026-11-02-FINDINGS.md`）。
//
// 用法：功能组件 `const sheet = useSheet<T>()`（`./useSheet`），在**同一处**声明 `<Sheet controller={sheet}>…</Sheet>`，
// 触发点 `await sheet.present()` 拿结果。实例、body 与业务状态都归功能——body 就在功能的 React 子树里，
// 局部 context（表单、提交保护、账户 / 市场作用域）天然可达；共享层只汇总观察信号（`sheetPresence`），不存 ReactNode。
//
// 呈现顺序：父 sheet 的 body 里再声明的 `<Sheet>` 叠放其上（父表单 → 子选择器，返回后父状态保留）；
// 互不相关的 sheet 先请当前在场者关闭，按原生关闭完成事件接续呈现。
//
// 原生 detent / 手势跟随系统；双端用本屏型 elevated 实底，和全仓 sheet 同一块不透明底板。
// 半高也不改走系统玻璃：关闭键本身是玻璃圆，再垫一层玻璃会和底板融在一起。
// 不画把手：全仓 sheet 都是单档（`auto` 或满高），用户拖不出别的高度，把手只会暗示一个不存在的操作（HIG：
// grabber 给可调高度的 sheet）。下拉关闭照常。哪天某个 sheet 真做成多档，再单独为它打开。
//
// ⚠️ TrueSheet 的 import 只准出现在本文件（ESLint `TRUE_SHEET_SINGLE_DOOR_BAN`，ADR-0233）：升级 / patch 复核集中在这一处。
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Platform, View, type ColorValue } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLingui } from "@lingui/react/macro";
import {
  TrueSheet,
  type PositionChangeEvent,
  type TrueSheetProps,
} from "@lodev09/react-native-true-sheet";

import { ACTIVE_MARKET_DATA_DEMAND, IDLE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { SheetErrorBoundary } from "../../../platform/errors/SheetErrorBoundary";
import { connectFeedbackSheetGate, notify } from "../../../platform/feedback/feedback";
import {
  ScreenDemandContext,
  useScreenDemand,
} from "../../../platform/navigation/screenDemandContext";
import type { ScreenSurface } from "../../../platform/theme/palette";
import { ThemeScope } from "../../../platform/theme/ThemeScope";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { supportsLiquidGlass } from "../../foundation/liquidGlass";
import { isSheetOpen, subscribeSheetIdle } from "../sheet-presence/sheetPresence";
import { nativeSheetCoversScreen, SHEET_CONTENT_BOTTOM_PX } from "./nativeSheetMetrics";
import {
  SheetHeaderSlot,
  SheetScopeContext,
  SheetScrollableClaims,
  useSheetScope,
} from "./sheetScope";
import { sessionOf, type SheetController } from "./sheetSession";

// 反馈 defer-until-idle 读全部 sheet 的在场信号（feedback 不反向 import ui，免成环）。
connectFeedbackSheetGate({ isSheetOpen, subscribeSheetIdle });

/**
 * 高度档：
 * - `content`（默认，短内容 / 表单 / 短列表）：按内容自适应（原生 `auto`），超高时封顶到容器并由 `SheetScrollView` 内滚；
 * - `large`（长列表 / 搜索）：盖满可用高度，body 用 `SheetFlashList` 虚拟化。
 */
export type SheetSize = "content" | "large";

export interface SheetProps<T> {
  readonly controller: SheetController<T>;
  readonly children: ReactNode;
  readonly size?: SheetSize;
  /** body 的屏型（ADR-0195 决策 3）：分组卡片的设置 / 表单传 `grouped`。 */
  readonly surface?: ScreenSurface;
  /** `false` = 手势关不掉（请求在途、结果还要写回 body 时）。程序化关闭不受影响。默认 `true`。 */
  readonly dismissible?: boolean;
  readonly testID?: string;
}

const CONTENT_DETENTS = ["auto" as const];
const LARGE_DETENTS = [1];
// large 档：原生内容容器（TrueSheet `style` 落在 content view 上）须撑满 sheet，body 的 flex-1 / 虚拟化列表才有高度；
// 不给则子树按内容量 = 0 高（设备实测：列表整块空白）。content 档按内容自适应，不能给 flex。
const LARGE_CONTENT_STYLE = { flex: 1 } as const;
// 顶栏走原生 `header` 槽并浮在内容之上（absolute）：原生侧把它登记为 scrollable 顶边的遮挡元素，iOS 26+ 内容
// 滚到它底下时渐隐模糊（系统 scroll edge effect），与系统 sheet 同一机制。低版本 / Android 无此效果，顶栏改实底。
// absolute 顶栏不计入 `auto` 高度——body 里 `SheetHeader` 原位留同高占位补回（`SHEET_HEADER_HEIGHT_PX`）。
const HEADER_OPTIONS = { position: "absolute" } as const;
const SCROLLABLE_OPTIONS = { topScrollEdgeEffect: "soft" } as const;

export function Sheet<T>({
  controller,
  children,
  size = "content",
  surface = "plain",
  dismissible = true,
  testID,
}: SheetProps<T>) {
  const { t } = useLingui();
  const session = sessionOf(controller);
  const parent = useSheetScope();
  const parentId = parent?.id ?? null;
  const id = useId();
  const sheetRef = useRef<TrueSheet>(null);
  const [scrollables] = useState(() => new SheetScrollableClaims());
  const [headerSlot] = useState(() => new SheetHeaderSlot());
  // 生效 scrollable 变了 ⇒ 换一个新 ref 对象重渲染本组件，TrueSheet（PureComponent）据 props 变化在 didUpdate 里
  // 重新解析原生 scrollable（body 子树按引用跳过）。
  const scrollableRef = useSyncExternalStore(scrollables.subscribe, scrollables.getRef);
  // sheet 是独立可见层：所在屏被「盖满」只停屏的展示（ADR-0148），盖它的正是 sheet 自己，body 必须照常渲染；
  // 屏失焦 / App 进后台（数据需求撤掉）时 body 随屏一起停。
  const screenDemand = useScreenDemand();
  const bodyDemand = screenDemand.data ? ACTIVE_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND;
  const insets = useSafeAreaInsets();
  const colors = useThemeColors({ surface, level: "elevated" });
  const presentation = useSyncExternalStore(
    (listener) => session.subscribe(listener),
    () => session.presentationCount(),
  );

  useEffect(
    () =>
      session.attach({
        id,
        parentId,
        driver: {
          present: async () => {
            const sheet = sheetRef.current;
            if (sheet === null) throw new Error("Sheet native view is not mounted");
            // 焦点交接归原生：全局 dismiss 会抢先清掉父表单焦点，子 sheet 返回后无法恢复键盘。
            await sheet.present();
          },
          dismiss: async () => {
            await sheetRef.current?.dismiss();
          },
        },
      }),
    [session, id, parentId],
  );

  const handlePosition = (event: PositionChangeEvent) => {
    session.nativePosition(nativeSheetCoversScreen(event.nativeEvent.position, insets.top));
  };

  // 渲染期异常：关本 sheet（按取消结算）+ 提示，不炸宿主屏（SIGLA-713 三层之③）。
  const handleBoundaryError = () => {
    controller.cancel();
    notify(t`This action ran into a problem and was closed`, "error");
  };

  const scope = {
    id,
    cancel: controller.cancel,
    claimScrollable: scrollables.claim,
    publishHeader: headerSlot.publish,
  };
  // iOS 26 顶栏透明（渐隐由系统画）；其余平台没有渐隐，实底挡住从底下滚过的内容。
  const headerBackground = supportsLiquidGlass(Platform) ? "transparent" : colors.background;

  return (
    <TrueSheet
      ref={sheetRef}
      testID={testID}
      dismissible={dismissible}
      detents={size === "large" ? LARGE_DETENTS : CONTENT_DETENTS}
      style={size === "large" ? LARGE_CONTENT_STYLE : undefined}
      scrollableRef={scrollableRef as NonNullable<TrueSheetProps["scrollableRef"]>}
      scrollableOptions={SCROLLABLE_OPTIONS}
      header={
        <SheetScopeContext value={scope}>
          <ThemeScope surface={surface} level="elevated">
            <SheetHeaderOutlet slot={headerSlot} background={headerBackground} />
          </ThemeScope>
        </SheetScopeContext>
      }
      headerOptions={HEADER_OPTIONS}
      grabber={false}
      {...(Platform.OS === "android" && { backgroundColor: colors.background })}
      backgroundStyle={{ backgroundColor: colors.background }}
      onDidPresent={() => session.nativeDidPresent()}
      onWillDismiss={() => session.nativeWillDismiss()}
      onDidDismiss={() => session.nativeDidDismiss()}
      onPositionChange={handlePosition}
    >
      <SheetScopeContext value={scope}>
        <ScreenDemandContext value={bodyDemand}>
          <ThemeScope
            surface={surface}
            level="elevated"
            className={size === "large" ? "flex-1" : undefined}
          >
            <SheetErrorBoundary key={presentation} onCaught={handleBoundaryError}>
              <View
                className={size === "large" ? "flex-1" : undefined}
                style={size === "large" ? undefined : { paddingBottom: SHEET_CONTENT_BOTTOM_PX }}
              >
                {children}
              </View>
            </SheetErrorBoundary>
          </ThemeScope>
        </ScreenDemandContext>
      </SheetScopeContext>
    </TrueSheet>
  );
}

/** 原生 `header` 槽里的顶栏出口：只订阅顶栏槽，body 发布新顶栏时只重渲这一小块。 */
function SheetHeaderOutlet({
  slot,
  background,
}: {
  readonly slot: SheetHeaderSlot;
  readonly background: ColorValue;
}) {
  const header = useSyncExternalStore(slot.subscribe, slot.get);
  if (header == null) return null;
  return <View style={{ backgroundColor: background }}>{header}</View>;
}
