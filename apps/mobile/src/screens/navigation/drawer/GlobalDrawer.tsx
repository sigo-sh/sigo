// 全局抽屉宿主（ADR-0286 §5 / §6，SIGLA-2351 曳光弹）：挂在 tab 容器内、包住 NativeTabs。
// 二级页是 root-Stack 覆盖层，天然盖住抽屉；所以抽屉只在 tab 根页可见，不用判断「当前是不是根页」。
//
// 形态 = 变体 A 去掉抽屉视差（2026-11-14 定稿）：**抽屉垫在底下不动**，主屏（连同 Liquid Glass tab bar）
// 整块右移、不缩放，右侧露出 72pt；主屏是上面那张卡（圆角取设备屏幕圆角、左缘阴影），遮罩在平移层**里面**
// （主题 `background` 色 0 → 50%：light 是白雾，dark 是压暗；ADR-0286 §5 2026-11-19 修订）。
// 开合只有主屏一层在动——与 ChatGPT / Claude / X 的侧栏同构（它们的页面卡也是上面那张、抽屉在底层）。
// 原实现的抽屉视差（−30% → 0）已删：它让底座也跟着位移，收起时看起来是两页在打架。
//
// 一个 shared value `progress`（0 关 · 1 开 · >1 橡皮筋）驱动全部视觉；手势与动画都在 UI 线程。JS 只在判出目标时
// 收一次开合（a11y 与点击穿透），对外只经 `platform/navigation/drawer/drawerController`。
//
// 「减少动态效果」：不平移、不视差，抽屉盖在主屏上、抽屉与遮罩 200ms 淡入淡出（CSS transition 跟开合态走）。
// Reanimated 的 `withSpring` / `withTiming` 在该设置下按 `ReduceMotion.System` 直接跳到终点，淡入淡出因而不能走
// 它们，`ReduceMotion.Never` 又被禁（`apps/mobile/docs/animation/README.md`），故走 CSS transition——它只动透明度，正是该设置下要保留的变化。
//
// 🔴 worklet 不提升（SIGLA-678）：`animateTo` 引用的 worklet 必须声明在它之前，手势回调又引用 `animateTo`。
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardController } from "react-native-keyboard-controller";
import Animated, {
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { useLingui } from "@lingui/react/macro";
import { useIsFocused } from "expo-router/react-navigation";

import { deviceCornerRadius } from "../../../platform/navigation/drawer/deviceCornerRadius";
import {
  bindDrawerDriver,
  closeDrawer,
  publishDrawerOpen,
  useIsDrawerOpen,
} from "../../../platform/navigation/drawer/drawerController";
import {
  dragProgress,
  DRAWER_EXPOSED,
  DRAWER_SCRIM_OPACITY,
  DRAWER_SHADOW_OPACITY,
  DRAWER_SHADOW_RADIUS,
  DRAWER_SPRING,
  grabProgress,
  releaseTarget,
} from "../../../platform/navigation/drawer/drawerPhysics";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import {
  DrawerEdgeHost,
  motionDurations,
  motionEasings,
  type DrawerEdgePanEvent,
} from "../../../ui";
import { DrawerContent } from "./DrawerContent";
import { useDrawerPerfProbe } from "./drawerPerfProbe";
import { useCloseDrawerOnBack } from "./useCloseDrawerOnBack";

/** 手势起判：横向 10pt 激活，竖向先动 12pt 判失败（让给竖滚）。 */
const ACTIVE_OFFSET_X = 10;
const FAIL_OFFSET_Y = 12;
/** push 转场走完才归位：iOS native-stack 的 push 约 350ms，留 50ms 余量。 */
const RESET_AFTER_PUSH_MS = 400;

export function GlobalDrawer({ children }: { readonly children: ReactNode }) {
  const { width, height } = useWindowDimensions();
  const drawerWidth = width - DRAWER_EXPOSED;
  const corner = deviceCornerRadius(Platform.OS, width, height);
  const reduced = useReducedMotion();
  const colors = useThemeColors();
  const { t } = useLingui();
  // 目标态（a11y 用）：判出目标即切。只存 controller 一份，宿主也从那里读。
  const open = useIsDrawerOpen();
  // tab 容器（root Stack 的 `(tabs)` 路由）是否在最上面：二级页压上来时为 false。
  // Android 上边缘宿主的排除带登记在窗口上，宿主被覆盖层盖住也不会自动撤（实测：Explore 页左缘带内右滑既不开抽屉、
  // 也不再是系统返回），故盖住时关掉识别器、撤掉排除带（SIGLA-2357）。iOS 宿主被盖住本就收不到触摸，关掉无副作用。
  const tabsFocused = useIsFocused();
  // 可触态（点击穿透用）：开时立刻可触；关时等动画落定才撤，关闭动画中途也能被手指接住。
  const [touchable, setTouchable] = useState(false);
  // 内容态（数据订阅用，ADR-0130）：关到底时为 false，抽屉内容里的读一个都不订阅。
  // 拖动起手就转 true——面板在拖动中已经露出一部分，空白比多订阅几帧更糟；关到底才撤。
  const [contentActive, setContentActive] = useState(false);

  const progress = useSharedValue(0);
  const startProgress = useSharedValue(0);
  // 1 = 手指按下、已冻结动画但还没落定；手势没成立（变竖滚 / 点空处）时 onFinalize 据此补一次落定。
  const dragging = useSharedValue(0);
  // 条目推页后的归位定时器（见 closeAfterPush）；宿主卸载 / 重登记时清掉。
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (resetTimer.current !== null) clearTimeout(resetTimer.current);
    },
    [],
  );
  const { beginRun, endRun } = useDrawerPerfProbe();
  // Android 返回键：开着只关抽屉（§6 第 6 条）
  useCloseDrawerOnBack(open);

  // ── 动画驱动（worklet；顺序即依赖顺序）──────────────────────────────
  function animateTo(target: 0 | 1, velocityX: number) {
    "worklet";
    cancelAnimation(progress);
    dragging.set(0);
    // a11y 在判出目标时就切，不等落定（ADR-0286 §6 第 6 条）
    scheduleOnRN(publishDrawerOpen, target === 1);
    if (target === 1) {
      scheduleOnRN(setTouchable, true);
      scheduleOnRN(setContentActive, true);
    }
    if (reduced) {
      // 视觉由 CSS transition 跟开合态淡入淡出；progress 只记目标
      progress.set(target);
      if (target === 0) {
        scheduleOnRN(setTouchable, false);
        scheduleOnRN(setContentActive, false);
      }
      endRun(target);
      return;
    }
    progress.set(
      withSpring(target, { ...DRAWER_SPRING, velocity: velocityX / drawerWidth }, (finished) => {
        "worklet";
        if (finished !== true) return;
        endRun(target);
        if (target === 0) {
          scheduleOnRN(setTouchable, false);
          scheduleOnRN(setContentActive, false);
        }
      }),
    );
  }

  function onDragBegin() {
    "worklet";
    cancelAnimation(progress); // 动画中途被手指接住：从当前位置接手
    dragging.set(1);
    startProgress.set(grabProgress(progress.get()));
    scheduleOnRN(setContentActive, true);
    beginRun();
  }

  function onDragUpdate(translationX: number) {
    "worklet";
    progress.set(dragProgress(startProgress.get(), translationX, drawerWidth));
  }

  function onDragEnd(velocityX: number) {
    "worklet";
    animateTo(releaseTarget(progress.get(), velocityX), velocityX);
  }

  /** 按下后手势没成立（变竖滚 / 点空处 / 被取消）：从冻结处按位置落定，别停在半路。 */
  function onDragAbandon() {
    "worklet";
    if (dragging.get() === 0) return;
    animateTo(releaseTarget(progress.get(), 0), 0);
  }

  function programmatic(target: 0 | 1) {
    "worklet";
    if (progress.get() === target) return;
    beginRun();
    animateTo(target, 0);
  }

  /** 瞬时归位（§6 第 5 条）：条目推页时抽屉不演关闭动画——新页会立刻盖住整屏，退场不该被看见。 */
  function snapClosed() {
    "worklet";
    cancelAnimation(progress);
    dragging.set(0);
    progress.set(0);
    endRun(0);
    scheduleOnRN(publishDrawerOpen, false);
    scheduleOnRN(setTouchable, false);
    scheduleOnRN(setContentActive, false);
  }

  /**
   * 条目推页后的归位（§6 第 5 条）：push 立刻发生，归位等转场结束——屏幕已被新页盖住，收起过程才不会被看见。
   * 若在推页同一拍归位，转场第一帧就能看到主页面从展开态跳回正常态（闪一下）。
   */
  function closeAfterPush() {
    if (resetTimer.current !== null) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => {
      resetTimer.current = null;
      scheduleOnUI(snapClosed);
    }, RESET_AFTER_PUSH_MS);
  }

  // 兜底：转场途中被 pop 回来（极快返回）时，push 结束的那次归位会落在回来之后，回到 tab 根页就补一次，
  // 免得用户看到一个还开着的抽屉被 pop 动画带回来。
  // 🔴 经 ref 拿最新的 snapClosed：它每次渲染都是新函数，直接进依赖会让这个 effect 每帧重跑（React Compiler
  // 已开，不手写 useCallback）。
  const snapLatest = useRef<() => void>(() => {});
  useEffect(() => {
    snapLatest.current = () => scheduleOnUI(snapClosed);
  });
  const wasAway = useRef(false);
  useEffect(() => {
    if (!tabsFocused) {
      wasAway.current = true;
      return;
    }
    if (!wasAway.current) return;
    wasAway.current = false;
    if (open) snapLatest.current();
  }, [tabsFocused, open]);

  // ── 左边缘打开：原生识别器（ADR-0286 §6 第 1 条，SIGLA-2352）──────────────
  // 页内 pager / 列表 / 行左滑都等它失败；事件在 UI 线程同步到这里，与 RNGH 拖动共用同一套跟手与松手判定。
  // 不接 RNGH hitSlop / 透明边缘条（ADR 禁止的两种接法）。
  function onEdgePan(e: DrawerEdgePanEvent) {
    "worklet";
    if (e.state === "began") {
      onDragBegin();
      // 识别器成立时手指已走了起动阈值那一段，按累计位移一次补上
      onDragUpdate(e.translationX);
    } else if (e.state === "changed") {
      onDragUpdate(e.translationX);
    } else if (e.state === "ended") {
      onDragEnd(e.velocityX);
    } else {
      onDragAbandon();
    }
  }

  // ── 手势：抽屉面板与露出的主屏（遮罩）上的拖动关闭，没有 pager 冲突 ─────────
  const dragPan = () =>
    Gesture.Pan()
      .activeOffsetX([-ACTIVE_OFFSET_X, ACTIVE_OFFSET_X])
      .failOffsetY([-FAIL_OFFSET_Y, FAIL_OFFSET_Y])
      .onBegin(() => {
        onDragBegin();
      })
      .onUpdate((e) => {
        onDragUpdate(e.translationX);
      })
      .onEnd((e) => {
        onDragEnd(e.velocityX);
      })
      .onFinalize(() => {
        onDragAbandon();
      });
  const panelGesture = dragPan();
  const scrimTap = Gesture.Tap().onEnd(() => {
    programmatic(0);
  });
  const scrimGesture = Gesture.Exclusive(dragPan(), scrimTap);

  // ── 对外：open() / close()；回前台关 ─────────────────────────────────
  // 每次渲染重登记：`programmatic` 捕获本次渲染的 drawerWidth / reduced
  useEffect(() =>
    bindDrawerDriver({
      open: () => scheduleOnUI(programmatic, 1),
      close: () => scheduleOnUI(programmatic, 0),
      closeAfterPush,
    }),
  );

  useEffect(() => {
    // 抽屉打开时收起键盘（SIGLA-2353 交接口径）：从 Search tab 点头像开抽屉时系统搜索栏的键盘还开着，
    // 会盖住面板下半部分。点开 / 拖开都在判出目标那一刻走这里。
    // 🔴 不用 RN `Keyboard.dismiss()`：它只 blur RN TextInput，收不掉 NativeTabs 搜索栏（UIKit 第一响应者）。
    if (open) void KeyboardController.dismiss();
  }, [open]);

  useEffect(() => {
    // 只认「从后台回来」（中间可能经过 inactive）：单纯的 inactive 是 Face ID / 控制中心这类短暂打断，不算离开
    let wentBackground = false;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") wentBackground = true;
      if (next === "active" && wentBackground) {
        wentBackground = false;
        closeDrawer();
      }
    });
    return () => subscription.remove();
  }, []);

  // ── 视觉映射（变体 A 去视差：只有主屏在动，抽屉垫底静止）────────────────
  // 卡分两层：外层平移 + 投影（不裁切，否则阴影被 overflow 裁掉），内层同圆角裁切内容与遮罩。
  // 外层给实底色，iOS 才按圆角矩形出 shadowPath，不逐帧按子树 alpha 算影子。
  const mainStyle = useAnimatedStyle(() => {
    const p = progress.get();
    return {
      transform: [{ translateX: p * drawerWidth }],
      // 起步 15% 内圆角到位，免得刚起步的一点位移就露出直角
      borderRadius: interpolate(p, [0, 0.15], [0, corner], "clamp"),
      shadowOpacity: DRAWER_SHADOW_OPACITY * Math.min(p, 1),
    };
  });
  const clipStyle = useAnimatedStyle(() => ({
    borderRadius: interpolate(progress.get(), [0, 0.15], [0, corner], "clamp"),
  }));
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: DRAWER_SCRIM_OPACITY * Math.min(progress.get(), 1),
  }));

  const fade = {
    transitionProperty: "opacity",
    transitionDuration: motionDurations.drawerFade,
    transitionTimingFunction: motionEasings.drawerFade,
  } as const;

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <GestureDetector gesture={panelGesture}>
        <Animated.View
          testID="drawer-panel"
          pointerEvents={touchable ? "auto" : "none"}
          accessibilityLabel={t`Menu`}
          accessibilityViewIsModal={open}
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? "yes" : "no-hide-descendants"}
          // 读屏里抽屉是个模态面板（稿 role="dialog" aria-label="Menu"）：除系统的 escape 手势外，
          // 再给一个显式的「关闭菜单」动作，键盘 / 语音控制的用户不必去猜手势。
          accessibilityActions={[{ name: "close", label: t`Close menu` }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "close") scheduleOnUI(programmatic, 0);
          }}
          onAccessibilityEscape={() => scheduleOnUI(programmatic, 0)}
          style={[
            styles.panel,
            { width: drawerWidth, backgroundColor: colors.background, zIndex: reduced ? 2 : 0 },
            reduced ? { ...fade, opacity: open ? 1 : 0 } : null,
          ]}
        >
          <DrawerContent active={contentActive} />
        </Animated.View>
      </GestureDetector>

      <Animated.View
        testID="drawer-main"
        accessibilityElementsHidden={open}
        importantForAccessibility={open ? "no-hide-descendants" : "auto"}
        style={[styles.main, { backgroundColor: colors.background }, reduced ? null : mainStyle]}
      >
        <Animated.View style={[styles.clip, reduced ? null : clipStyle]}>
          {/* 宿主恒挂：抽屉开着 / 二级页盖住时只关识别器，不重挂 NativeTabs */}
          <DrawerEdgeHost enabled={!open && tabsFocused} onEdgePan={onEdgePan}>
            {children}
          </DrawerEdgeHost>
          <GestureDetector gesture={scrimGesture}>
            <Animated.View
              testID="drawer-scrim"
              accessible={false}
              pointerEvents={touchable ? "auto" : "none"}
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: colors.background },
                reduced ? { ...fade, opacity: open ? DRAWER_SCRIM_OPACITY : 0 } : scrimStyle,
              ]}
            />
          </GestureDetector>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  panel: { position: "absolute", top: 0, bottom: 0, left: 0 },
  // 投影只给 iOS：Android elevation 的影子朝下、不随透明度渐变，与「左缘柔影」不是一回事
  // react-doctor-disable-next-line react-doctor/rn-no-legacy-shadow-styles -- 有意只给 iOS（见上）；shadowOpacity 由 worklet 逐帧驱动，boxShadow 会让 Android 也出影子
  main: {
    flex: 1,
    zIndex: 1,
    // react-doctor-disable-next-line react-doctor/rn-style-prefer-boxshadow -- 同上：iOS 专属左缘柔影，不换 boxShadow
    shadowColor: "black",
    shadowOffset: { width: 0, height: 0 },
    shadowRadius: DRAWER_SHADOW_RADIUS,
    shadowOpacity: 0,
  },
  clip: { flex: 1, overflow: "hidden" },
});
