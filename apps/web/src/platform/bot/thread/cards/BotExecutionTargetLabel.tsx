// 卡片外壳的执行端标签（SIGLA-2244，ADR-0261 §8）：云电脑卡标「在云电脑上」，桌面节点卡复用同一渲染位标「在 <电脑名> 上」。
// 解码侧认不出的执行端是 null → 不标、不崩；渲染由卡片外壳（`BotThreadCard` / 云电脑卡）统一负责，卡片本身不管。
import { Trans, useLingui } from "@lingui/react/macro";

import type { ExecutionTarget } from "@sigla/execution-target";
import { Button } from "@sigla/uikit/ui/button";

export function BotExecutionTargetLabel({
  target,
  onOpen,
}: {
  readonly target: ExecutionTarget | null;
  /** 交易页侧栏（SIGLA-2264）：点卡头就地打开 Where bots run；不传 = 纯文本。 */
  readonly onOpen?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  // 测试与旧壳可能不带这个字段：undefined 与 null 一样不标。
  if (target === null || target === undefined) return null;
  let body;
  switch (target.kind) {
    case "computer":
      body = t`On the cloud computer`;
      break;
    case "desktop":
      body = <Trans>On {target.name}</Trans>;
      break;
    default:
      return null;
  }
  if (onOpen !== undefined) {
    return (
      <Button
        type="button"
        variant="ghost"
        onClick={onOpen}
        data-testid="bot-card-execution-target"
        data-kind={target.kind}
        className="text-text-3 text-label hover:text-foreground h-auto w-fit gap-0 p-0 leading-4 font-normal hover:bg-transparent"
      >
        {body}
      </Button>
    );
  }
  return (
    <div
      data-testid="bot-card-execution-target"
      data-kind={target.kind}
      className="text-text-3 text-label leading-4"
    >
      {body}
    </div>
  );
}
