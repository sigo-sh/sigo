// oxlint JS 插件：仓库专属规则。
// - boundaries：包边界与 React-free 分层，逻辑在 boundaries.mjs，单测在 tooling/tests/boundaries.test.mjs。
// - disable-reason：eslint-/oxlint- 禁用注释必须写 `-- 原因`。
import { boundaryRule } from "./boundaries.mjs";

const directive = /^\s*(?:eslint|oxlint)-disable(?:-next-line|-line)?(?=\s|$)/;

/** 返回禁用注释缺少原因时的提示；不是禁用注释或已写原因时返回 null。 */
export function missingDisableReason(comment) {
  if (!directive.test(comment)) return null;
  const reason = comment
    .split(/\s--\s/)
    .slice(1)
    .join(" -- ")
    .trim();
  return reason ? null : "Disable comments must explain why: `-- <reason>`.";
}

const disableReasonRule = {
  meta: { schema: [], messages: { missing: "{{reason}}" } },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const reason = missingDisableReason(comment.value);
          if (reason) context.report({ loc: comment.loc, messageId: "missing", data: { reason } });
        }
      },
    };
  },
};

export default {
  meta: { name: "herdbeat" },
  rules: { boundaries: boundaryRule, "disable-reason": disableReasonRule },
};
