import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * manifest 的 `fixture`：把一条记录指向能拿来对照的实现截图落点。
 * 每个前缀对应一种取图方式，`design:check` 校验落点真实存在。
 */
export const FIXTURE_PREFIXES = ["gallery", "mobile-gallery", "e2e", "manual"] as const;
export type FixturePrefix = (typeof FIXTURE_PREFIXES)[number];

export type FixtureTarget =
  | { kind: "gallery"; id: string }
  | { kind: "mobile-gallery"; component: string }
  | { kind: "e2e"; spec: string; title: string }
  | { kind: "manual"; skill: string };

export const WEB_GALLERY_CATALOG = "apps/web/src/gallery/catalog.ts";
export const MOBILE_GALLERY_ENTRIES = "apps/mobile/src/dev/gallery/entries";
export const SKILLS_DIR = ".agents/skills";

export type FixtureSources = {
  /** Web Gallery catalog 里的页 id。 */
  galleryIds: Set<string>;
  /** mobile Gallery 登记的组件名。 */
  mobileComponents: Set<string>;
  /** `.agents/skills/` 下的 skill 名。 */
  skills: Set<string>;
};

const PREFIX_BY_KIND = {
  gallery: "gallery",
  "mobile-gallery": "mobile-gallery",
  e2e: "e2e",
  manual: "manual",
} as const satisfies Record<FixtureTarget["kind"], FixturePrefix>;

/** 把 fixture 字符串渲染回能写进 manifest 和报错信息的形式。 */
export function formatFixture(target: FixtureTarget): string {
  const prefix = PREFIX_BY_KIND[target.kind];
  if (target.kind === "gallery") return `${prefix}:${target.id}`;
  if (target.kind === "mobile-gallery") return `${prefix}:${target.component}`;
  if (target.kind === "e2e") return `${prefix}:${target.spec}#${target.title}`;
  return `${prefix}:${target.skill}`;
}

const NON_EMPTY = /^\S+$/;

/** 解析 fixture 前缀和取值；格式错误时返回给人看的原因。 */
export function parseFixture(
  raw: string,
): { ok: true; target: FixtureTarget } | { ok: false; problem: string } {
  const separator = raw.indexOf(":");
  if (separator <= 0) {
    return {
      ok: false,
      problem: `fixture 要写成 <${FIXTURE_PREFIXES.join("|")}>:<取值>`,
    };
  }
  const prefix = raw.slice(0, separator);
  const value = raw.slice(separator + 1).trim();
  if (value === "") return { ok: false, problem: `fixture 的 ${prefix} 后面缺少取值` };
  switch (prefix) {
    case "gallery":
      return NON_EMPTY.test(value)
        ? { ok: true, target: { kind: "gallery", id: value } }
        : { ok: false, problem: `gallery 取值只能是一个 Gallery 页 id，收到 ${value}` };
    case "mobile-gallery":
      return NON_EMPTY.test(value)
        ? { ok: true, target: { kind: "mobile-gallery", component: value } }
        : { ok: false, problem: `mobile-gallery 取值只能是一个组件名，收到 ${value}` };
    case "e2e": {
      const hash = value.indexOf("#");
      const spec = (hash === -1 ? value : value.slice(0, hash)).trim();
      const title = (hash === -1 ? "" : value.slice(hash + 1)).trim();
      if (spec === "" || title === "") {
        return {
          ok: false,
          problem: "e2e 要写成 e2e:<仓库相对 spec 路径>#<用例标题>",
        };
      }
      return { ok: true, target: { kind: "e2e", spec, title } };
    }
    case "manual":
      return NON_EMPTY.test(value)
        ? { ok: true, target: { kind: "manual", skill: value } }
        : { ok: false, problem: `manual 取值只能是一个 skill 名，收到 ${value}` };
    default:
      return {
        ok: false,
        problem: `未知 fixture 前缀 ${prefix}（可用：${FIXTURE_PREFIXES.join("、")}）`,
      };
  }
}

function webGalleryIds(root: string): Set<string> {
  const path = join(root, WEB_GALLERY_CATALOG);
  if (!existsSync(path)) return new Set();
  const source = readFileSync(path, "utf8");
  return new Set([...source.matchAll(/\bid:\s*"([^"]+)"/g)].map((match) => match[1]!));
}

function mobileGalleryComponents(root: string): Set<string> {
  const dir = join(root, MOBILE_GALLERY_ENTRIES);
  if (!existsSync(dir)) return new Set();
  return new Set(
    readdirSync(dir)
      .filter((file) => file.endsWith(".tsx"))
      .flatMap((file) =>
        [...readFileSync(join(dir, file), "utf8").matchAll(/\bcomponent:\s*"(\w+)"/g)].map(
          (match) => match[1]!,
        ),
      ),
  );
}

function skillNames(root: string): Set<string> {
  const dir = join(root, SKILLS_DIR);
  if (!existsSync(dir)) return new Set();
  return new Set(
    readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, "SKILL.md")))
      .map((entry) => entry.name),
  );
}

/** 读校验 fixture 要用的三份目录；缺失时返回空集合，具体问题由对应检查报告。 */
export function readFixtureSources(root: string): FixtureSources {
  return {
    galleryIds: webGalleryIds(root),
    mobileComponents: mobileGalleryComponents(root),
    skills: skillNames(root),
  };
}

const TITLE_QUOTES = ['"', "'", "`"];

/** 用例标题必须以字符串字面量出现在 spec 里，避免 fixture 只是路径对、标题是编的。 */
function titleInSpec(root: string, spec: string, title: string): string | undefined {
  const path = join(root, spec);
  if (!existsSync(path)) return `Playwright 用例文件 ${spec} 不存在`;
  const source = readFileSync(path, "utf8");
  if (!TITLE_QUOTES.some((quote) => source.includes(`${quote}${title}${quote}`))) {
    return `${spec} 里找不到用例标题「${title}」`;
  }
  return undefined;
}

/** 校验 fixture 指向真实落点；返回空数组表示通过。 */
export function validateFixture(
  root: string,
  target: FixtureTarget,
  sources: FixtureSources,
): string[] {
  switch (target.kind) {
    case "gallery":
      return sources.galleryIds.has(target.id)
        ? []
        : [
            `Web Gallery 没有 id 为 ${target.id} 的页（${WEB_GALLERY_CATALOG}；可用：${[...sources.galleryIds].join("、") || "无"}）`,
          ];
    case "mobile-gallery":
      return sources.mobileComponents.has(target.component)
        ? []
        : [
            `mobile Gallery 没有组件 ${target.component}（${MOBILE_GALLERY_ENTRIES}；可用：${[...sources.mobileComponents].join("、") || "无"}）`,
          ];
    case "e2e": {
      const problem = titleInSpec(root, target.spec, target.title);
      return problem === undefined ? [] : [problem];
    }
    case "manual":
      return sources.skills.has(target.skill)
        ? []
        : [
            `skill ${target.skill} 不存在（${SKILLS_DIR}/<skill>/SKILL.md；可用：${[...sources.skills].join("、") || "无"}）`,
          ];
  }
}
