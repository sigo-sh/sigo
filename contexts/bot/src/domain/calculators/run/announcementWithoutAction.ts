/**
 * 「宣布动作却没调 tool」判定（SIGLA-1902）：模型回复以「我先查一下你的仓位」「Let me check …」这类宣布下一步的话结尾，而该轮最后一步
 * 没有 tool 调用 ⇒ Run 看着完成，实际什么都没做。
 *
 * 只看回复结尾那一句（剥掉「稍等 / One moment」这类收尾客套后）：
 * - 宣布句 = 第一人称「马上就做」前缀（我先 / 我来 / 让我 / 接下来我会 / I'll / Let me / I'm going to …）+ 紧跟的动作动词（查 / 下单 / check / place …）；
 *   裸「我会 / 我将 / 我再」不算——多是习惯性承诺（以后我会帮你看）或等用户确认后的下一步（确认后我再下单）；
 * - 排除：代码块、引用块、引号里的原文（常是转述用户指令）；问句结尾（在向用户要信息）；条件 / 提议句（如果你需要我来下单）；
 *   等用户确认的下一步（确认后我再下单 / Just confirm and I'll place it）；过去式总结（已经查完了 / I've checked）；不带动作动词的承诺（我会持续关注 / I'll remind you）。
 *
 * 宁可漏判不误判：命中的用途是提醒模型继续或判失败，误判会把正常收尾的回复打成异常。
 */
export function isAnnouncementWithoutAction(
  finalText: string,
  hadToolCallInLastStep: boolean,
): boolean {
  if (hadToolCallInLastStep) return false;
  const tail = stripQuoted(finalText).trim();
  if (tail === "" || QUESTION_END.test(tail)) return false;
  const sentence = lastSentence(tail);
  if (sentence === null) return false;
  if (NOT_ANNOUNCEMENT.test(sentence)) return false;
  return ZH_ANNOUNCEMENT.test(sentence) || EN_ANNOUNCEMENT.test(sentence);
}

/** 剥掉不是模型自己口吻的段落：代码块（含未闭合的）、行内代码、引用块、引号里的原文。 */
function stripQuoted(text: string): string {
  return text
    .replace(/```[\s\S]*?(?:```|$)/g, "\n")
    .replace(/`[^`\n]*`/g, "")
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join("\n")
    .replace(/“[^”\n]*”|"[^"\n]*"|「[^」\n]*」|『[^』\n]*』|‘[^’\n]*’/g, "")
    .replace(/[*_~#]+/g, "");
}

/** 结尾是问句（含问号后跟括号 / 表情）。 */
const QUESTION_END = /[?？][\s)）\]】\p{Extended_Pictographic}]*$/u;

/**
 * 句末分隔：中文句号 / 叹号 / 换行，英文句点后接空白或结尾（不切小数 3.5、不切 e.g. / i.e. / etc. 这类缩写）。冒号不切——
 * 「让我查一下：」整体算一句。
 */
const SENTENCE_BREAK = /[。！!\n]+|(?<!\b(?:e\.g|i\.e|etc|vs|approx|incl))\.(?=\s|$)|…+/i;

/** 收尾客套：不改变「后面还要做事」的含义，判定时跳过它看前一句。 */
const FILLER =
  /^(?:请?稍等(?:一下|片刻)?|请稍候|马上就好|(?:one|just a) (?:moment|sec(?:ond)?)|hang on|hold on|please wait|bear with me)[\s,，~～]*$/i;

function lastSentence(text: string): string | null {
  const sentences = text
    .split(SENTENCE_BREAK)
    .map((part) => part.trim())
    .filter((part) => part !== "" && !/^[\p{P}\p{S}\s]+$/u.test(part));
  while (sentences.length > 0 && FILLER.test(sentences.at(-1)!)) sentences.pop();
  return sentences.at(-1) ?? null;
}

/** 条件 / 提议 / 过去式 / 否定：句子里出现即不算宣布。 */
const NOT_ANNOUNCEMENT =
  /如果|若是|要是|需要的话|的话|要不要|是否|可以吗|(?:确认|批准|同意|回复|告诉我)(?:后|之后|了)|已经|已[经将把]?[^，,]{0,6}(?:完|好|过)|查完|看完|做完|完成了|不会|不再|\bif\b|\bwhen you\b|\bwould you\b|\bshould i\b|\bwant me\b|\bi(?:['’]ve| have)\b|\balready\b|\blet me know\b|\bwon['’]?t\b|\b(?:once|after|as soon as) you\b|\b(?:confirm|approve|tell me|reply|say)\b.*\b(?:and|then)\s+i['’]ll\b/i;

/** 「马上就做」前缀 + 8 字内的动作动词（不跨逗号 / 冒号）。 */
const ZH_ANNOUNCEMENT =
  /(?:我先|我来|让我|我这就|我马上|我现在就?|我接下来|接下来我|下面我|我去|现在我|我立即|我立刻)[^，,；;：:]{0,8}?(?:查|看|获取|拉取|拉一下|读取|搜|检索|调用|调取|计算|算一下|分析|检查|核对|确认|下单|挂单|平仓|开仓|设置|设一下|创建|建立|执行|运行|跑|回测|提交|取消|撤|整理|对比|比较|生成|写|保存|更新|修改|调整|加载|打开|抓取)/;

const EN_VERB =
  "check|look|fetch|pull|get|query|search|find|calculate|compute|analy[sz]e|review|verify|confirm|place|open|close|set|create|build|run|backtest|submit|cancel|load|grab|retrieve|scan|compare|update|adjust|write|save|go ahead|proceed|start|dig|examine|inspect";
const EN_ANNOUNCEMENT = new RegExp(
  `\\b(?:let me|let['’]s|i['’]ll|i will|i['’]m going to|i am going to|i['’]m gonna|allow me to)\\s+(?:\\w+\\s+){0,2}?(?:${EN_VERB})\\b`,
  "i",
);

/**
 * 一条 assistant 消息（一个 operation 的全部 step）是否以「宣布却没动手」收尾：取最后一个 tool part 之后的文字作结尾那一步的回复。
 * 消息以 tool part 结尾（最后一步调了 tool）⇒ 结尾文字为空，不命中。
 */
export function replyAnnouncesWithoutAction(
  parts: readonly { readonly type: string; readonly text?: string }[],
): boolean {
  const lastTool = parts.findLastIndex(
    (part) => part.type.startsWith("tool-") || part.type === "dynamic-tool",
  );
  const tail = parts
    .slice(lastTool + 1)
    .flatMap((part) => (part.type === "text" && part.text !== undefined ? [part.text] : []))
    .join("");
  return isAnnouncementWithoutAction(tail, false);
}
