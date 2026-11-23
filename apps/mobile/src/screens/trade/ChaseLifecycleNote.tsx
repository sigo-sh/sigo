// Chase 常驻风险披露（SIGLA-494 / ADR-0103 决策 4）——原生壳的措辞与 web 分叉是刻意的：
// web 说的是「浏览器标签页」，原生说的是「App 在前台」。两处讲的是同一条语义：
// 循环只活在本地进程里，被动停机不撤单，残留腿退化成普通挂单留在 Open Orders。
import { Text } from "react-native";
import { Trans } from "@lingui/react/macro";

import { useChaseSessions } from "@sigla/perps";
import { useSpotChaseSessions } from "@sigla/spot";
import { CHASE_ACTIVE_LIMIT, countActiveChaseSessions } from "@sigla/trading-kernel";

import { Callout } from "../../ui";

/**
 * 跨 Perps / Spot 的活跃追价席位数——五单上限是**两个市场类型全局合计**
 * （perps CONTEXT「追价单（Chase Order）」词条），故两份会话列表拼起来数，
 * 不能只数当前票据这一侧。口径与 web 壳 `layout/chase/useActiveChaseCount` 同。
 * 不另起文件：本披露是唯一消费方，且区块根已顶到 `arch:dir-shape` 的平铺上限。
 */
function useActiveChaseCount(): number {
  return countActiveChaseSessions([...useChaseSessions(), ...useSpotChaseSessions()]);
}

export function ChaseLifecycleNote({ testID }: { readonly testID?: string }) {
  // 上限是 perps + spot 全局合计；撞上限时下单会被 `chaseActiveLimit` 挡住。
  // 这块只挂确认 / 平仓 sheet，表单不再摊。
  const activeCount = useActiveChaseCount();
  return (
    <Callout testID={testID} tone="warning" alert title={<Trans>Chase runs inside this app</Trans>}>
      <Trans>
        Chasing only continues while the app stays in the foreground. Sending the app to the
        background, switching account or network, or signing out stops chasing without canceling
        anything: the current order stays in Open Orders as a normal limit order until you cancel
        it. Only Terminate cancels it for you.
      </Trans>
      {"\n"}
      <Text testID="chase-active-count">
        <Trans>
          Re-prices automatically until filled · {activeCount} of {CHASE_ACTIVE_LIMIT} chase orders
          active
        </Trans>
      </Text>
    </Callout>
  );
}
