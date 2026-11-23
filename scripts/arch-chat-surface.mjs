#!/usr/bin/env node
// 统一聊天界面的三道架构闸（ADR-0365 §10，SIG-252）：
//
//   1. 消息正文只经 `RichText`：壳里不许引第三方 markdown / HTML 渲染器，`parseChatMarkdown` /
//      `completeStreamingMarkdown` 的产出只能喂给 `<RichText text={…}>`。安全白名单只在 `RichText` 一处守（ADR-0211 §4 / 0365 §1）。
//   2. 统一界面不 import 任何 context：`packages/widgets/src/chat`（web）与
//      `apps/mobile/src/ui/patterns/chat`（mobile，ADR-0331 §5 连 `@sigla/chat-kernel` 也不许，
//      结构类型在本目录 `chatTypes.ts`）只能依赖 uikit / 本目录。卡片、附件、来源文案一律插槽注入。
//   3. social ⊥ bot 渲染器：每壳的 bot 渲染面与 social 渲染面互不 import。共用的列表 / 骨架 / 滚动
//      机制住 `platform/chat/`（壳级服务，归属两端都不占），不走兼容层。
//
// 为什么不是 ESLint：第 1、3 条要看「调用点上下文」与「跨目录的整条 import 边」，per-file 的
// no-restricted-imports 只能按路径禁包名；第 2 条虽可按目录禁，但 flat config 同名块后写覆盖前写，
// 本仓已被同类问题咬过（见 scripts/arch-motion-seam.mjs 头注）。
//
// 用法：node scripts/arch-chat-surface.mjs
//       node scripts/arch-chat-surface.mjs --self-test   （红绿环，进 CI fixtures）
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");

/** 壳源码根（gate 1 / gate 3 的视野）。 */
const SHELL_SOURCE_DIRS = ["apps/web/src", "apps/mobile/src"];
/** 每壳的统一聊天界面（gate 1 / gate 2 的视野）。 */
const CHAT_UI_DIRS = ["packages/widgets/src/chat", "apps/mobile/src/ui/patterns/chat"];

/** 第三方 markdown / HTML 渲染器：正文只能由本仓的 `RichText` 画。 */
const MARKDOWN_RENDERER_RE =
  /^(?:react-markdown|marked|markdown-it|micromark|micromark-[\w-]+|commonmark|remark[\w-]*|rehype[\w-]*|@assistant-ui\/[\w-]+|streamdown)$/;
/** 消息正文的解析入口：产出只能喂 `<RichText text={…}>`。 */
const RICH_TEXT_PRODUCERS = ["parseChatMarkdown", "completeStreamingMarkdown"];

/**
 * 每壳的**消息渲染面**（不是整个功能目录——Chats 首页合法地复用会话列表行）：
 * - bot：bot 线程 / 卡片渲染器
 * - social：私信 / 群聊线程渲染器
 * 共用的聊天列表 / 骨架 / 滚动（`platform/chat`）与首页列表行不属于任一侧。
 */
const RENDER_FACES = {
  web: {
    bot: ["apps/web/src/platform/bot/thread/", "apps/web/src/pages/bot/chat/"],
    social: ["apps/web/src/pages/messages/"],
  },
  mobile: {
    bot: ["apps/mobile/src/screens/bot/chat/"],
    social: ["apps/mobile/src/screens/messages/"],
  },
};

const SOURCE_RE = /\.(?:ts|tsx)$/;
const SKIP_DIRS = new Set(["node_modules", "locales", "dist", ".turbo"]);

const isTestFile = (rel) => /\.(?:test|spec)\.tsx?$/.test(rel);
const isSourceFile = (rel) => SOURCE_RE.test(rel) && !isTestFile(rel) && !rel.endsWith(".d.ts");

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (SOURCE_RE.test(entry.name)) {
      out.push(path.relative(ROOT, full).split(path.sep).join("/"));
    }
  }
  return out;
}

/** 仓库内的 context 包名（`contexts/social` → `@sigla/social`），动态枚举，新开 context 自动生效。 */
function contextPackageNames() {
  const dir = path.join(ROOT, "contexts");
  return new Set(
    fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .filter((entry) => fs.existsSync(path.join(dir, entry.name, "package.json")))
      .map((entry) => `@sigla/${entry.name}`),
  );
}

/** 抽出一个文件的 import 说明符（静态 / 动态 / re-export / require）。 */
function importSpecifiers(text) {
  const specs = [];
  for (const re of [
    /(?:^|[^\w$.])import\s+(?:type\s+)?[\w*{][^;]*?from\s+["']([^"']+)["']/g,
    /(?:^|[^\w$.])export\s+(?:type\s+)?[\w*{][^;]*?from\s+["']([^"']+)["']/g,
    /import\s*\(\s*["']([^"']+)["']\s*\)/g,
    /require\s*\(\s*["']([^"']+)["']\s*\)/g,
    /(?:^|[^\w$.])import\s+["']([^"']+)["']/g,
  ]) {
    let match;
    while ((match = re.exec(text)) !== null) specs.push(match[1]);
  }
  return specs;
}

/** 解析一个说明符到仓库相对路径（只解析相对路径与 `@/` 别名）；解析不到返回 null。 */
function resolveSpecifier(fromFile, spec) {
  let base = null;
  if (spec.startsWith(".")) base = path.resolve(path.dirname(path.join(ROOT, fromFile)), spec);
  else if (spec.startsWith("@/")) base = path.join(ROOT, "apps/web/src", spec.slice(2));
  else return null;
  const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return path.relative(ROOT, candidate).split(path.sep).join("/");
    }
  }
  return path.relative(ROOT, base).split(path.sep).join("/");
}

const under = (file, prefix) => file === prefix.slice(0, -1) || file.startsWith(prefix);

/** gate 1：正文只经 RichText。 */
export function checkRichTextOnly(files, { shellFiles }) {
  const violations = [];
  const scanned = new Set([
    ...shellFiles,
    ...[...files.keys()].filter((f) => CHAT_UI_DIRS.some((d) => under(f, d))),
  ]);
  for (const file of scanned) {
    const text = files.get(file);
    for (const spec of importSpecifiers(text)) {
      if (MARKDOWN_RENDERER_RE.test(spec)) {
        violations.push({
          gate: "richtext-only",
          file,
          reason: `import 了第三方 markdown 渲染器 "${spec}"——正文只准经本仓 RichText（ADR-0365 §10）`,
        });
      }
    }
    for (const producer of RICH_TEXT_PRODUCERS) {
      const re = new RegExp(`\\b${producer}\\s*\\(`, "g");
      let match;
      while ((match = re.exec(text)) !== null) {
        if (!insideRichTextTextProp(text, match.index)) {
          violations.push({
            gate: "richtext-only",
            file,
            reason: `${producer}() 的产出没喂给 <RichText text={…}>——正文只准经 RichText（ADR-0365 §10）`,
          });
        }
      }
    }
  }
  return violations;
}

/** 调用点是否落在 `<RichText ... text={ … }>` 里（配对花括号，允许跨行）。 */
function insideRichTextTextProp(text, index) {
  const before = text.slice(0, index);
  const open = before.lastIndexOf("text={");
  if (open < 0) return false;
  const tagStart = before.lastIndexOf("<", open);
  if (tagStart < 0 || !/^<RichText\b/.test(before.slice(tagStart, open))) return false;
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) return index > open && index < i;
    }
  }
  return false;
}

/** gate 2：统一界面不 import 任何 context。 */
export function checkChatUiIsolation(files, contexts) {
  const violations = [];
  for (const dir of CHAT_UI_DIRS) {
    for (const file of files.keys()) {
      if (!under(file, dir) || !isSourceFile(file)) continue;
      const text = files.get(file);
      for (const spec of importSpecifiers(text)) {
        const pkg = spec
          .split("/")
          .slice(0, spec.startsWith("@") ? 2 : 1)
          .join("/");
        if (contexts.has(pkg)) {
          violations.push({
            gate: "chat-ui-isolation",
            file,
            reason: `统一界面 import 了 context 包 "${spec}"——只准依赖 uikit / 本目录（ADR-0365 §10）`,
          });
          continue;
        }
        const resolved = resolveSpecifier(file, spec);
        if (resolved !== null && /^contexts\/[^/]+\//.test(resolved)) {
          violations.push({
            gate: "chat-ui-isolation",
            file,
            reason: `统一界面相对 import 进了 context（"${spec}" → ${resolved}）——只准依赖 uikit / 本目录（ADR-0365 §10）`,
          });
        }
      }
    }
  }
  return violations;
}

/** gate 3：social ⊥ bot 渲染器。 */
export function checkSourceRenderers(files, renderFaces = RENDER_FACES) {
  const violations = [];
  for (const shell of Object.keys(renderFaces)) {
    const { bot, social } = renderFaces[shell];
    for (const file of files.keys()) {
      if (!isSourceFile(file)) continue;
      const inBot = bot.some((prefix) => under(file, prefix));
      const inSocial = social.some((prefix) => under(file, prefix));
      if (!inBot && !inSocial) continue;
      const opposite = inBot ? social : bot;
      const self = inBot ? "bot" : "social";
      const other = inBot ? "social" : "bot";
      for (const spec of importSpecifiers(files.get(file))) {
        const resolved = resolveSpecifier(file, spec);
        const target = resolved ?? spec;
        if (opposite.some((prefix) => under(target, prefix))) {
          violations.push({
            gate: "renderers-disjoint",
            file,
            reason: `${self} 渲染面 import 了 ${other} 渲染器（"${spec}"）——共用件上提到 platform/chat/（ADR-0365 §10）`,
          });
        }
      }
    }
  }
  return violations;
}

function readFiles(paths) {
  return new Map(paths.map((file) => [file, fs.readFileSync(path.join(ROOT, file), "utf8")]));
}

export function auditRepo() {
  const shellFiles = [];
  for (const dir of SHELL_SOURCE_DIRS) shellFiles.push(...walk(path.join(ROOT, dir)));
  const chatFiles = [];
  for (const dir of CHAT_UI_DIRS) chatFiles.push(...walk(path.join(ROOT, dir)));
  const files = readFiles([...new Set([...shellFiles, ...chatFiles])]);
  const contexts = contextPackageNames();
  return [
    ...checkRichTextOnly(files, { shellFiles }),
    ...checkChatUiIsolation(files, contexts),
    ...checkSourceRenderers(files),
  ];
}

// ── 红绿环（--self-test）─────────────────────────────────────────────────────

function selfTest() {
  const failures = [];
  const checks = [];
  const record = (label, ok, detail) => {
    checks.push({ label, ok });
    if (!ok) failures.push(`${label} — ${detail}`);
  };

  const redCases = [
    {
      label: "gate 1 红：壳里引第三方 markdown 渲染器",
      run: () =>
        checkRichTextOnly(
          new Map([
            [
              "apps/web/src/pages/messages/__fixture__/MarkdownProbe.tsx",
              'import ReactMarkdown from "react-markdown";\n\nexport const Probe = () => <ReactMarkdown />;\n',
            ],
          ]),
          { shellFiles: ["apps/web/src/pages/messages/__fixture__/MarkdownProbe.tsx"] },
        ),
      gate: "richtext-only",
    },
    {
      label: "gate 1 红：markdown 产出没经 RichText",
      run: () =>
        checkRichTextOnly(
          new Map([
            [
              "apps/web/src/pages/messages/__fixture__/RawBodyProbe.tsx",
              'import { parseChatMarkdown } from "@sigla/chat-kernel";\n\nexport const Probe = ({ text }: { text: string }) => <div>{parseChatMarkdown(text)}</div>;\n',
            ],
          ]),
          { shellFiles: ["apps/web/src/pages/messages/__fixture__/RawBodyProbe.tsx"] },
        ),
      gate: "richtext-only",
    },
    {
      label: "gate 2 红：统一界面 import context",
      run: () =>
        checkChatUiIsolation(
          new Map([
            [
              "packages/widgets/src/chat/__fixture__/ImportsContext.tsx",
              'import { useDmInbox } from "@sigla/social";\n\nexport const Probe = () => useDmInbox;\n',
            ],
          ]),
          new Set(["@sigla/social"]),
        ),
      gate: "chat-ui-isolation",
    },
    {
      label: "gate 3 红：social 渲染面 import bot 渲染器",
      run: () =>
        checkSourceRenderers(
          new Map([
            [
              "apps/web/src/pages/messages/__fixture__/RendererProbe.tsx",
              'import { BotThread } from "@/platform/bot/thread/BotThread";\n\nexport const Probe = BotThread;\n',
            ],
          ]),
        ),
      gate: "renderers-disjoint",
    },
    {
      label: "gate 3 红：bot 渲染面相对 import social 渲染器",
      run: () =>
        checkSourceRenderers(
          new Map([
            [
              "apps/mobile/src/screens/bot/chat/__fixture__/RendererProbe.tsx",
              'import { DmThread } from "../../../messages/DmThread";\n\nexport const Probe = DmThread;\n',
            ],
          ]),
        ),
      gate: "renderers-disjoint",
    },
  ];

  for (const testCase of redCases) {
    const violations = testCase.run();
    record(
      testCase.label,
      violations.some((violation) => violation.gate === testCase.gate),
      JSON.stringify(violations),
    );
  }

  const greenCases = [
    {
      label: "gate 1 绿：正文经 <RichText text={parseChatMarkdown(…)}>",
      run: () =>
        checkRichTextOnly(
          new Map([
            [
              "apps/web/src/pages/messages/__fixture__/RichTextProbe.tsx",
              'import { parseChatMarkdown } from "@sigla/chat-kernel";\nimport { RichText } from "@sigla/widgets/chat";\n\nexport const Probe = ({ text }: { text: string }) => <RichText text={parseChatMarkdown(text)} />;\n',
            ],
          ]),
          { shellFiles: ["apps/web/src/pages/messages/__fixture__/RichTextProbe.tsx"] },
        ),
    },
    {
      label: "gate 2 绿：统一界面只依赖 chat-kernel / uikit / 本目录",
      run: () =>
        checkChatUiIsolation(
          new Map([
            [
              "packages/widgets/src/chat/__fixture__/Clean.tsx",
              'import type { ChatMessageView } from "@sigla/chat-kernel";\nimport { cn } from "@sigla/uikit";\nimport { Bubble } from "../Bubble";\n\nexport const Probe = (view: ChatMessageView) => cn(String(view.id), String(Bubble));\n',
            ],
          ]),
          new Set(["@sigla/social", "@sigla/bot"]),
        ),
    },
    {
      label: "gate 3 绿：两端共用 platform/chat 的列表",
      run: () =>
        checkSourceRenderers(
          new Map([
            [
              "apps/web/src/pages/messages/__fixture__/Clean.tsx",
              'import { ThreadList } from "@/platform/chat/ThreadList";\n\nexport const Probe = ThreadList;\n',
            ],
          ]),
        ),
    },
  ];

  for (const testCase of greenCases) {
    const violations = testCase.run();
    record(testCase.label, violations.length === 0, JSON.stringify(violations));
  }

  if (failures.length > 0) {
    console.error(`✗ arch-chat-surface self-test ${failures.length}/${checks.length} 失败：`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  process.stdout.write(`✓ arch-chat-surface self-test ${checks.length}/${checks.length} 绿\n`);
}

if (process.argv.includes("--self-test")) {
  selfTest();
} else {
  const violations = auditRepo();
  if (violations.length > 0) {
    console.error(`✗ 统一聊天界面架构闸（ADR-0365 §10）${violations.length} 处违规：\n`);
    for (const violation of violations) {
      console.error(`  [${violation.gate}] ${violation.file}\n    ${violation.reason}`);
    }
    console.error(
      "\n修法：正文走 RichText；统一界面把来源件换成插槽 / props；social 与 bot 的共用渲染件上提到 platform/chat/。\n",
    );
    process.exit(1);
  }
  process.stdout.write(
    "✓ 统一聊天界面：正文只经 RichText、统一界面零 context 依赖、social ⊥ bot 渲染器\n",
  );
}
