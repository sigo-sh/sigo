# Issue tracker：Multica

Sigo 的票在 Multica 的 `Sigo` 项目，票号 `SIGO-<n>`。项目 ID、状态 key、标签 UUID、命令和只读红线一律以 [Multica 约定](./multica.md) 为准，本文件只说明工程 skill 怎样映射到它。

## 各 skill 的写法

- **读票**：`multica issue get SIGO-<n> --output json`，评论用 `multica issue comment list <ID> --output json --compact`。
- **`/to-spec`**：spec 写到 `.scratch/<feature>/spec.md`，再开**父票**：

  ```sh
  multica issue create --project "$PROJECT" --title "<标题>" \
    --description-file .scratch/<feature>/spec.md --status todo
  ```

  然后加 `feat` 和 `ready-for-agent` 标签（标签命令要 UUID）。

- **`/to-tickets`**：每张票是父票的子票，`--parent <父票 ID> --stage <n>`。Multica 没有原生「被阻塞」链接：
  - 同一 stage 内的子票互不阻塞，可并行；
  - 跨 stage 的依赖由 stage 屏障保证，并在正文写一行 `Blocked by: SIGO-x, SIGO-y`；
  - 子票正文同样先写到 `.scratch/<feature>/issues/<n>.md`，用相对路径 `--description-file`。
- **`architecture-to-tickets`**：父票和子票分别按上面 `/to-spec`、`/to-tickets` 的写法创建，正文段落以该 skill 为准。
- **`/triage`**：读写 Multica 票；标签与状态映射见 [triage-labels.md](./triage-labels.md)。
- 写状态和正文时加 `--no-start`，避免顺手触发 agent 运行；只有大佬明确要开工时才去掉。

## 不要

- 不要用 GitHub Issues（`gh issue`），remote 虽在 GitHub，票不在那里。
- 不要硬编码项目或标签 ID；按 [Multica 约定](./multica.md) 现取。
