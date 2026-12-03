/**
 * `tokens:check` 的各项检查，全部是纯函数：输入 token 目录与文件内容，输出问题清单。
 * I/O（列文件、读画板）在 `scripts/generate.ts`；单测用构造的坏输入驱动。
 *
 * - 槽位：每个 token 六档齐全，缺的必须是带原因的 `absent`；`var(--x)` 引用在同档可解析。
 * - 对比度：`fg` / `fg-*` 必须声明承载面；声明了的逐 mode × 承载面过阈值。
 * - 画板引用：画板里的每个 `var(--x)` 是 token、画板本地变量或 token 名拼接前缀。
 * - 画板重定义：画板不在本地重新定义 token 同名变量；存量记在基线里，只许变少。
 * - 悬空：壳、组件库、画板都没引用的 token 报错，除非 `RETAINED_TOKENS` 写了保留原因。
 * - 壳引用：web 壳里的 Tailwind 颜色类与 `var(--x)` 指向 theme.css 里真实存在的 token。
 * - 废弃引用：web 壳里引用 Web 已废弃 token 的处数不超过基线；存量只许变少。
 */
import type { TokenEntry } from "./catalog.ts";
import { composite, contrastRatio, type Rgba, withAlpha } from "./color.ts";
import { CONTRAST_MIN, type Surface } from "./contrast.ts";
import { isAbsent, isMode, MODES, type Mode, type Platform, platformOf } from "./modes.ts";
import { type ColorTokenTable, tokenColor } from "./resolve.ts";
import { elevationLevel } from "./rules.ts";

export type TokenCheck =
  | "mode-slots"
  | "contrast"
  | "board-reference"
  | "board-redefinition"
  | "dangling"
  | "shell-reference"
  | "deprecated-reference";

export interface TokenIssue {
  readonly check: TokenCheck;
  /** token 名（CSS 名，不含 `--`）；画板引用的不存在变量也写在这里。 */
  readonly token: string;
  /** 只在某一档出的问题写 mode；与档无关（全部档）时省略。 */
  readonly mode?: Mode;
  readonly message: string;
}

/** 文件内容（相对仓库根的路径 + 文本）。 */
export interface SourceFile {
  readonly path: string;
  readonly content: string;
}

const VAR_REF = /var\(\s*--([\w-]+)/g;

function varRefs(text: string): string[] {
  return [...text.matchAll(VAR_REF)].map((match) => match[1] ?? "");
}

function issue(check: TokenCheck, token: string, message: string, mode?: Mode): TokenIssue {
  return mode === undefined ? { check, token, message } : { check, token, mode, message };
}

// —— 槽位 ——

function hasAbsentReason(value: unknown): boolean {
  if (typeof value !== "object" || value === null || !("absent" in value)) return false;
  return typeof value.absent === "string" && value.absent.trim() !== "";
}

export function checkModeSlots(entries: readonly TokenEntry[]): TokenIssue[] {
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const issues: TokenIssue[] = [];
  const slot = (token: string, mode: Mode, message: string) =>
    issues.push(issue("mode-slots", token, `${token} 的 ${mode} 档${message}`, mode));

  for (const entry of entries) {
    const values = entry.values as Readonly<Record<string, unknown>>;
    for (const mode of MODES) {
      const value = values[mode];
      if (value === undefined) {
        slot(entry.name, mode, "缺槽：写字面量或 absent(原因)");
      } else if (typeof value === "string") {
        if (value.trim() === "") slot(entry.name, mode, "是空字面量");
        for (const ref of varRefs(value)) {
          const target = byName.get(ref);
          if (!target) slot(entry.name, mode, `引用了不存在的 token --${ref}`);
          else if (isAbsent(target.values[mode]))
            slot(entry.name, mode, `引用的 --${ref} 在该档 absent`);
        }
      } else if (!hasAbsentReason(value)) {
        slot(entry.name, mode, "是 absent 但没写原因");
      }
    }
    for (const key of Object.keys(values)) {
      if (!isMode(key)) {
        issues.push(issue("mode-slots", entry.name, `${entry.name} 写了未知的 mode ${key}`));
      }
    }
  }
  return issues;
}

// —— 对比度 ——

const FOREGROUND = /^fg(?:-|$)/;

/** 承载面落成不透明色：token 面叠在 surface-canvas 上（面本身可能半透明）；合成面先叠 tint。 */
function surfaceColor(surface: Surface, mode: Mode, table: ColorTokenTable): Rgba | undefined {
  const base = tokenColor("surface-canvas", mode, table);
  if (!base) return undefined;
  if (typeof surface === "string") {
    const fill = tokenColor(surface, mode, table);
    return fill && composite(fill, base);
  }
  const over = tokenColor(surface.over, mode, table);
  const tint = tokenColor(surface.tint, mode, table);
  if (!over || !tint) return undefined;
  return composite(withAlpha(tint, surface.alpha ?? 1), composite(over, base));
}

function surfaceNames(surface: Surface): string[] {
  return typeof surface === "string" ? [surface] : [surface.tint, surface.over];
}

export function checkContrast(table: ColorTokenTable): TokenIssue[] {
  const issues: TokenIssue[] = [];
  for (const [name, token] of Object.entries(table)) {
    const requirement = token.contrast;
    if (!requirement) {
      if (FOREGROUND.test(name)) {
        issues.push(issue("contrast", name, `前景 token ${name} 没有声明承载面（contrast.on）`));
      }
      continue;
    }
    const unknown = requirement.on.flatMap(surfaceNames).filter((surface) => !(surface in table));
    if (unknown.length > 0) {
      issues.push(issue("contrast", name, `${name} 的承载面不是 token：${unknown.join("、")}`));
      continue;
    }
    for (const mode of MODES) {
      if (requirement.platform && requirement.platform !== platformOf(mode)) continue;
      const foreground = tokenColor(name, mode, table);
      if (!foreground) continue;
      const waived = requirement.contrastWaiver?.modes?.includes(mode) ?? false;
      const min =
        waived && requirement.contrastWaiver
          ? requirement.contrastWaiver.min
          : (requirement.min ?? CONTRAST_MIN[requirement.role ?? "text"]);
      for (const surface of requirement.on) {
        const background = surfaceColor(surface, mode, table);
        if (!background) continue;
        const ratio = contrastRatio(composite(foreground, background), background);
        if (ratio < min) {
          issues.push(
            issue(
              "contrast",
              name,
              `${mode} ${name} on ${JSON.stringify(surface)}: ${ratio.toFixed(2)} < ${min}`,
              mode,
            ),
          );
        }
      }
    }
  }
  return issues;
}

// —— 画板引用 ——

const LOCAL_DEF = /(?<![\w-])--([\w-]+)\s*:/g;

/** 画板挂 `.sd-*` 取 web 档、挂 `.si-*` 取 ios 档；都没挂时按任一档存在判断。 */
function boardPlatform(content: string): Platform | undefined {
  if (/\bsd-(?:dark|light)\b/.test(content)) return "web";
  if (/\bsi-(?:dark|light)\b/.test(content)) return "ios";
  return undefined;
}

export interface BoardReferences {
  /** 引用到的 token（含拼接前缀，如 `tile-`）。 */
  readonly tokens: readonly string[];
  /** 只在画板本地定义的变量（如 `fill-grabber`），不是 token。 */
  readonly local: readonly string[];
  /** 既不是 token 也没在画板定义的变量。 */
  readonly missing: readonly string[];
  /** 画板本地重新定义的 token 同名变量（`--fg: #fff`），会盖掉生成样式表的值。 */
  readonly redefined: readonly string[];
}

export function classifyBoardReferences(
  board: SourceFile,
  entries: readonly TokenEntry[],
  sheetNames: readonly string[] = [],
): BoardReferences {
  const names = new Set([...entries.map((entry) => entry.name), ...sheetNames]);
  const defined = new Set([...board.content.matchAll(LOCAL_DEF)].map((match) => match[1] ?? ""));
  const refs = [...new Set(varRefs(board.content))].sort();
  const isToken = (ref: string) =>
    ref.endsWith("-") ? [...names].some((name) => name.startsWith(ref)) : names.has(ref);
  return {
    tokens: refs.filter(isToken),
    local: refs.filter((ref) => !isToken(ref) && defined.has(ref)),
    missing: refs.filter((ref) => !isToken(ref) && !defined.has(ref)),
    redefined: [...defined].filter((name) => names.has(name)).sort(),
  };
}

/** `sheetNames`：画板样式表额外产出、不属于颜色 token 的变量（圆角、字体）。 */
export function checkBoardReferences(
  boards: readonly SourceFile[],
  entries: readonly TokenEntry[],
  sheetNames: readonly string[] = [],
): TokenIssue[] {
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const issues: TokenIssue[] = [];
  for (const board of boards) {
    const { tokens, missing, redefined } = classifyBoardReferences(board, entries, sheetNames);
    for (const ref of missing) {
      issues.push(
        issue(
          "board-reference",
          ref,
          `${board.path} 引用 var(--${ref})：不是 token，画板里也没有定义`,
        ),
      );
    }
    const platform = boardPlatform(board.content);
    if (!platform) continue;
    for (const ref of tokens) {
      const entry = byName.get(ref);
      if (!entry || redefined.includes(ref)) continue;
      for (const mode of MODES.filter((candidate) => platformOf(candidate) === platform)) {
        const value = entry.values[mode];
        if (isAbsent(value)) {
          issues.push(
            issue(
              "board-reference",
              ref,
              `${board.path} 引用 var(--${ref})，但它在 ${mode} 档 absent（${value.absent}）`,
              mode,
            ),
          );
        }
      }
    }
  }
  return issues;
}

// —— 画板重定义 ——

/** 画板 → token 名 → 本地定义处数。只许变少。 */
export type RedefinitionBaseline = Readonly<Record<string, Readonly<Record<string, number>>>>;

export type RedefinitionBaselineRead =
  | { readonly ok: true; readonly boards: RedefinitionBaseline }
  | { readonly ok: false; readonly problem: string };

/** 画板名：文件名去掉目录和 `.dc.html`，与 literal-colors 基线同一口径。 */
export function boardName(path: string): string {
  return (path.split("/").pop() ?? path).replace(/\.dc\.html$/, "");
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 校验「分组 → token → 处数」基线文件：默认 `{ boards: { <画板>: { <token>: 正整数 } } }`；
 * 废弃引用基线用 `key = "files"`，分组是源码路径。
 */
export function parseRedefinitionBaseline(raw: unknown, key = "boards"): RedefinitionBaselineRead {
  if (!isRecord(raw) || !isRecord(raw[key])) {
    return { ok: false, problem: `要写成 { ${key}: { <分组>: { <token>: 处数 } } }` };
  }
  const boards: Record<string, Record<string, number>> = {};
  for (const [board, counts] of Object.entries(raw[key])) {
    if (!isRecord(counts)) return { ok: false, problem: `${key}.${board} 不是对象` };
    boards[board] = {};
    for (const [token, count] of Object.entries(counts)) {
      if (typeof count !== "number" || !Number.isInteger(count) || count <= 0) {
        return { ok: false, problem: `${key}.${board}.${token} 要是正整数` };
      }
      boards[board][token] = count;
    }
  }
  return { ok: true, boards };
}

/** 一张画板里每个 token 同名变量被本地定义的处数。 */
export function countBoardRedefinitions(
  board: SourceFile,
  entries: readonly TokenEntry[],
): Record<string, number> {
  const names = new Set(entries.map((entry) => entry.name));
  const counts: Record<string, number> = {};
  for (const match of board.content.matchAll(LOCAL_DEF)) {
    const name = match[1] ?? "";
    if (names.has(name)) counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
}

export function checkBoardRedefinitions(
  boards: readonly SourceFile[],
  entries: readonly TokenEntry[],
  baseline: RedefinitionBaseline,
): TokenIssue[] {
  const issues: TokenIssue[] = [];
  const seen = new Set<string>();
  for (const board of boards) {
    const name = boardName(board.path);
    seen.add(name);
    const counts = countBoardRedefinitions(board, entries);
    const allowed = baseline[name] ?? {};
    for (const [token, count] of Object.entries(counts)) {
      const limit = allowed[token] ?? 0;
      if (count <= limit) continue;
      issues.push(
        issue(
          "board-redefinition",
          token,
          `${board.path} 在本地重新定义了 token --${token}（${count} 处${limit > 0 ? `，基线只允许 ${limit} 处` : ""}）：删掉本地定义，用生成样式表的值；画板确实要别的值时改 token 源`,
        ),
      );
    }
    for (const [token, limit] of Object.entries(allowed)) {
      const count = counts[token] ?? 0;
      if (count < limit) {
        issues.push(
          issue(
            "board-redefinition",
            token,
            `${board.path} 本地重定义的 --${token} 已减少到 ${count} 处，基线还记着 ${limit} 处：运行 pnpm tokens:baseline 收紧`,
          ),
        );
      }
    }
  }
  for (const [name, counts] of Object.entries(baseline)) {
    if (seen.has(name)) continue;
    for (const token of Object.keys(counts)) {
      issues.push(
        issue(
          "board-redefinition",
          token,
          `基线里的画板 ${name} 不存在：运行 pnpm tokens:baseline 收紧`,
        ),
      );
    }
  }
  return issues;
}

/** 按当前画板收紧基线：每项取「基线处数」与「现有处数」的较小值，清零的删掉；永不放宽。 */
export function shrinkRedefinitionBaseline(
  baseline: RedefinitionBaseline,
  current: RedefinitionBaseline,
): RedefinitionBaseline {
  const boards: Record<string, Record<string, number>> = {};
  for (const [board, allowed] of Object.entries(baseline).toSorted(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const kept: Record<string, number> = {};
    for (const [token, count] of Object.entries(allowed).toSorted(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const now = Math.min(count, current[board]?.[token] ?? 0);
      if (now > 0) kept[token] = now;
    }
    if (Object.keys(kept).length > 0) boards[board] = kept;
  }
  return boards;
}

// —— 废弃引用 ——

export type DeprecatedTokens = Readonly<
  Record<string, { readonly replacement: string; readonly reason: string }>
>;

/** 一个文件里每个废弃 token 的引用处数：CSS 变量 `--x` / `--color-x` 与 Tailwind 工具类 `<前缀>-x`。 */
export function countDeprecatedReferences(
  source: SourceFile,
  deprecated: DeprecatedTokens,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const token of Object.keys(deprecated)) {
    const pattern = new RegExp(
      `(?<![\\w-])(?:--(?:color-)?|[a-z][\\w]*(?:-[\\w]+)*-)${escape(token)}(?![\\w-])`,
      "g",
    );
    const count = [...source.content.matchAll(pattern)].length;
    if (count > 0) counts[token] = count;
  }
  return counts;
}

/** 当前每个文件的废弃引用处数（`tokens:baseline` 收紧用）。 */
export function currentDeprecatedReferences(
  sources: readonly SourceFile[],
  deprecated: DeprecatedTokens,
): RedefinitionBaseline {
  const files: Record<string, Record<string, number>> = {};
  for (const source of sources) {
    const counts = countDeprecatedReferences(source, deprecated);
    if (Object.keys(counts).length > 0) files[source.path] = counts;
  }
  return files;
}

export function checkDeprecatedReferences(
  sources: readonly SourceFile[],
  deprecated: DeprecatedTokens,
  baseline: RedefinitionBaseline,
): TokenIssue[] {
  const issues: TokenIssue[] = [];
  const current = currentDeprecatedReferences(sources, deprecated);
  for (const [path, counts] of Object.entries(current)) {
    const allowed = baseline[path] ?? {};
    for (const [token, count] of Object.entries(counts)) {
      const limit = allowed[token] ?? 0;
      if (count <= limit) continue;
      const { replacement, reason } = deprecated[token] ?? { replacement: "", reason: "" };
      issues.push(
        issue(
          "deprecated-reference",
          token,
          `${path} 引用了 Web 已废弃的 ${token}（${count} 处${limit > 0 ? `，基线只允许 ${limit} 处` : ""}）：改用 ${replacement}（${reason}）`,
        ),
      );
    }
  }
  for (const [path, allowed] of Object.entries(baseline)) {
    for (const [token, limit] of Object.entries(allowed)) {
      const count = current[path]?.[token] ?? 0;
      if (count < limit) {
        issues.push(
          issue(
            "deprecated-reference",
            token,
            `${path} 对 ${token} 的引用已减少到 ${count} 处，基线还记着 ${limit} 处：运行 pnpm tokens:baseline 收紧`,
          ),
        );
      }
    }
  }
  return issues;
}

// —— 悬空 ——

function camel(name: string): string {
  return name.replace(/-([a-z0-9])/g, (_match, char: string) => char.toUpperCase());
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 一个 token 在源码里的引用形态：CSS 变量 `--x` / `--color-x`、Tailwind 工具类 `<前缀>-x`、
 * 字符串 `"x"`；阴影另有 `shadow-<档>`；mobile 另认 camelCase 键（`colors.fgMuted`、`.floating`、
 * 解构 `{ floating }`）。
 * 裸英文单词（`line`、`accent`）不算引用。
 */
function referencePatterns(entry: TokenEntry): { readonly any: RegExp; readonly mobile: RegExp } {
  const short = entry.kind === "shadow" ? elevationLevel(entry.name) : entry.name;
  const name = escape(entry.name);
  const forms = [
    `(?<![\\w-])(?:--(?:color-)?|[a-z][\\w]*(?:-[\\w]+)*-)${name}(?![\\w-])`,
    `["'\`]${name}["'\`]`,
    ...(entry.kind === "shadow" ? [`(?<![\\w-])shadow-${escape(short)}(?![\\w-])`] : []),
  ];
  const key = camel(short);
  const mobileForms = [
    ...forms,
    ...(key === short
      ? [`\\.${escape(key)}\\b`, `(?<=[{,]\\s*)${escape(key)}(?=\\s*[,}])`]
      : [`(?<![\\w$])\\.?${escape(key)}\\b`]),
  ];
  return { any: new RegExp(forms.join("|")), mobile: new RegExp(mobileForms.join("|")) };
}

export function checkDanglingTokens(
  entries: readonly TokenEntry[],
  sources: readonly SourceFile[],
  retained: Readonly<Record<string, string>>,
): TokenIssue[] {
  const byValue = new Set(
    entries.flatMap((entry) =>
      Object.values(entry.values).flatMap((value) =>
        typeof value === "string" ? varRefs(value) : [],
      ),
    ),
  );
  const issues: TokenIssue[] = [];
  for (const entry of entries) {
    const patterns = referencePatterns(entry);
    const used =
      byValue.has(entry.name) ||
      sources.some((source) =>
        (source.path.startsWith("apps/mobile/") ? patterns.mobile : patterns.any).test(
          source.content,
        ),
      );
    const reason = retained[entry.name];
    if (!used && reason === undefined) {
      issues.push(
        issue(
          "dangling",
          entry.name,
          `${entry.name} 没有被壳、组件库或画板引用：删掉，或在 RETAINED_TOKENS 写保留原因`,
        ),
      );
    } else if (used && reason !== undefined) {
      issues.push(
        issue(
          "dangling",
          entry.name,
          `${entry.name} 已有引用，删掉 RETAINED_TOKENS 里过期的保留原因`,
        ),
      );
    }
  }
  const names = new Set(entries.map((entry) => entry.name));
  for (const name of Object.keys(retained)) {
    if (!names.has(name)) {
      issues.push(issue("dangling", name, `RETAINED_TOKENS 写了不存在的 token ${name}`));
    }
  }
  return issues;
}

// —— 壳引用 ——

/** 带颜色取值的 Tailwind 工具类前缀；`border-t` 这类方向变体一并认。 */
const COLOR_UTILITY = String.raw`text|bg|border(?:-[xytblrse])?|ring(?:-offset)?|outline|fill|stroke|divide|placeholder|decoration|caret|from|via|to|shadow`;

const UTILITY_CLASS = new RegExp(
  String.raw`(?<![\w$.\-/])(${COLOR_UTILITY})-([a-z0-9][a-z0-9-]*)(?![\w-])(?!\s*[:(])`,
  "g",
);

/** 颜色工具类前缀后的非颜色取值：宽度、字号、对齐、线型、方向、关键字色等。 */
const NON_COLOR = new RegExp(
  "^(?:" +
    [
      String.raw`\d.*`,
      "px|xs|sm|md|lg|\\d?xl|none|inner|auto|full",
      "black|white|transparent|current|inherit",
      "left|center|right|justify|start|end|top|bottom",
      "wrap|nowrap|balance|pretty|ellipsis|clip",
      "solid|dashed|dotted|double|hidden|wavy|collapse|separate|inset|reverse",
      "offset(?:-.+)?|[xytblrse]",
      "cover|contain|fixed|local|scroll|no-repeat|repeat(?:-.+)?|(?:clip|origin|blend)-.+",
      "(?:linear|radial|conic|gradient)(?:-.+)?",
      "from-font",
    ].join("|") +
    ")$",
);

/** 壳里写定义的 CSS 变量：CSS 声明 `--x:` 与 style 对象键 `"--x":`。 */
const VAR_DEFINITION = /(?<![\w-])--([\w-]+)["'`]?\s*:/g;
const CSS_CLASS = /(?<![\w-])\.([a-z][\w-]*)/g;

/** Tailwind 自带、theme.css 不重复声明的主题变量。 */
const TAILWIND_BUILTIN_VARS = new Set(["spacing"]);

/** 归 design-tokens 管的变量命名空间：token 族与 theme.css 的 Tailwind 主题变量。 */
const TOKEN_NAMESPACE =
  /^(?:fg|surface|line|fill|status|accent|danger|tile|elevation|color|radius|shadow|ease|spacing|text|font|duration|z)(?:-|$)/;

/**
 * web 壳（含组件库与 Gallery）里的 Tailwind 颜色类和 `var(--x)` 必须指向 theme.css 里存在的变量。
 * Tailwind 对不认识的类静默不产出样式，改名漏网（`text-text-2`）只能靠这里发现。
 * 非 token 命名空间的变量（`--radix-*`）和壳自己定义的变量、CSS 类不管。
 */
export function checkShellReferences(
  sources: readonly SourceFile[],
  themeCss: string,
): TokenIssue[] {
  const themeVars = new Set([
    ...TAILWIND_BUILTIN_VARS,
    ...[...themeCss.matchAll(VAR_DEFINITION)].map((match) => match[1] ?? ""),
  ]);
  const local = new Set(
    sources.flatMap((source) =>
      [...source.content.matchAll(VAR_DEFINITION)].map((match) => match[1] ?? ""),
    ),
  );
  const cssClasses = new Set(
    sources
      .filter((source) => source.path.endsWith(".css"))
      .flatMap((source) => [...source.content.matchAll(CSS_CLASS)].map((match) => match[1] ?? "")),
  );
  const colors = [...themeVars].flatMap((name) =>
    name.startsWith("color-") ? [name.slice("color-".length)] : [],
  );
  const isColor = (suffix: string) =>
    suffix.endsWith("-")
      ? colors.some((color) => color.startsWith(suffix))
      : colors.includes(suffix);
  const validClass = (utility: string, suffix: string) =>
    isColor(suffix) ||
    NON_COLOR.test(suffix) ||
    (utility === "text" && themeVars.has(`text-${suffix}`)) ||
    (utility === "shadow" && themeVars.has(`shadow-${suffix}`)) ||
    // `fill-hover` 这类 token 名本身以工具类前缀开头，作为字符串出现时不是类。
    colors.includes(`${utility}-${suffix}`) ||
    cssClasses.has(`${utility}-${suffix}`);

  const issues: TokenIssue[] = [];
  for (const source of sources) {
    const seen = new Set<string>();
    const report = (token: string, message: string) => {
      if (seen.has(token)) return;
      seen.add(token);
      issues.push(issue("shell-reference", token, `${source.path} ${message}`));
    };
    for (const match of source.content.matchAll(UTILITY_CLASS)) {
      const [name, utility = "", suffix = ""] = match;
      if (!validClass(utility, suffix)) {
        report(name, `写了 ${name}：theme.css 里没有 --color-${suffix}，改用现有 token 类`);
      }
    }
    for (const ref of varRefs(source.content)) {
      if (TOKEN_NAMESPACE.test(ref) && !themeVars.has(ref) && !local.has(ref)) {
        report(`--${ref}`, `引用 var(--${ref})：theme.css 里没有这个变量`);
      }
    }
  }
  return issues;
}
