import type { Handoff } from "@sigo/terminals/contract";

import { ActionCard } from "../ui/index.ts";

// Inbox 顶部的接力卡片：「刚离开 某电脑」「接着看 某终端」、右侧「打开」胶囊，iOS / Android 画板差异归 ActionCard。
// 整张卡片是一个按钮，点按打开同一终端；打开后那台电脑清掉接力，卡片随 Inbox 流消失。

export function HandoffCard({
  handoff,
  computerName,
  disabled,
  onOpen,
}: {
  handoff: Handoff;
  computerName: string;
  disabled: boolean;
  onOpen: () => void;
}) {
  return (
    <ActionCard
      testID="inbox-handoff"
      eyebrow={`Just left ${computerName}`}
      title={`Pick up ${handoff.title}`}
      action="Open"
      icon="laptop-outline"
      disabled={disabled}
      onPress={onOpen}
    />
  );
}
