// 原生确认面文案 codegen（SIGLA-1501，父票 SIGLA-1492 决策 6）。
//
// 源头：`i18n/native-signing/<locale>.json`，一个 locale 一份，locale 全集取自 `@sigla/i18n-locales`（ADR-0094）。
// 产物：iOS `ios/NativeSigningStrings.swift` + Android `android/.../NativeSigningStrings.kt`，两份都入库。
//
// 🔴 为什么生成类型化源码而不是 `.strings` / `strings.xml`：
//  - 威胁模型是「运行时被攻破的 JS」：文案编译进原生二进制的常量，没有任何 bridge 方法能读写它；
//  - `NSLocalizedString` / `getString` 缺 key 时运行时静默回落（iOS 回 key 本身），做不到「缺 key ⇒ 构建失败」；
//    这里每个 locale 走一次全参数构造器，少一个参数 Swift / Kotlin 直接编译不过；
//  - Android library 的 `strings.xml` 会被 app 模块同名资源静默覆盖（资源合并），确认面文案不该有这条旁路。
//
// 用法：`pnpm --filter mobile native-strings:gen` 重新生成；`native-strings:check` 只比对、不写盘（CI 闸）。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE_DIR = join(MODULE_DIR, "i18n", "native-signing");
export const SWIFT_OUTPUT = join(MODULE_DIR, "ios", "NativeSigningStrings.swift");
export const KOTLIN_OUTPUT = join(
  MODULE_DIR,
  "android",
  "src",
  "main",
  "java",
  "pro",
  "sigla",
  "keyvault",
  "NativeSigningStrings.kt",
);

/**
 * 系统 locale 落不到受支持标签时的脚本 / 地区别名（小写）。语言级回落（`es-MX` → `es-LA`）按 `LOCALES` 顺序
 * 自动派生，这里只登记派生给不出正确答案的：繁体中文要落 zh-TW 而不是语言级第一个 zh-CN。
 */
export const LOCALE_ALIASES = {
  "zh-hant": "zh-TW",
  "zh-hk": "zh-TW",
  "zh-mo": "zh-TW",
  "zh-hans": "zh-CN",
};

const SECTIONS = ["strings", "fields", "actions"];
const IDENTIFIER = /^[a-z][A-Za-z0-9]*$/;
/** 动作 / 字段名会原样进 Swift / Kotlin 字符串字面量：只准 Rust 预览名会用到的字符（无 `\` `$` `"`）。 */
const LOOKUP_KEY = /^[A-Za-z][A-Za-z0-9:]*$/;

function fail(message) {
  throw new Error(`[native-strings] ${message}`);
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameKeys(actual, expected, where) {
  const missing = expected.filter((key) => !actual.includes(key));
  const extra = actual.filter((key) => !expected.includes(key));
  if (missing.length > 0) fail(`${where} 缺 key：${missing.join(", ")}`);
  if (extra.length > 0) fail(`${where} 多出 key（源头 en-US 没有）：${extra.join(", ")}`);
}

/**
 * 文案只准是纯文本：不留占位符（原生侧不做插值，值另行原样展示）、不留格式说明符与控制字符，
 * 首尾不带空白——译文里混进 `{amount}` / `%@` 之类，原生会把它原样念给用户。
 */
function checkText(value, where) {
  if (typeof value !== "string") fail(`${where} 不是字符串`);
  if (value.trim() === "") fail(`${where} 为空`);
  if (value !== value.trim()) fail(`${where} 首尾有空白`);
  if (/[{}%\\$]/.test(value))
    fail(`${where} 含占位符 / 格式说明符字符（{ } % \\ $）：${JSON.stringify(value)}`);
  // eslint-disable-next-line no-control-regex -- 本条就是要拦控制字符
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value)) fail(`${where} 含控制字符`);
}

function checkShape(catalog, where) {
  if (!isRecord(catalog)) fail(`${where} 顶层不是对象`);
  sameKeys(Object.keys(catalog), SECTIONS, where);
  for (const section of SECTIONS.filter((name) => name !== "actions")) {
    if (!isRecord(catalog[section])) fail(`${where}.${section} 不是对象`);
    for (const [key, value] of Object.entries(catalog[section]))
      checkText(value, `${where}.${section}.${key}`);
  }
  if (!isRecord(catalog.actions)) fail(`${where}.actions 不是对象`);
  for (const [action, entry] of Object.entries(catalog.actions)) {
    const at = `${where}.actions["${action}"]`;
    if (!isRecord(entry)) fail(`${at} 不是对象`);
    sameKeys(Object.keys(entry), ["title", "fields"], at);
    checkText(entry.title, `${at}.title`);
    if (!isRecord(entry.fields)) fail(`${at}.fields 不是对象`);
    for (const [field, value] of Object.entries(entry.fields))
      checkText(value, `${at}.fields.${field}`);
  }
}

/**
 * 校验全部 locale 的目录：locale 集合与清单双向相等；每份与源 locale 结构逐 key 相等；
 * 动作级覆盖只准覆盖已有的共享字段（覆盖一个不存在的字段名说明拼错了）。
 *
 * @param {Record<string, unknown>} catalogs locale → 解析后的 JSON
 * @param {readonly string[]} locales 受支持 locale，顺序同 `LOCALES`
 * @param {string} sourceLocale
 */
export function validateCatalogs(catalogs, locales, sourceLocale) {
  sameKeys(Object.keys(catalogs), [...locales], "native-signing 目录的 locale 集合");
  const source = catalogs[sourceLocale];
  checkShape(source, sourceLocale);
  for (const key of Object.keys(source.strings)) {
    if (!IDENTIFIER.test(key))
      fail(
        `${sourceLocale}.strings.${key} 不是 lowerCamelCase 标识符（会成为 Swift / Kotlin 属性名）`,
      );
  }
  for (const name of [...Object.keys(source.fields), ...Object.keys(source.actions)]) {
    if (!LOOKUP_KEY.test(name))
      fail(`${sourceLocale} 的动作 / 字段名 ${JSON.stringify(name)} 含非法字符`);
  }
  for (const [action, entry] of Object.entries(source.actions)) {
    for (const field of Object.keys(entry.fields)) {
      if (!(field in source.fields))
        fail(`${sourceLocale}.actions["${action}"].fields.${field} 覆盖了不存在的共享字段`);
    }
  }
  for (const locale of locales) {
    const catalog = catalogs[locale];
    checkShape(catalog, locale);
    for (const section of SECTIONS) {
      sameKeys(Object.keys(catalog[section]), Object.keys(source[section]), `${locale}.${section}`);
    }
    for (const action of Object.keys(source.actions)) {
      sameKeys(
        Object.keys(catalog.actions[action].fields),
        Object.keys(source.actions[action].fields),
        `${locale}.actions["${action}"].fields`,
      );
    }
  }
}

/** locale 标签 → Swift / Kotlin 常量名：`en-US` → `enUS` / `EN_US`。 */
function swiftName(locale) {
  const [language, ...rest] = locale.split("-");
  return language.toLowerCase() + rest.map((part) => part.toUpperCase()).join("");
}

function kotlinName(locale) {
  return locale.toUpperCase().replace(/-/g, "_");
}

/** 字符串字面量：校验已排除 `\` `$` 与控制字符，非 ASCII 统一转义，产物与编辑器 / 编码无关。 */
function swiftLiteral(value) {
  const escaped = [...value]
    .map((char) => {
      if (char === '"') return '\\"';
      const code = char.codePointAt(0);
      return code > 0x7e ? `\\u{${code.toString(16).toUpperCase()}}` : char;
    })
    .join("");
  return `"${escaped}"`;
}

function kotlinLiteral(value) {
  const escaped = [...value]
    .map((char) => {
      if (char === '"') return '\\"';
      const code = char.codePointAt(0);
      if (code <= 0x7e) return char;
      // Kotlin 只认 `\uXXXX`：BMP 外的字符拆成代理对
      return char
        .split("")
        .map((unit) => `\\u${unit.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`)
        .join("");
    })
    .join("");
  return `"${escaped}"`;
}

/** 回落表：精确标签 + 别名 + 每个语言子标签落到 `LOCALES` 里第一个同语言的 locale。 */
function fallbackTable(locales) {
  const table = new Map();
  for (const locale of locales) table.set(locale.toLowerCase(), locale);
  for (const [alias, target] of Object.entries(LOCALE_ALIASES)) {
    if (!locales.includes(target)) fail(`LOCALE_ALIASES 的 ${alias} 指向不受支持的 ${target}`);
    if (!table.has(alias)) table.set(alias, target);
  }
  for (const locale of locales) {
    const language = locale.split("-")[0].toLowerCase();
    if (!table.has(language)) table.set(language, locale);
  }
  return [...table.entries()];
}

const HEADER = [
  "生成物，勿手改（SIGLA-1501）。源头：modules/sigla-key-vault/i18n/native-signing/<locale>.json",
  "重新生成：pnpm --filter mobile native-strings:gen；CI 以 native-strings:check 比对源头与本文件。",
  "",
  "原生确认面文案编译进二进制常量，JS 运行时没有任何路径能读写它（父票 SIGLA-1492 决策 6）。",
  "动作 / 字段按 Rust `SigningPreview` 的原文名查；查不到（nil / null）= 不在放行表内，调用方必须失败关闭。",
];

/**
 * @param {Record<string, any>} catalogs 已过 `validateCatalogs`
 * @param {readonly string[]} locales
 * @param {string} sourceLocale
 */
export function renderSwift(catalogs, locales, sourceLocale) {
  const source = catalogs[sourceLocale];
  const stringKeys = Object.keys(source.strings);
  const lines = [
    ...HEADER.map((line) => (line ? `// ${line}` : "//")),
    "",
    "import Foundation",
    "",
  ];
  lines.push("struct NativeSigningStrings {");
  lines.push("  struct Action {");
  lines.push("    let title: String");
  lines.push("    /// 只放与共享字段标签不同的覆盖项。");
  lines.push("    let fieldLabels: [String: String]");
  lines.push("  }", "");
  for (const key of stringKeys) lines.push(`  let ${key}: String`);
  lines.push("  private let fieldLabels: [String: String]");
  lines.push("  private let actions: [String: Action]", "");
  lines.push("  /// Rust 放行表外的动作返回 nil：调用方必须失败关闭，不得拿原文顶替。");
  lines.push("  func title(forAction action: String) -> String? {");
  lines.push("    actions[action]?.title");
  lines.push("  }", "");
  lines.push("  /// 动作级覆盖优先，其次共享标签；动作本身不在表内则恒为 nil。");
  lines.push("  func label(forField field: String, action: String) -> String? {");
  lines.push("    guard let entry = actions[action] else { return nil }");
  lines.push("    return entry.fieldLabels[field] ?? fieldLabels[field]");
  lines.push("  }", "");
  lines.push(
    "  /// BCP-47 标签（`-` 或 `_` 分隔，大小写不敏感）→ 文案；依次试精确标签、语言-脚本、语言-地区、语言，最后回落源 locale。",
  );
  lines.push("  static func forLocale(_ tag: String) -> NativeSigningStrings {");
  lines.push(
    '    let parts = tag.replacingOccurrences(of: "_", with: "-").lowercased().split(separator: "-").map(String.init)',
  );
  lines.push(
    "    guard let language = parts.first else { return " + swiftName(sourceLocale) + " }",
  );
  lines.push(
    '    let candidates = [parts.joined(separator: "-")] + parts.dropFirst().map { "\\(language)-\\($0)" } + [language]',
  );
  lines.push("    for candidate in candidates {");
  lines.push(
    "      if let locale = fallback[candidate], let strings = byLocale[locale] { return strings }",
  );
  lines.push("    }");
  lines.push(`    return ${swiftName(sourceLocale)}`);
  lines.push("  }", "");
  lines.push("  private static let fallback: [String: String] = [");
  for (const [from, to] of fallbackTable(locales))
    lines.push(`    ${swiftLiteral(from)}: ${swiftLiteral(to)},`);
  lines.push("  ]", "");
  lines.push("  private static let byLocale: [String: NativeSigningStrings] = [");
  for (const locale of locales) lines.push(`    ${swiftLiteral(locale)}: ${swiftName(locale)},`);
  lines.push("  ]");
  for (const locale of locales) {
    const catalog = catalogs[locale];
    lines.push("", `  static let ${swiftName(locale)} = NativeSigningStrings(`);
    for (const key of stringKeys) lines.push(`    ${key}: ${swiftLiteral(catalog.strings[key])},`);
    lines.push("    fieldLabels: [");
    for (const field of Object.keys(source.fields)) {
      lines.push(`      ${swiftLiteral(field)}: ${swiftLiteral(catalog.fields[field])},`);
    }
    lines.push("    ],");
    lines.push("    actions: [");
    for (const action of Object.keys(source.actions)) {
      const entry = catalog.actions[action];
      const overrides = Object.keys(source.actions[action].fields);
      lines.push(`      ${swiftLiteral(action)}: Action(`);
      lines.push(`        title: ${swiftLiteral(entry.title)},`);
      if (overrides.length === 0) {
        lines.push("        fieldLabels: [:]");
      } else {
        lines.push("        fieldLabels: [");
        for (const field of overrides)
          lines.push(`          ${swiftLiteral(field)}: ${swiftLiteral(entry.fields[field])},`);
        lines.push("        ]");
      }
      lines.push("      ),");
    }
    lines.push("    ]");
    lines.push("  )");
  }
  lines.push("}", "");
  return lines.join("\n");
}

/**
 * @param {Record<string, any>} catalogs 已过 `validateCatalogs`
 * @param {readonly string[]} locales
 * @param {string} sourceLocale
 */
export function renderKotlin(catalogs, locales, sourceLocale) {
  const source = catalogs[sourceLocale];
  const stringKeys = Object.keys(source.strings);
  const lines = [
    ...HEADER.map((line) => (line ? `// ${line}` : "//")),
    "",
    "package pro.sigla.keyvault",
    "",
  ];
  lines.push("internal class NativeSigningStrings private constructor(");
  for (const key of stringKeys) lines.push(`  val ${key}: String,`);
  lines.push("  private val fieldLabels: Map<String, String>,");
  lines.push("  private val actions: Map<String, Action>,");
  lines.push(") {");
  lines.push("  /** `fieldLabels` 只放与共享字段标签不同的覆盖项。 */");
  lines.push(
    "  internal class Action(val title: String, val fieldLabels: Map<String, String>)",
    "",
  );
  lines.push("  /** Rust 放行表外的动作返回 null：调用方必须失败关闭，不得拿原文顶替。 */");
  lines.push("  fun title(action: String): String? = actions[action]?.title", "");
  lines.push("  /** 动作级覆盖优先，其次共享标签；动作本身不在表内则恒为 null。 */");
  lines.push("  fun label(field: String, action: String): String? {");
  lines.push("    val entry = actions[action] ?: return null");
  lines.push("    return entry.fieldLabels[field] ?: fieldLabels[field]");
  lines.push("  }", "");
  lines.push("  companion object {");
  lines.push(
    "    /** BCP-47 标签（`-` 或 `_` 分隔，大小写不敏感）→ 文案；依次试精确标签、语言-脚本、语言-地区、语言，最后回落源 locale。 */",
  );
  lines.push("    fun forLocale(tag: String): NativeSigningStrings {");
  lines.push(
    "      val parts = tag.replace('_', '-').lowercase().split(\"-\").filter { it.isNotEmpty() }",
  );
  lines.push(`      val language = parts.firstOrNull() ?: return ${kotlinName(sourceLocale)}`);
  lines.push(
    '      val candidates = listOf(parts.joinToString("-")) + parts.drop(1).map { "$language-$it" } + language',
  );
  lines.push("      for (candidate in candidates) {");
  lines.push("        val strings = FALLBACK[candidate]?.let { BY_LOCALE[it] }");
  lines.push("        if (strings != null) return strings");
  lines.push("      }");
  lines.push(`      return ${kotlinName(sourceLocale)}`);
  lines.push("    }");
  for (const locale of locales) {
    const catalog = catalogs[locale];
    lines.push("", `    val ${kotlinName(locale)} = NativeSigningStrings(`);
    for (const key of stringKeys)
      lines.push(`      ${key} = ${kotlinLiteral(catalog.strings[key])},`);
    lines.push("      fieldLabels = mapOf(");
    for (const field of Object.keys(source.fields)) {
      lines.push(`        ${kotlinLiteral(field)} to ${kotlinLiteral(catalog.fields[field])},`);
    }
    lines.push("      ),");
    lines.push("      actions = mapOf(");
    for (const action of Object.keys(source.actions)) {
      const entry = catalog.actions[action];
      const overrides = Object.keys(source.actions[action].fields);
      lines.push(`        ${kotlinLiteral(action)} to Action(`);
      lines.push(`          title = ${kotlinLiteral(entry.title)},`);
      if (overrides.length === 0) {
        lines.push("          fieldLabels = emptyMap(),");
      } else {
        lines.push("          fieldLabels = mapOf(");
        for (const field of overrides)
          lines.push(
            `            ${kotlinLiteral(field)} to ${kotlinLiteral(entry.fields[field])},`,
          );
        lines.push("          ),");
      }
      lines.push("        ),");
    }
    lines.push("      ),");
    lines.push("    )");
  }
  // 放在全部 locale 常量之后：companion 的属性按源序初始化，先引用后声明会读到 null
  lines.push("", "    private val FALLBACK: Map<String, String> = mapOf(");
  for (const [from, to] of fallbackTable(locales))
    lines.push(`      ${kotlinLiteral(from)} to ${kotlinLiteral(to)},`);
  lines.push("    )", "");
  lines.push("    private val BY_LOCALE: Map<String, NativeSigningStrings> = mapOf(");
  for (const locale of locales)
    lines.push(`      ${kotlinLiteral(locale)} to ${kotlinName(locale)},`);
  lines.push("    )");
  lines.push("  }");
  lines.push("}", "");
  return lines.join("\n");
}

export function readCatalogs(dir = SOURCE_DIR) {
  const catalogs = {};
  for (const file of readdirSync(dir)) {
    // 只认 `*.json`；`.DS_Store` 这类点文件跳过，其余杂文件报错（多半是放错位置的译文）
    if (file.startsWith(".")) continue;
    if (!file.endsWith(".json")) fail(`${relative(MODULE_DIR, join(dir, file))} 不是 .json`);
    const locale = file.slice(0, -".json".length);
    try {
      catalogs[locale] = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch (error) {
      fail(`${file} 不是合法 JSON：${error.message}`);
    }
  }
  return catalogs;
}

/** 读源头、校验、渲染。返回 `[产物路径, 内容]` 两项。 */
export async function build() {
  const { DEFAULT_LOCALE, SUPPORTED_LOCALES } = await import("@sigla/i18n-locales/manifest");
  const catalogs = readCatalogs();
  validateCatalogs(catalogs, SUPPORTED_LOCALES, DEFAULT_LOCALE);
  return [
    [SWIFT_OUTPUT, renderSwift(catalogs, SUPPORTED_LOCALES, DEFAULT_LOCALE)],
    [KOTLIN_OUTPUT, renderKotlin(catalogs, SUPPORTED_LOCALES, DEFAULT_LOCALE)],
  ];
}

async function main() {
  const check = process.argv.includes("--check");
  const outputs = await build();
  const stale = [];
  for (const [path, content] of outputs) {
    let current = null;
    try {
      current = readFileSync(path, "utf8");
    } catch {
      // 缺文件按陈旧处理
    }
    if (current === content) continue;
    if (check) stale.push(relative(process.cwd(), path));
    else writeFileSync(path, content);
  }
  if (stale.length > 0) {
    console.error(
      `[native-strings] 生成物与源头不一致：${stale.join(", ")}\n` +
        "改了 i18n/native-signing/*.json 却没重新生成？跑 pnpm --filter mobile native-strings:gen 后一并提交。",
    );
    process.exit(1);
  }
  console.warn(check ? "[native-strings] 生成物与源头一致" : "[native-strings] 已生成");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
