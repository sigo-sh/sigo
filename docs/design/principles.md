# 设计准则

只写原则，不写色值、尺寸等具体值。值在 [基础规范](./Foundations.dc.html)（画的是 `packages/design-tokens` 的规则）和各条[设计决策](./decisions/README.md)里。

- 追求极致的用户体验和视觉体验，界面要现代。
- Desktop / Web：卡片风格，尽量简洁，外壳走 Linear 式克制风格。
- Mobile：结合卡片风格，尽量遵守 iOS 27 规范（Android 按 Material 3）。
- 所有画板只用基础规范里的值（颜色、字阶、圆角、层级、间距）。新值先进 design-tokens，再进画板。基础规范里标了「新增 / 调整 / 废弃」的 token 来自窗格卡片方案，还没落地到代码。
