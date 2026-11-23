// package-by-feature.mjs — 装配层（apps/*/src/pages · screens）目录纪律的本地 ESLint 规则。
//
// 背景：ADR-0053 早就写了「大区块按域分子目录」+「页面区块之间禁互引」，但那是**纯文档约定**，
// 实测合规率 0/53（规则立于 2026-07-02，pages/prediction 的 53 个平铺文件全在 07-16~20 创建，
// 期间规则一直在 apps/web/AGENTS.md 里、每个 session 都在上下文中）。结论：这类「写文件时才发生
// 的决策」靠文档拦不住，必须机器化。见 .scratch/shell-package-by-feature/MAP.md。
//
// 设计要点：**不枚举面名、零配置漂移**。规则编码的是原则本身（兄弟不得互引），不是实例清单
// （browse↮detail↮mine↮deposit 这种 N² 表每加一个面就要手工补，本身就是会漂的硬编码——
// 正是 scripts/arch-scopes.mjs 立项要消灭的那类写法）。新增任何面 / 任何区块 / 任何壳，规则自动生效。
import path from "node:path";

/** 装配层根目录（相对仓库根）。其直接子目录 = 一个「区块」，区块内的子目录 = 「面」。 */
const DEFAULT_ROOTS = ["apps/web/src/pages", "apps/mobile/src/screens"];

/**
 * 抽屉目录名——按「文件**是什么**」而非「**为谁服务**」分桶，在装配层禁用。
 *
 * 前三个是经典的 package by layer 三件套；后五个是抽屉的常见马甲——ADR-0053 复盘旧 `src/app`
 * 时就把 `common/` `utils/` `state/` 并称「遗留抽屉」（各剩 1 文件的历史沉淀）。
 * 加它们是**零存量影响的纯预防**：装配层当前一个都不存在，堵的是下一次。
 *
 * ⚠️ 故意不含 `types/`：ADR-0010 在 context ui 层明确认可它（跨多文件共享、又不属 domain 的
 * UI 类型），语义有正当性，禁它会误伤。存疑的不进黑名单——假阳性毁探针可信度。
 */
const TYPE_BUCKETS = new Set([
  "components",
  "hooks",
  "utils",
  "helpers",
  "common",
  "misc",
  "shared",
  "state",
]);

const toPosix = (p) => p.split(path.sep).join("/");

/** 定位该文件所属的装配区块根（如 `.../pages/prediction`）；不在装配层内返回 null。 */
function findBlockRoot(filename, roots) {
  const posix = toPosix(filename);
  for (const root of roots) {
    const marker = `/${root}/`;
    const idx = posix.indexOf(marker);
    if (idx === -1) continue;
    const rest = posix.slice(idx + marker.length).split("/");
    // rest[0] 是区块名；长度 < 2 说明文件直接躺在 pages/ 下，不属于任何区块。
    if (rest.length < 2) return null;
    return posix.slice(0, idx + marker.length) + rest[0];
  }
  return null;
}

/** 把绝对路径换算成「相对区块根的路径段」；跑出区块外返回 null。 */
function segmentsOf(absPath, blockRoot) {
  const rel = toPosix(path.relative(blockRoot, absPath));
  if (rel === "" || rel.startsWith("..")) return null;
  return rel.split("/");
}

const noSiblingFaceImport = {
  meta: {
    type: "problem",
    docs: {
      description: "装配层区块内禁止兄弟目录互引；共享件须上提到最近共同祖先（package by feature）",
    },
    schema: [
      {
        type: "object",
        properties: { roots: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    messages: {
      siblingImport:
        "兄弟面禁互引：`{{srcFace}}/` 不得 import `{{tgtFace}}/` 的东西。" +
        "要共享就把它**上提到最近共同祖先**（本例：`{{ancestor}}/`），别横切。" +
        "判据与落点见同区块 AGENTS.md「新文件落哪」。",
    },
  },
  create(context) {
    const roots = context.options[0]?.roots ?? DEFAULT_ROOTS;
    const filename = context.filename ?? context.getFilename();
    const blockRoot = findBlockRoot(filename, roots);
    if (!blockRoot) return {};

    const srcDirSegs = segmentsOf(path.dirname(filename), blockRoot) ?? [];
    // 文件直接在区块根 → 它没有「面」，引任何后代都合法。
    if (srcDirSegs.length === 0) return {};

    const check = (sourceNode) => {
      const spec = sourceNode?.value;
      if (typeof spec !== "string" || !spec.startsWith(".")) return;

      const targetAbs = path.resolve(path.dirname(filename), spec);
      const tgtSegs = segmentsOf(targetAbs, blockRoot);
      if (!tgtSegs) return; // 引到区块外——由跨区块/跨 context 的既有铁律管，不在本规则职责内。

      const tgtDirSegs = tgtSegs.slice(0, -1); // 去掉模块名，只留目录路径
      const depth = Math.min(srcDirSegs.length, tgtDirSegs.length);

      for (let i = 0; i < depth; i++) {
        if (srcDirSegs[i] === tgtDirSegs[i]) continue;
        // 在第 i 层分叉，且双方在该层都还身处某个子目录中 → 横切兄弟。
        context.report({
          node: sourceNode,
          messageId: "siblingImport",
          data: {
            srcFace: srcDirSegs.slice(0, i + 1).join("/"),
            tgtFace: tgtDirSegs.slice(0, i + 1).join("/"),
            ancestor: srcDirSegs.slice(0, i).join("/") || path.basename(blockRoot),
          },
        });
        return;
      }
      // 循环走完没分叉 = 一方是另一方的祖先/后代，合法。
    };

    return {
      ImportDeclaration: (n) => check(n.source),
      // ⚠️ 动态 import 必须一并抓：本仓 PredictionPage 用 lazy(() => import("./facet/X")) 引三个
      // surface，重构期只 grep 静态 `from "..."` 完全漏掉，最后靠 tsc 才暴露。规则不能重蹈覆辙。
      ImportExpression: (n) => check(n.source),
      ExportNamedDeclaration: (n) => n.source && check(n.source),
      ExportAllDeclaration: (n) => n.source && check(n.source),
    };
  },
};

const noTypeBucketDir = {
  meta: {
    type: "problem",
    docs: {
      description: "装配层禁止 components/ hooks/ utils/ 这类按文件类型分桶的目录",
    },
    schema: [
      {
        type: "object",
        properties: { roots: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    messages: {
      typeBucket:
        "装配层禁类型桶目录 `{{bucket}}/`：按**文件类型**分桶（package by layer）是社区公认反模式——" +
        "每加一个特性都要同时改三个桶，且目录名不告诉你这页在干嘛。" +
        "改按**域/路由面**分（package by feature），判据见同区块 AGENTS.md。",
    },
  },
  create(context) {
    const roots = context.options[0]?.roots ?? DEFAULT_ROOTS;
    const filename = context.filename ?? context.getFilename();
    const blockRoot = findBlockRoot(filename, roots);
    if (!blockRoot) return {};

    const dirSegs = segmentsOf(path.dirname(filename), blockRoot) ?? [];
    const bucket = dirSegs.find((seg) => TYPE_BUCKETS.has(seg));
    if (!bucket) return {};

    return {
      Program(node) {
        context.report({ node, messageId: "typeBucket", data: { bucket } });
      },
    };
  },
};

export const packageByFeature = {
  rules: {
    "no-sibling-face-import": noSiblingFaceImport,
    "no-type-bucket-dir": noTypeBucketDir,
  },
};
