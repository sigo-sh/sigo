// 新建 / 编辑 bot 表单的原生 sheet（ADR-0233，SIGLA-1916）——归触发它的屏持有（Bot tab 列表 / bot 资料页各一只）。
// 主体（会话 + 被编辑的 bot）在请求被接纳、轮到呈现时冻结：表单在场时的新请求被 declined，正在编辑的 bot 身份不会被换掉；
// TrueSheet lazy，关闭后 body 卸载，下次打开是全新草稿。结局在原生关闭完成后结算，持有者据此接导航（进对话 / 退栈），
// 已取消或已卸载的请求不会再跑任何后续。
import { Sheet } from "../../../../ui";
import { BotFormSheet } from "./BotFormSheet";
import type { BotFormSheetHandle } from "./useBotFormSheet";

export function BotFormSheetHost({ sheet }: { sheet: BotFormSheetHandle }) {
  const subject = sheet.subject;
  return (
    <Sheet controller={sheet.controller} testID="bot-form">
      {subject !== null && (
        <BotFormSheet
          session={subject.session}
          {...(subject.bot === undefined ? {} : { bot: subject.bot })}
          onDone={sheet.controller.confirm}
          onCancel={sheet.controller.cancel}
        />
      )}
    </Sheet>
  );
}
