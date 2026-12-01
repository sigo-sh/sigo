import { DESKTOP_DEFAULTS, type ShortcutId, type ShortcutScope } from "./desktop-defaults.ts";

const SHORTCUT_SCOPE_LABELS: Record<ShortcutScope, string> = {
  workbench: "工作台",
  space: "Space",
  tab: "标签",
  pane: "窗格",
  terminal: "终端输入",
  search: "终端搜索",
  "pane-entry": "终端输出区",
};

/** 作用域定义来自匹配目录，文案由菜单、面板及设置复用。 */
export const SHORTCUT_ACTIONS: Readonly<
  Record<ShortcutId, readonly [label: string, target: string, condition: string]>
> = {
  "new-space": ["新建 Space", "当前电脑", "需要可用的 core"],
  "new-terminal": ["新建终端", "当前 Space", "需要可用的 Space"],
  "split-right": ["向右拆分", "当前窗格", "需要可编辑的终端窗格"],
  "split-down": ["向下拆分", "当前窗格", "需要可编辑的终端窗格"],
  "close-pane": ["关闭窗格（保留运行）", "当前窗格", "需要可编辑的终端窗格"],
  "close-tab": ["关闭标签（保留运行）", "当前标签", "需要可编辑的标签"],
  "end-terminal": ["结束终端", "当前终端", "需要可编辑的终端，执行前确认"],
  "previous-tab": ["上一个标签", "当前 Space", "需要可切换的标签"],
  "next-tab": ["下一个标签", "当前 Space", "需要可切换的标签"],
  "select-tab-1": ["选择标签 1", "当前 Space", "需要该位置有标签"],
  "select-tab-2": ["选择标签 2", "当前 Space", "需要该位置有标签"],
  "select-tab-3": ["选择标签 3", "当前 Space", "需要该位置有标签"],
  "select-tab-4": ["选择标签 4", "当前 Space", "需要该位置有标签"],
  "select-tab-5": ["选择标签 5", "当前 Space", "需要该位置有标签"],
  "select-tab-6": ["选择标签 6", "当前 Space", "需要该位置有标签"],
  "select-tab-7": ["选择标签 7", "当前 Space", "需要该位置有标签"],
  "select-tab-8": ["选择标签 8", "当前 Space", "需要该位置有标签"],
  "select-last-tab": ["选择最后一个标签", "当前 Space", "需要有标签"],
  "previous-pane": ["上一个窗格", "当前标签", "需要可切换的窗格"],
  "next-pane": ["下一个窗格", "当前标签", "需要可切换的窗格"],
  "focus-pane-left": ["切换到左侧窗格", "当前标签", "需要左侧有窗格"],
  "focus-pane-right": ["切换到右侧窗格", "当前标签", "需要右侧有窗格"],
  "focus-pane-up": ["切换到上方窗格", "当前标签", "需要上方有窗格"],
  "focus-pane-down": ["切换到下方窗格", "当前标签", "需要下方有窗格"],
  "toggle-pane-zoom": ["放大窗格或恢复拆分", "当前窗格", "需要有可拆分的窗格"],
  "move-tab": ["移动标签", "当前标签", "需要可移动的标签"],
  "resize-split": ["调整窗格大小", "当前窗格", "需要可调整的分屏"],
  "rename-tab": ["重命名标签", "当前标签", "需要可编辑的标签"],
  "terminal-search": ["搜索终端", "当前终端", "需要可搜索的终端输出"],
  "search-next": ["下一个匹配", "当前终端", "需要打开终端搜索且有匹配"],
  "search-previous": ["上一个匹配", "当前终端", "需要打开终端搜索且有匹配"],
  "command-palette": ["命令面板", "当前工作台", "需要打开工作台"],
  settings: ["设置", "当前客户端", "需要打开工作台"],
  "keyboard-settings": ["快捷键设置", "当前客户端", "需要打开工作台"],
  "toggle-sidebar": ["收起侧栏", "当前工作台", "需要有侧栏"],
  "next-attention": ["下一个等你处理", "当前 Inbox", "需要有另一个等你处理的终端"],
  copy: ["复制终端选区", "当前终端", "需要选区"],
  paste: ["粘贴纯文本", "当前终端", "需要终端输入和剪贴板权限"],
  "font-increase": ["增大终端字号", "当前窗格", "需要可调整的字号"],
  "font-decrease": ["减小终端字号", "当前窗格", "需要可调整的字号"],
  "font-reset": ["恢复默认终端字号", "当前窗格", "需要设置了窗格字号"],
  "scroll-page-up": ["向上翻页", "当前终端", "需要有可回看的历史"],
  "scroll-page-down": ["向下翻页", "当前终端", "需要有可回看的历史"],
  "scroll-top": ["滚到历史顶部", "当前终端", "需要有可回看的历史"],
  "scroll-bottom": ["滚到历史底部", "当前终端", "需要有可回看的历史"],
  "word-left": ["发送向左移一词", "当前终端", "传统键盘模式下发送编辑输入"],
  "word-right": ["发送向右移一词", "当前终端", "传统键盘模式下发送编辑输入"],
  "delete-word": ["发送删除前一词", "当前终端", "传统键盘模式下发送编辑输入"],
  "line-start": ["发送移到行首", "当前终端", "传统键盘模式下发送编辑输入"],
  "line-end": ["发送移到行尾", "当前终端", "传统键盘模式下发送编辑输入"],
  "delete-line": ["发送删除光标前的行内容", "当前终端", "传统键盘模式下发送编辑输入"],
  "leave-terminal-input": ["返回输出区", "当前终端", "需要焦点在终端输入区"],
  "enter-terminal-input": ["进入终端输入", "当前终端", "需要可用的终端和退出键"],
};

export function shortcutScopeLabel(id: ShortcutId): string {
  return SHORTCUT_SCOPE_LABELS[DESKTOP_DEFAULTS[id][0]];
}
