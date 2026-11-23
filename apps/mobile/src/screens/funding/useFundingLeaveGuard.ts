// 充提页离开护栏（ADR-0147 决策 3，SIGLA-888）：只在签名 / tx 广播期挡离开，避免签名弹窗与
// 页面状态错乱；已提交、等到账（CCTP credit / Unit / HyperEVM 入账）时放行——资金最终
// 状态由链保证，History 兜底。
//
// 一个 `usePreventRemove` 挡三条离开路径的「移除」：iOS 右滑（native-stack 据此设
// `preventNativeDismiss`）、页头返回（`router.back` 走 GO_BACK → beforeRemove 被拦）、Android
// 返回键。必须用 expo-router 内置 fork 的那份——它与 `@react-navigation/core` 依赖不是同一个
// context，用错了 native-stack 读不到。被拦下的返回静默吞掉：忙碌态本身已在 CTA 上可见，
// 不另弹确认。多个面板各自调用互不覆盖（prevent 按调用方聚合，任一为 true 即拦）。
//
// 但 iOS 右滑的手势识别不读 `preventNativeDismiss`（react-native-screens 只在 pop 完成后把页面
// 接回来，视觉上是滑走再弹回），故忙碌期还要直接关 `gestureEnabled`。只有忙碌方写这个选项、
// cleanup（忙碌结束或忙碌中卸载）恢复——空闲方不写，免得覆盖同屏另一个忙碌面板的禁用。
import { useEffect } from "react";
import { useNavigation, usePreventRemove } from "expo-router/react-navigation";

const ignoreLeave = () => {
  // 刻意不 dispatch：拦下即吞掉，忙碌结束后用户自行返回。
};

export function useFundingLeaveGuard(busy: boolean): void {
  const navigation = useNavigation();
  usePreventRemove(busy, ignoreLeave);
  // 同步外部系统（原生栈的手势开关），属 useEffect 的正当用途。
  useEffect(() => {
    if (!busy) return;
    navigation.setOptions({ gestureEnabled: false });
    return () => navigation.setOptions({ gestureEnabled: true });
  }, [busy, navigation]);
}
