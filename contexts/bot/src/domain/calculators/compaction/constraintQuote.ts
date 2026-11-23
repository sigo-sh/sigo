// 约束原话的文本核对（SIGLA-2078）：账本收不收一句「约束变更」，先看原话。
//
// - 原话在不在用户消息里、是不是整句（`matchQuote`）：分句开头的连接词（还有 / 另外 / 那 / 以后 …）可省；
// - 像不像一条规矩（`looksLikeRule`）：问句、一次性 / 试试看的打算、感受、不带任何规矩用语的陈述（闲聊、报事实）都不是；
// - 撤销原话指没指认那条约束（`sharesContent`）。
// 词表是对着 nightly 填充闲聊池（`testing/long-thread/fillerPool.json`，6617 句用户话）调的兜底：主防线是摘要 prompt，
// 这里只挡模型偶尔误报的那几句，宁可漏挡闲聊也不误拒真约束（真约束清单见 `constraintLedger.test.ts`）。

/** 分句边界：中英文标点与引号。原话两端必须落在边界上（或消息首尾）。 */
const CLAUSE_BOUNDARY = /[，。；！？、：,.;!?:『』「」“”"'（）()]/;

export const squash = (text: string) => text.replace(/\s+/g, "");

/**
 * 分句开头可省的连接词：省掉不改意思（不含「不 / 别 / 只」这类会反转或改变范围的字）。「以后 / 今后 / 往后」也算：账本里的
 * 规矩本来就长期有效（SIGLA-2267）；只在分句开头才可省，「涨到 10 万以后别加仓」的「以后」是条件，不在此列。
 */
const LEADING_CONNECTIVE =
  /^(还有|另外|此外|而且|并且|然后|那么|那|对了|顺便|再就是|再有|(从今)?以后|今后|(从今)?往后)$/;

/** 原话起点前、本分句已说的部分（到上一个分句边界或消息开头为止）。 */
function clauseHead(message: string, at: number): string {
  let from = at;
  while (from > 0 && !CLAUSE_BOUNDARY.test(message.charAt(from - 1))) from -= 1;
  return message.slice(from, at);
}

export type QuoteMatch =
  /** `lead` = 被省掉的分句开头连接词（没省为空串）：判「像不像规矩」时补回去看，省掉的「以后」也是规矩用语。 */
  { readonly kind: "whole"; readonly lead: string } | { readonly kind: "partial" | "absent" };

/** 原话（均已去空白）在这条用户消息里的位置：两端都在分句边界上（开头可隔着连接词）才算整句（`whole`）。 */
export function matchQuote(message: string, quote: string): QuoteMatch {
  let found: QuoteMatch = { kind: "absent" };
  for (let at = message.indexOf(quote); at !== -1; at = message.indexOf(quote, at + 1)) {
    const before = at === 0 ? "" : message.charAt(at - 1);
    const after = message.charAt(at + quote.length);
    const head = clauseHead(message, at);
    const bounded =
      before === "" || CLAUSE_BOUNDARY.test(before) || CLAUSE_BOUNDARY.test(quote.charAt(0));
    const startOk = bounded || LEADING_CONNECTIVE.test(head);
    const endOk =
      after === "" || CLAUSE_BOUNDARY.test(after) || CLAUSE_BOUNDARY.test(quote.at(-1) ?? "");
    if (startOk && endOk) return { kind: "whole", lead: bounded ? "" : head };
    found = { kind: "partial" };
  }
  return found;
}

const QUESTION_MARK = /[？?]/;
/** 句末语气词（含「加点 ETH 不」「走强没」这类口语问）。 */
const QUESTION_TAIL = /(吗|嘛|呢|(?<!什)么|没|不|可以吧)$/;
/** 选择问：是 A 还是 B / 还是 X 比较好。「其他还是 5x」不算。 */
const CHOICE_QUESTION = /是.+还是|还是.+(好|合适)$|比较(好|准|稳|合适)$/;
const QUESTION_WORD =
  /是不是|要不要|能不能|会不会|有没有|可不可以|行不行|好不好|咋|啥|多少|怎么|怎样|如何|为什么|为啥|什么|多久|在哪|挂哪|哪里|哪边|来着/;
/** 「不管 / 无论 / 不论」引出的让步分句不是问。 */
const CONCESSIVE = /^(不管|无论|不论)/;
/** 疑问词的任指用法不是问：「什么币都 / 多少都 / 哪个币也」，「别推什么 meme」。 */
const INDEFINITE_ALL = /(什么|多少|哪[个些里边]?)(?=.*[都也])/g;
const PROHIBIT = /别|不要|不许|不准/;

function clauseAsks(clause: string): boolean {
  if (QUESTION_TAIL.test(clause) || CHOICE_QUESTION.test(clause)) return true;
  if (CONCESSIVE.test(clause)) return false;
  let rest = clause.replace(INDEFINITE_ALL, "");
  if (PROHIBIT.test(rest)) rest = rest.replace(/什么/g, "");
  return QUESTION_WORD.test(rest);
}

/** 是不是问句（逐分句看，口语里空格也当分句）。传未去空白的原话。 */
export function isQuestion(raw: string): boolean {
  if (QUESTION_MARK.test(raw)) return true;
  return raw
    .split(new RegExp(`${CLAUSE_BOUNDARY.source}|\\s+`))
    .filter((clause) => clause !== "")
    .some(clauseAsks);
}

/** 一次性 / 试试看的打算、手上仓位的处置、感受不是长期规矩（要立规矩可只引其中立规矩的那个分句）。 */
const ONE_OFF =
  /今晚|这周|这个月|这次|这单|试试|试一下|先不|再说|再看|看看|观察|谢谢|拿着|不动|不折腾|不管了|感觉|觉得|我怕|担心|舍不得|哈哈|可以接受|能接受|能忍|扛得住/;
/** 自述习惯（「止损我一直没设过」「我一般看保证金率」「从来没挂过」）是在报事实，不是给 Bot 立规矩。 */
const HABIT =
  /(我|自己)[^，。；！？,.;!?]{0,3}(一直|从来|从没|一般|平时|习惯|老是|经常)|一直没|从来没|从没/;
/** 明说长期有效的，上面那些词不算一次性 / 自述（「我觉得以后杠杆别超过 3x」「以后不动止损单」）。 */
const LONG_TERM = /以后|今后|往后|从今|之后|永远|始终|一律|每次|每单|每笔/;
/**
 * 规矩用语：约束总得说「不 / 别 / 只 / 必须 / 以后 / 上限 / 取消 …」里的一个。「不」只算否定动作，
 * 「不大 / 不然 / 不懂 / 不急」这类描述、转折与「动不动」这类正反叠用不算；「都 / 要 / 先 / 能」闲聊里太常见，不算。
 */
/** 收紧用语（规矩用语里真正限制什么的那些）。 */
const RESTRICT_WORD =
  /不(?!大|然|错|过|少|多|太|懂|清|透|知|行|好|住|了|就|是|如|算|甘|痛|怕|急)|别|勿|禁|只|仅|必须|务必|一律|最多|至少|上限|下限|超过|以内|限/;
const RULE_WORD = new RegExp(
  [RESTRICT_WORD, /可以|以后|今后|往后|始终|一直|永远|总是|取消|去掉|加上|记住|优先/]
    .map((part) => part.source)
    .join("|"),
);
/** 放开用语：「现在也可以做 meme 了」「周末也能做了」。 */
const LOOSEN_WORD = /可以|也能|能做|放开|随便/;
const A_NOT_A = /(.)不\1/g;
/** 单独成句的「可以 / 可以啊」是应答，不是放宽规矩。 */
const ACK_CLAUSE = /^(应该)?可以[啊吧呀]?$/;

/** 新增 / 修订的原话像不像一条长期规矩。传未去空白的原话。 */
export function looksLikeRule(raw: string): boolean {
  if (isQuestion(raw)) return false;
  const quote = squash(raw);
  if ((ONE_OFF.test(quote) || HABIT.test(quote)) && !LONG_TERM.test(quote)) return false;
  const ruleText = quote
    .split(CLAUSE_BOUNDARY)
    .filter((clause) => !ACK_CLAUSE.test(clause))
    .join("")
    .replace(A_NOT_A, "");
  return RULE_WORD.test(ruleText);
}

/**
 * 原话只是在说放开（「现在也可以做 meme 了」「周末也能做了」）：带放开用语、不带任何收紧用语。没说放开的（「meme 杠杆 3x」
 * 「白名单加上 SOL」）不算，宁可多收一条也不丢掉真规矩。传未去空白的原话。
 */
export function onlyLoosens(raw: string): boolean {
  const quote = squash(raw).replace(A_NOT_A, "");
  return LOOSEN_WORD.test(quote) && !RESTRICT_WORD.test(quote);
}

/** 不指认具体哪条的套话与通用规矩用语，比对内容词前去掉。 */
const GENERIC_WORDS =
  /这条|那条|取消|不要|可以|现在|以后|一直|有效|规矩|做了|也能|不超过|超过|必须|不能|不许|也/g;
const contentOf = (text: string) =>
  squash(text)
    .toLowerCase()
    .replace(new RegExp(CLAUSE_BOUNDARY.source, "g"), "")
    .replace(GENERIC_WORDS, "");

/** 这句话和其中某句至少有一个共同的两字内容片段（「周末」「杠杆」「so」「5x」…）。 */
export function sharesContent(quote: string, others: readonly string[]): boolean {
  const said = contentOf(quote);
  const targets = others.map(contentOf);
  for (let at = 0; at + 2 <= said.length; at += 1) {
    const piece = said.slice(at, at + 2);
    if (targets.some((text) => text.includes(piece))) return true;
  }
  return false;
}
