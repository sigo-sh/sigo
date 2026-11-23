// Bot 错误态的 DEV-only 诊断块（SIGLA-1844）：目标 origin + 失败类型 + 修法。生产构建 `import.meta.env.DEV` 为 false，
// 整段（含 diagnoseBotFailure 的文案）被摇掉，生产文案只剩原来那句「Couldn't reach Bot」。
import { webBotOrigin } from "../webBotRuntime";
import { diagnoseBotFailure } from "./botFailureDiagnosis";

export function BotAccessDevDiagnosis({ failure }: { readonly failure: unknown }) {
  if (!import.meta.env.DEV) return null;
  const origin = webBotOrigin();
  const diagnosis = diagnoseBotFailure(failure, origin);
  return (
    <div
      data-testid="bot-access-dev-diagnosis"
      data-failure-kind={diagnosis.kind}
      className="border-warning/40 bg-warning/10 text-foreground rounded-control text-label max-w-md border px-3 py-2 text-left font-mono leading-5 break-words"
    >
      <p>{`DEV · GET ${origin}/me`}</p>
      <p className="font-semibold">{diagnosis.title}</p>
      <p className="text-muted-foreground">{diagnosis.fix}</p>
    </div>
  );
}
