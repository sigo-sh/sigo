// lint-staged 配置：pre-commit 时对 staged 文件做格式化 + autofix
// 在 .husky/pre-commit 中直调 lint-staged（node_modules/.bin，不经 npx）

// 缓存策略：
//   - eslint cache 路径 node_modules/.cache/eslint/ 只归本配置（各包 lint task 已不用 eslint cache）
//     ESLint 9+ 把 inline --rule 纳入 cache key，跨 cwd 共享 cache 安全（不会被 warn 覆盖污染）
//   - 全仓 lint（turbo run lint → scripts/workspace-lint.mjs）不用 eslint 自身 cache，由 turbo 按包缓存
//   - prettier 用默认 cache 位置（cwd 下 node_modules/.cache/prettier/.prettier-cache）
//   - content 策略按文件 hash 失效，git checkout / pull 不会因 mtime 改变误失效

// 关于 explicit-any 的特殊处理：
//   pre-commit 把 no-explicit-any 降为 warn，让本地多次小步 commit 不被新增 any 阻塞。
//   真正的硬约束在 CI lint job（turbo run lint）：按 error 判红（ADR-0308）。

// 关于类型信息（ADR-0308 §2，提交 < 5s）：
//   pre-commit 的 eslint 不建 TS 类型程序（eslint.config.mjs 末尾的 SIGLA_ESLINT_SKIP_TYPES 快档），
//   type-aware 规则只在 CI lint job 跑。lint-staged 在本进程内起子进程，环境变量随之继承。
process.env.SIGLA_ESLINT_SKIP_TYPES = "1";

const PRETTIER_CACHE = "--cache --cache-strategy content";
const ESLINT_CACHE =
  "--cache --cache-location node_modules/.cache/eslint/ --cache-strategy content";

export default {
  "*.{ts,tsx,js,jsx,mjs,cjs}": [
    `prettier --write ${PRETTIER_CACHE} --ignore-unknown`,
    `eslint --fix ${ESLINT_CACHE} --rule '{"@typescript-eslint/no-explicit-any":"warn"}'`,
  ],
  "*.{json,yml,yaml,css,scss}": `prettier --write ${PRETTIER_CACHE} --ignore-unknown`,
  // ADR 撞号闸前移到提交：并行会话只本地提交、不 push，等到 CI 才暴露时号已被引用。
  // 扫整个目录（含别的会话未提交的文件），函数形式不追加文件参数。
  // 正文不可改闸（ADR-0333 §2）同样前移。基准不传，与本地 `pnpm check` 同一缺省：merge-base(origin/develop, HEAD)，
  // 取不到 origin/develop 才退回 HEAD（见 scripts/adr-frontmatter.mjs resolveBase）。
  // 不用 HEAD：分支里新写、还没合进 develop 的 accepted ADR 在 HEAD 上已存在，--base HEAD 会把它的正文也冻住，
  // 而「合入后不可改」的「合入」指进 develop。
  "docs/adr/*.md": () => [
    "node scripts/adr-number-collision.mjs",
    "node scripts/adr-immutable.mjs",
  ],
  // 旧品牌名零残留闸前移到提交（ADR-0304）：抓真实数据做 fixture 最容易带进旧名，等到 CI 才红就要返工。
  // 探针扫全部跟踪文件（~1s），函数形式不追加文件参数。
  "*": () => "node scripts/brand-residual-guard.mjs",
};
