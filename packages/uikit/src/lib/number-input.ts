/**
 * 数字输入的纯规则 —— 零 React / 零 DOM，可被任何壳消费。
 *
 * 与表现层分离的理由：同一套"什么算合法编辑态"的规则，web 与 mobile 各写过一遍且已经不同步。
 * 这里是唯一真相源，表现层（`ui/number-field.tsx`）只负责渲染与事件接线。
 */

/** `onChange` 的否决返回值。返回它 = 这次编辑不被接纳，受控值保持原样并展示 message。 */
export interface NumberInputRejection {
  readonly rejected: true;
  readonly message?: string | undefined;
}

/** 构造否决结果。`onChange` 里 `return rejectEdit(msg)` 即可。 */
export function rejectEdit(message?: string): NumberInputRejection {
  return { rejected: true, message };
}

/**
 * 清洗策略（只管逐键清洗后的形态，与多字符插入的整块闸无关——那道闸对所有字段恒开）。
 * - `permissive`：只滤掉非数字字符，保留用户的中间态（如 `00.5`）。
 * - `strict-decimal`：额外规范前导零（`00.5` → `0.5`）。
 */
export type NumberInputParse = "permissive" | "strict-decimal";

export interface NumberInputRules {
  readonly allowNegative?: boolean;
  readonly parse?: NumberInputParse;
  /** `false` 仅收整数：清洗阶段滤掉小数点，插入块整块闸里含 `.` 直接拒收（TWAP 时长等整数字段，SIGLA-1314）。默认 `true`。 */
  readonly allowDecimal?: boolean;
  /** 小数位数上限：逐键清洗时截断超出位数（不舍入），单键与粘贴一视同仁。缺省不限（SIGLA-1372）。 */
  readonly maxDecimals?: number;
}

/** 仅保留数字（`allowDecimal` 时再留第一个小数点；非千分位正则，不在禁用之列）。 */
function stripNonNumeric(raw: string, allowNegative: boolean, allowDecimal: boolean): string {
  const negative = allowNegative && raw.startsWith("-");
  const cleaned = raw.replace(allowDecimal ? /[^\d.]/g : /[^\d]/g, "");
  if (!allowDecimal) return negative ? `-${cleaned}` : cleaned;
  const firstDot = cleaned.indexOf(".");
  const decimal =
    firstDot === -1
      ? cleaned
      : cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, "");
  return negative ? `-${decimal}` : decimal;
}

/** `00.5` → `0.5`；保留 `""` / `.` / `-` 这类合法中间态。 */
function normalizeLeadingZeroes(value: string): string {
  if (value === "" || value === "." || value === "-") return value;
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [integer = "", fraction] = unsigned.split(".");
  const normalizedInteger = integer.replace(/^0+(?=\d)/, "");
  const normalized =
    fraction === undefined ? normalizedInteger : `${normalizedInteger}.${fraction}`;
  return negative ? `-${normalized}` : normalized;
}

/** 小数位数截断（不舍入）；无小数点或未设上限时原样返回。 */
function truncateDecimals(value: string, maxDecimals: number): string {
  const dot = value.indexOf(".");
  if (dot === -1) return value;
  return value.slice(0, dot + 1 + maxDecimals);
}

/** 把任意输入串清洗成合法的编辑态数字串。 */
export function sanitizeNumberInput(raw: string, rules: NumberInputRules = {}): string {
  const { allowNegative = false, parse = "permissive", allowDecimal = true, maxDecimals } = rules;
  const stripped = stripNonNumeric(raw, allowNegative, allowDecimal);
  const normalized = parse === "strict-decimal" ? normalizeLeadingZeroes(stripped) : stripped;
  return maxDecimals === undefined ? normalized : truncateDecimals(normalized, maxDecimals);
}

/**
 * 插入块是否合法：去掉千分位逗号后必须是标准十进制（`allowNegative` 时允许前导 `-`，
 * `allowDecimal: false` 时连小数点都不许出现——整数字段）。
 * 夹杂任何其他字符（字母 / 空格 / 指数）都整块拒收，不剥字符提取数字（SIGLA-1096）。
 */
export function isInsertedChunkAcceptable(
  chunk: string,
  rules: Pick<NumberInputRules, "allowNegative" | "allowDecimal"> = {},
): boolean {
  const withoutGrouping = chunk.replace(/,/g, "");
  const { allowNegative = false, allowDecimal = true } = rules;
  if (!allowDecimal) {
    return allowNegative ? /^-?\d*$/.test(withoutGrouping) : /^\d*$/.test(withoutGrouping);
  }
  return allowNegative
    ? /^-?\d*(?:\.\d*)?$/.test(withoutGrouping)
    : /^\d*(?:\.\d*)?$/.test(withoutGrouping);
}

/** 新旧值去掉公共前后缀，剩下的就是本次插入块（替换选区时同样成立）。 */
export function diffInsertedChunk(previous: string, next: string): string {
  const limit = Math.min(previous.length, next.length);
  let prefix = 0;
  while (prefix < limit && previous[prefix] === next[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < limit - prefix &&
    previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  return next.slice(prefix, next.length - suffix);
}

/** 本身就意味着「一次插入一整块」的 inputType（粘贴 / 拖放 / 自动更正 / 自动填充）。 */
const BULK_INSERT_INPUT_TYPES: ReadonlySet<string> = new Set([
  "insertFromPaste",
  "insertFromPasteAsQuotation",
  "insertFromDrop",
  "insertFromYank",
  "insertReplacementText",
]);

/** 原生 `InputEvent` 上与插入块相关的两个字段；RN / 程序化改值没有，留空即走 diff。 */
export interface EditInsertionHint {
  readonly inputType?: string | undefined;
  readonly data?: string | null | undefined;
}

/** 从原生 `input` 事件读出插入提示；web 两处消费者共用，免得各自断言 `InputEvent`。 */
export function readInsertionHint(nativeEvent: Event): EditInsertionHint {
  const { inputType, data } = nativeEvent as Partial<InputEvent>;
  return { inputType, data };
}

/**
 * 多字符插入整块闸：本次编辑若一次插入了不止一个字符（或 inputType 本身就是块插入），
 * 插入块必须过 `isInsertedChunkAcceptable`，否则整次编辑拒收、受控值不变。
 * 单字符键入恒放行，交 `sanitizeNumberInput` 逐键清洗（`abc` → `""`、`1e3` → `13` 维持现状）。
 *
 * 只认值的变化、不认触发方式：粘贴 / 拖放 / 听写 / 自动填充 / CDP insertText 一视同仁。
 */
export function isEditAcceptable(
  previous: string,
  next: string,
  rules: Pick<NumberInputRules, "allowNegative" | "allowDecimal"> = {},
  hint: EditInsertionHint = {},
): boolean {
  const chunk = typeof hint.data === "string" ? hint.data : diffInsertedChunk(previous, next);
  const bulk =
    (hint.inputType !== undefined && BULK_INSERT_INPUT_TYPES.has(hint.inputType)) ||
    chunk.length > 1;
  return !bulk || isInsertedChunkAcceptable(chunk, rules);
}

/** 非聚焦展示投影（裸串，不加千分位）；格式化函数抛错时回落原值（`formatSize(0)` 等会抛）。 */
export function formatForDisplay(value: string, display?: (v: string) => string): string {
  if (!display) return value;
  try {
    return display(value);
  } catch {
    return value;
  }
}
