---
name: schema-docs
description: 数据字典（docs/data/<store>/）的生成与维护：结构从迁移自动提取，语义层（聚合 / 不变量 / 写路径 / 字段含义）由你复核补齐，产出 AI 读的 Markdown 和人读的 HTML。改了某个存储的迁移（如 apps/server/migrations/users/）、改了该存储的仓储写 SQL、要查或分享某个库的表结构文档、或要给新存储建数据字典时用。
---

# schema-docs

数据字典分两层，**单一事实源**各管一层：

| 层 | 文件 | 谁写 |
|---|---|---|
| 结构（表 / 字段 / 约束 / 索引 / 外键 / 触发器） | `docs/data/<store>/schema.json` | 脚本从迁移提取，不手改 |
| 语义（含义 / 聚合 / 不变量 / 生命周期 / 写路径 / 跨库 / 保留 / 敏感度 / 流程） | `docs/data/<store>/annotations.json` | 你 |
| 产物 | `<store>.md`（AI 读）· `<store>.html`（人读，内嵌全量 JSON） | 脚本渲染，不手改 |

`annotations.json` 的格式与每个字段的写法以 [`scripts/schema-docs/annotations.schema.json`](../../../scripts/schema-docs/annotations.schema.json) 为准，动笔前读它。已登记的存储见 `pnpm schema-docs list`，登记表在 `scripts/schema-docs/stores.mjs`。

## 步骤

1. **定存储并体检**：`pnpm schema-docs check <store>`。新存储先在 `stores.mjs` 登记，再 `pnpm schema-docs scaffold <store>` 生成带 `TODO` 的骨架；已有存储出现新字段时也用 scaffold 补占位。
   完成：拿到 check 输出的「结构变更」清单，它就是这次复核的范围。

2. **核对代码，补语义**：对结构变更里的每一项，以及 check 列出的每条缺失 / 悬空，读真实代码再写注解，不凭字段名猜。
   - 字段含义：写约束推不出的东西：NULL 代表什么、谁在什么时候写它。
   - 不变量：逐条标出 `enforcedBy`（`db` / `sql` / `domain` / `external`）以及具体的约束名或函数名。
   - 写路径：在 `contexts/<ctx>/src/infrastructure/` 里搜 `INSERT` / `UPDATE` / `DELETE`，确认每个写库方法都有一条记录，`writes` 与 SQL 实际写的表一致。
   - 保留策略：查 cron 清理函数，例如 USER_DB 的 `userMaintenance.ts`。
   - 术语定义只链接 `CONTEXT.md`，不在注解里复制一份。
   - 不写领域事件：内部事件总线已被 ADR 否决。

   完成：check 的「缺失」「悬空」两段为空；结构变更里的每一项在注解里都有对应改动，或者你确认它不影响语义；不剩任何 `TODO`。

3. **对齐并生成**：`pnpm schema-docs stamp <store>`，然后 `pnpm schema-docs build <store>`。
   完成：build 输出「✓ 语义层完整且已对齐」，并且没有关系图提示（表框重叠、标签压框）。有提示就改 `tables.<t>.layout` 坐标或缩短 `relations[].label`，再重新 build。

4. **交付**：`open docs/data/<store>/<store>.html` 给大佬看；需要分享链接时走 `sigla-pages` skill。

## 读文档

只是查表结构时，读 `docs/data/<store>/<store>.md`，不用跑任何命令。它的头部写着迁移指纹和「语义层是否已对齐」；显示未对齐，说明文档落后于迁移，回答时要先说明这一点。

## 当前范围

- `kind: "sql-dir"`：D1 迁移目录（`*.sql` 按文件名排序，不递归子目录）。
- `kind: "do-ts-array"`：DO SQLite 的 TS 迁移数组 `{ version, up(sql) }[]`（`migrations` 指 TS 文件，`export` 是数组名）。提取时 import 该模块，按 version 顺序重放 `up()` 实际发出的语句；`up()` 里读数据会报错。
- 全存储总览与登记规则：[`docs/data/README.md`](../../../docs/data/README.md)；建表约定：[`docs/data/CONVENTIONS.md`](../../../docs/data/CONVENTIONS.md)。`pnpm arch:data-dictionaries`（在 `arch:audit` 里）守「wrangler 声明的存储都登记、字典与迁移一致」——**改了迁移不重新 build 会报红**。
