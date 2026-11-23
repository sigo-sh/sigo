# 收尾核对

`audit.mjs` 核五项（界面票六项），只信 git 和 tracker（按票号前缀：`SIG-` → Multica，`SIGLA-` → Linear）的实际状态，不信子 session 的自述：

1. 有本票的提交：标题带票号、非 merge（正文里顺带提到的不算）
2. 工作区干净
3. AC 全勾（至少一条，且没有未勾）。合入闸 AC（含 `pnpm check` / `ci-ok` 的那条）不算缺项：子 session 只跑本票相关测试，这条由编排者第 5 步本地 `pnpm check` 绿后用 `tick-gate.mjs` 统一勾；`close.mjs` 也不勾它
4. 有证据 comment：正文含该提交的短 sha（Multica 用 `issue comment list --full` 读，已解决的讨论串也算）
5. tracker 状态分类为 `done`（Multica 看 `status_category`，不看状态名）；`in_review`（交人验收，ADR-0314）记 ⚠，不算缺项
6. 仅当提交改了壳的界面文件（`apps/{mobile,web,desktop}/{src,app}` 下非测试的 `.tsx` / `.css`）：证据 comment 带截图 / 录像路径或 Sigla Pages 链接

缺项时，脚本输出的「补发」就是要发给子 session 的单行指令，原样转发即可。一次补发合并所有缺项，不要分几轮发。

## 脚本核不了、要编排者自己看的

- **证据是否真实测**：第 6 项只核「有没有截图路径」，不核截图拍的是不是 AC 要的场景。只有「单测覆盖」的，算偏差，必须写在偏差小节里，不能当作已验证。
- **偏差是否合理**：偏差小节里「没做」的项，判断它是可接受的范围收缩，还是漏做。漏做的，补发让子 session 做完。
- **提交范围**：`git show --stat <sha>` 扫一眼，是否混进了无关改动或调试产物。
