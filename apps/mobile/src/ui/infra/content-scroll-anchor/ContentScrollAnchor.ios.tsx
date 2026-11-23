// 底座 · 主滚动容器锚（SIGLA-1721）：iOS 实现（metro 按平台后缀取）。原生锚把首子链上的 UIScrollView 显式登记成
// 所在屏 VC 的 content scroll view，导航栏才跟踪它的滚动——原生大标题（`Header large`）随滚动折叠。
// 经典 native-stack 不做这次登记，UIKit 自己沿首子链猜，屏外多包一层 View（`Screen`）就猜不到。
import type { ReactNode } from "react";
import { StyleSheet } from "react-native";

import { ContentScrollAnchorView } from "../../../../modules/sigla-content-scroll/src";

export function ContentScrollAnchor({ children }: { readonly children: ReactNode }) {
  return <ContentScrollAnchorView style={styles.fill}>{children}</ContentScrollAnchorView>;
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
