// 币种详情 sheet（SIGLA-2082，稿 mobile-search-sheet-chart）：从全局搜索点市场打开的全屏原生 sheet，body 复用
// `ChartScreen`（内容一项不改，只换外壳，见 `ChartPresentation`）。持有者 = 打开它的屏（统一搜索页），就地声明。
//
// - large 单档、无把手（`Sheet` 恒 grabber={false}），顶部露出背后的搜索页；✕ / 下拉标题区 = 取消，回到搜索页
//   （搜索页没卸载，查询词与滚动位置原样在）。
// - Buy / Sell（方向已由 surface 预设）= 整栈一次收起，视觉上只有「sheet 下滑露出 Trade」这一次动画，
//   不出现搜索页先露脸再淡出的逐层收起。收起方式按持有屏的宿主分：
//   · stack 屏（All markets）：sheet 底下**无转场**撤掉持有屏，原生随宿主离场自己下滑；
//   · tab 屏（搜索 tab）：切 tab 不卸载持有屏，原生没有「宿主离场」信号，改为先切到 Trade、再让 sheet 自己下滑。
import { Keyboard } from "react-native";
import { useNavigation, useRouter } from "expo-router";

import { Sheet, useSheet, type SheetController } from "../../../ui";
import { ChartScreen } from "./ChartScreen";

/** tab 切换提交的等待上限（blur 正常几十到几百 ms 内到）。 */
const TAB_SWITCH_TIMEOUT_MS = 800;

export interface ChartDetailSheetHandle {
  readonly controller: SheetController<void>;
  /** 打开详情（调用前先把当前市场设为活跃市场，同 push 入口）。 */
  readonly open: () => void;
}

export function useChartDetailSheet(): ChartDetailSheetHandle {
  const controller = useSheet();
  return {
    controller,
    open: () => {
      // 搜索框聚焦时点结果：键盘别留在 sheet 上面
      Keyboard.dismiss();
      void controller.present();
    },
  };
}

export function ChartDetailSheet({
  sheet,
  host = "stack",
}: {
  readonly sheet: ChartDetailSheetHandle;
  /** 持有屏的宿主：tab 屏切走不会卸载，收起方式不同（见文件头）。 */
  readonly host?: "stack" | "tab";
}) {
  const router = useRouter();
  const navigation = useNavigation();
  const collapseToTrade = () => {
    if (host === "tab") {
      // 持有屏常驻在 tab 里，pop 不到它：先切 Trade（sheet 是原生层，切 tab 时仍盖在上面），再自己下滑，
      // 露出的直接是 Trade，不是搜索页。
      // 🔴 别 navigate 后立刻 cancel：原生关闭立刻开始，而 Trade 要等 JS 渲染提交（设备实测晚于 sheet 下滑），
      // 会先露出搜索页再硬切。等本屏 blur（tab 切换已提交）再隔两帧让原生绘制，才收 sheet；超时兜底防 blur 不来。
      let done = false;
      const collapse = () => {
        if (done) return;
        done = true;
        unsubscribe();
        clearTimeout(timer);
        requestAnimationFrame(() => requestAnimationFrame(sheet.controller.cancel));
      };
      const unsubscribe = navigation.addListener("blur", collapse);
      const timer = setTimeout(collapse, TAB_SWITCH_TIMEOUT_MS);
      router.navigate("/(tabs)/trade");
      return;
    }
    // 只撤持有屏、且关掉它的离场转场：原生 pop 落定时 TrueSheet 观察到宿主屏离场，自己把 sheet 下滑收起
    // （随后宿主卸载，请求按取消结算），此刻底下已经是 Trade。
    // 🔴 别先 `controller.cancel()`：原生关闭立刻开始，而 pop 要等 JS 把 Trade 恢复渲染完才提交（设备实测约 0.6s），
    // 中间会露出整段搜索页再硬切 Trade（SIGLA-2082 录像帧 f_06–f_13）。
    navigation.setOptions({ animation: "none" });
    router.navigate("/(tabs)/trade");
  };
  return (
    <Sheet controller={sheet.controller} size="large" testID="chart-detail-sheet">
      <ChartScreen
        presentation={{
          kind: "sheet",
          onClose: sheet.controller.cancel,
          onTrade: collapseToTrade,
        }}
      />
    </Sheet>
  );
}
