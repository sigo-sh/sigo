// @vitest-environment jsdom
// 快照剥离与可交互元素编号（SIGLA-2248 / 2250 接缝 D）：jsdom 没有布局，零尺寸一条交给 Playwright 真 Chromium 冒烟验；
// 这里验其余剥离规则、`⟦ref⟧` 编号（角色 + 可读名）与旧编号失效。
import { describe, expect, it } from "vitest";

import { snapshotPage } from "./snapshot";

function render(html: string) {
  document.title = "Fixture";
  document.body.innerHTML = html;
  return snapshotPage({ maxChars: 10_000, geometry: false });
}

describe("页面快照：剥离规则（SIGLA-2248）", () => {
  it("剥掉 script / style / noscript / template / hidden / aria-hidden / display:none / visibility:hidden", () => {
    const { text } = render(`
      <h1>Title</h1>
      <script>var secret = "SCRIPT";</script>
      <style>.x { color: red }</style>
      <noscript>NOSCRIPT</noscript>
      <template><p>TEMPLATE</p></template>
      <p hidden>HIDDEN_ATTR</p>
      <p aria-hidden="true">ARIA_HIDDEN</p>
      <p style="display:none">DISPLAY_NONE</p>
      <p style="visibility:hidden">VISIBILITY_HIDDEN</p>
      <p>Visible paragraph</p>`);
    expect(text).toBe("Title\nVisible paragraph");
  });

  it("块级换行、空白折叠；超过上限按字符裁", () => {
    expect(render("<div>a\n\n   b</div><div>c</div>").text).toBe("a b\nc");
    document.body.innerHTML = `<p>${"x".repeat(50)}</p>`;
    expect(snapshotPage({ maxChars: 10, geometry: false }).text).toBe("x".repeat(10));
  });

  it("头部带 URL 与标题", () => {
    expect(render("<p>x</p>")).toMatchObject({ url: location.href, title: "Fixture" });
  });
});

describe("页面快照：可交互元素编号（SIGLA-2250）", () => {
  it("链接 / 按钮 / 输入框 / 选择框编号，带角色与可读名；链接带绝对 href", () => {
    const result = render(`
      <p>See <a href="/post/1">the post</a></p>
      <button aria-label="Follow">Follow</button>
      <input name="email" placeholder="Email" value="me@example.com">
      <select name="country"><option value="us" selected>United States</option><option value="ca">Canada</option></select>`);

    expect(result.refs).toEqual([
      ["1", "link", "the post"],
      ["2", "button", "Follow"],
      ["3", "textbox", "Email"],
      ["4", "combobox", "country"],
    ]);
    expect(result.text).toContain(`⟦1⟧ link "the post" → ${location.origin}/post/1`);
    expect(result.text).toContain(`⟦2⟧ button "Follow"`);
    expect(result.text).toContain(`⟦3⟧ textbox "Email" = "me@example.com"`);
    expect(result.text).toContain(`⟦4⟧ combobox "country" options: us*|ca`);
    // 编号写进 DOM，供 act 按 ref 定位
    expect(document.querySelector('[data-sigla-ref="1"]')?.textContent).toBe("the post");
  });

  it("密码框不读值；隐藏 input 不编号；零宽内容不占编号", () => {
    const result = render(`
      <input type="password" name="password" value="hunter2">
      <input type="hidden" name="csrf" value="t">
      <button>Send</button>`);
    expect(result.text).not.toContain("hunter2");
    expect(result.refs.map(([ref, role]) => [ref, role])).toEqual([
      ["1", "textbox"],
      ["2", "button"],
    ]);
  });

  it("第二次快照换编号：旧 data-sigla-ref 先清掉（旧 ref 因此失效）", () => {
    render(`<button>Old</button>`);
    expect(document.querySelectorAll("[data-sigla-ref]")).toHaveLength(1);
    const next = render(`<p>No buttons here</p>`);
    expect(next.refs).toEqual([]);
    expect(document.querySelectorAll("[data-sigla-ref]")).toHaveLength(0);
  });

  it("不可见元素不占编号（aria-hidden / display:none）", () => {
    const result = render(`
      <button aria-hidden="true">Secret</button>
      <button style="display:none">Gone</button>
      <button>Visible</button>`);
    expect(result.refs).toEqual([["1", "button", "Visible"]]);
  });
});
