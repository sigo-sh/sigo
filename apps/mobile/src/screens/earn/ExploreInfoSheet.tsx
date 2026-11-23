// Explore 各子 tab 的说明 sheet（ADR-0233，SIGLA-1915）——触屏上 web tooltip 的等价物：Earn 的禁用原因 / 汇总释义、
// Staking 的 About 共用。声明在谁的子树里就归谁：页头卡里的入口独立呈现；Asset 详情 sheet 里的禁用按钮叠放其上，
// Done / 下拉回到详情页，详情页状态不丢。
import { InfoSheet, Sheet, type SubjectSheet } from "../../ui";

/** 说明主体：标题 + 一段说明（打开时快照，在场期间不被换掉）。 */
export interface ExploreInfo {
  readonly title: string;
  readonly description: string;
}

export function ExploreInfoSheet({
  sheet,
  testID,
}: {
  readonly sheet: SubjectSheet<ExploreInfo, void>;
  readonly testID: string;
}) {
  return (
    <Sheet controller={sheet.controller} testID={testID}>
      {sheet.subject !== null && (
        <InfoSheet
          title={sheet.subject.title}
          description={sheet.subject.description}
          onClose={sheet.controller.cancel}
          bodyTestID={`${testID}-body`}
          closeTestID={`${testID}-close`}
        />
      )}
    </Sheet>
  );
}
