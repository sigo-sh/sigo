import {
  TrueSheet,
  type PositionChangeEvent,
  type TrueSheetProps,
} from "@lodev09/react-native-true-sheet";
// 功能自持的原生 bottom sheet（双端 TrueSheet 4.0.1）。
//
// 用法：功能组件 `const sheet = useSheet<T>()`，在同一处声明 `<Sheet controller={sheet}>…</Sheet>`，
// 触发点 `await sheet.present()` 拿结果。实例、body 与业务状态都归功能——body 就在功能的 React 子树里。
// 呈现顺序：父 sheet 的 body 里再声明的 `<Sheet>` 叠放其上；互不相关的 sheet 先请当前在场者关闭，
// 按原生关闭完成事件接续呈现。
//
// 不画把手：全仓 sheet 都是单档（auto 或满高）。
// TrueSheet 的 import 只准出现在本文件（单一底座出口）。
import {
  Component,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Platform, View, type ColorValue } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useThemeColors } from "../../../platform/theme/useThemeColors.ts";
import { supportsLiquidGlass } from "../../foundation/liquidGlass.ts";
import { nativeSheetCoversScreen, SHEET_CONTENT_BOTTOM_PX } from "./nativeSheetMetrics.ts";
import {
  SheetHeaderSlot,
  SheetScopeContext,
  SheetScrollableClaims,
  useSheetScope,
} from "./sheetScope.ts";
import { sessionOf, type SheetController } from "./sheetSession.ts";

/** 高度档：`content` = 按内容自适应；`large` = 盖满可用高度，body 用列表。 */
export type SheetSize = "content" | "large";
export type SheetSurface = "plain" | "grouped";

export interface SheetProps<T> {
  readonly controller: SheetController<T>;
  readonly children: ReactNode;
  readonly size?: SheetSize;
  /** body 的屏型；Sigo 当前只有单一深色 / 浅色背景，保留字段对齐 Berth API。 */
  readonly surface?: SheetSurface;
  readonly dismissible?: boolean;
  readonly testID?: string;
}

const CONTENT_DETENTS = ["auto" as const];
const LARGE_DETENTS = [1];
const LARGE_CONTENT_STYLE = { flex: 1 } as const;
const HEADER_OPTIONS = { position: "absolute" } as const;
const SCROLLABLE_OPTIONS = { topScrollEdgeEffect: "soft" } as const;

export function Sheet<T>({
  controller,
  children,
  size = "content",
  dismissible = true,
  testID,
}: SheetProps<T>) {
  const session = sessionOf(controller);
  const parent = useSheetScope();
  const parentId = parent?.id ?? null;
  const id = useId();
  const sheetRef = useRef<TrueSheet>(null);
  const [scrollables] = useState(() => new SheetScrollableClaims());
  const [headerSlot] = useState(() => new SheetHeaderSlot());
  const scrollableRef = useSyncExternalStore(scrollables.subscribe, scrollables.getRef);
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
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

  const handleBoundaryError = () => {
    controller.cancel();
  };

  const scope = {
    id,
    cancel: controller.cancel,
    claimScrollable: scrollables.claim,
    publishHeader: headerSlot.publish,
  };
  const headerBackground = supportsLiquidGlass(Platform) ? "transparent" : colors.surfaceCanvas;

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
          <SheetHeaderOutlet slot={headerSlot} background={headerBackground} />
        </SheetScopeContext>
      }
      headerOptions={HEADER_OPTIONS}
      grabber={false}
      {...(Platform.OS === "android" && { backgroundColor: colors.surfaceCanvas })}
      backgroundStyle={{ backgroundColor: colors.surfaceCanvas }}
      onDidPresent={() => session.nativeDidPresent()}
      onWillDismiss={() => session.nativeWillDismiss()}
      onDidDismiss={() => session.nativeDidDismiss()}
      onPositionChange={handlePosition}
    >
      <SheetScopeContext value={scope}>
        <SheetBodyBoundary key={presentation} onCaught={handleBoundaryError}>
          <View
            className={size === "large" ? "flex-1 bg-surface-canvas" : "bg-surface-canvas"}
            style={size === "large" ? undefined : { paddingBottom: SHEET_CONTENT_BOTTOM_PX }}
          >
            {children}
          </View>
        </SheetBodyBoundary>
      </SheetScopeContext>
    </TrueSheet>
  );
}

/** 渲染期异常：关本 sheet（按取消结算），不炸宿主屏。 */
class SheetBodyBoundary extends Component<
  { readonly children: ReactNode; readonly onCaught: () => void },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(): void {
    this.props.onCaught();
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/** 原生 header 槽里的顶栏出口：只订阅顶栏槽。 */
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
