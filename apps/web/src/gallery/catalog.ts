// 组件 Gallery 目录（SIGO-136）：每条是一页，渲染组件库某一组件的全部状态。
// 本文件 React-free，Playwright（tooling/tests/gallery.spec.ts）直接读它枚举页面；
// 页面内容在 registry.tsx，按 id 一一对应（缺页或多页 tsc 报错）。

export const GALLERY_THEMES = ["light", "dark"] as const;
export type GalleryTheme = (typeof GALLERY_THEMES)[number];

/**
 * `open`：浮层没有受控 `open`（右键菜单、日期选择器），截图前由 Playwright 打开：
 * `click` 点 `[data-gallery-trigger]` 里的第一个按钮，`contextmenu` 右键 `[data-gallery-trigger]` 本身。
 */
export interface GalleryEntryMeta {
  readonly id: string;
  readonly title: string;
  readonly open?: "click" | "contextmenu";
}

export const GALLERY_ENTRIES = [
  { id: "accordion", title: "Accordion" },
  { id: "alert", title: "Alert" },
  { id: "alert-dialog", title: "AlertDialog" },
  { id: "flat-alert-dialog", title: "FlatAlertDialogContent" },
  { id: "aspect-ratio", title: "AspectRatio" },
  { id: "auto-height", title: "AutoHeight" },
  { id: "avatar", title: "Avatar" },
  { id: "badge", title: "Badge" },
  { id: "breadcrumb", title: "Breadcrumb" },
  { id: "button", title: "Button" },
  { id: "button-group", title: "ButtonGroup" },
  { id: "calendar", title: "Calendar" },
  { id: "card", title: "Card" },
  { id: "carousel", title: "Carousel" },
  { id: "chat-thread", title: "ChatThread" },
  { id: "checkbox", title: "Checkbox" },
  { id: "collapsible", title: "Collapsible" },
  { id: "command", title: "Command" },
  { id: "command-dialog", title: "CommandDialog" },
  { id: "context-menu", title: "ContextMenu", open: "contextmenu" },
  { id: "date-picker", title: "DatePicker" },
  { id: "date-picker-open", title: "DatePicker Open", open: "click" },
  { id: "dialog", title: "Dialog" },
  { id: "flat-dialog", title: "FlatDialogContent" },
  { id: "direction", title: "DirectionProvider" },
  { id: "drawer", title: "Drawer" },
  { id: "dropdown-menu", title: "DropdownMenu" },
  { id: "flat-dropdown-menu", title: "FlatDropdownMenuContent" },
  { id: "empty", title: "Empty" },
  { id: "field", title: "Field" },
  { id: "form", title: "Form" },
  { id: "hover-card", title: "HoverCard" },
  { id: "icon", title: "Icon" },
  { id: "input", title: "Input" },
  { id: "input-group", title: "InputGroup" },
  { id: "input-otp", title: "InputOTP" },
  { id: "item", title: "Item" },
  { id: "kbd", title: "Kbd" },
  { id: "label", title: "Label" },
  { id: "menubar", title: "Menubar" },
  { id: "message-composer", title: "MessageComposer" },
  { id: "native-select", title: "NativeSelect" },
  { id: "navigation-menu", title: "NavigationMenu" },
  { id: "number-field", title: "NumberField" },
  { id: "pagination", title: "Pagination" },
  { id: "pane-card", title: "PaneCard" },
  { id: "pane-card-chat", title: "PaneCard Chat View" },
  { id: "popover", title: "Popover" },
  { id: "portal-container", title: "PortalContainerProvider" },
  { id: "progress", title: "Progress" },
  { id: "radio-group", title: "RadioGroup" },
  { id: "ratio-slider", title: "RatioSlider" },
  { id: "request-card", title: "RequestCard" },
  { id: "resizable", title: "Resizable" },
  { id: "scroll-area", title: "ScrollArea" },
  { id: "segmented-toggle-group", title: "SegmentedToggleGroup" },
  { id: "select", title: "Select" },
  { id: "select-open", title: "Select Open" },
  { id: "flat-select-open", title: "FlatSelectContent" },
  { id: "separator", title: "Separator" },
  { id: "sheet", title: "Sheet" },
  { id: "sidebar", title: "Sidebar" },
  { id: "skeleton", title: "Skeleton" },
  { id: "slider", title: "Slider" },
  { id: "space-tile", title: "SpaceTile" },
  { id: "spinner", title: "Spinner" },
  { id: "split-sidebar", title: "SplitSidebar" },
  { id: "status-badge", title: "StatusDot / StatusLabel" },
  { id: "switch", title: "Switch" },
  { id: "tabs", title: "Tabs" },
  { id: "textarea", title: "Textarea" },
  { id: "toaster", title: "Toaster" },
  { id: "toggle", title: "Toggle" },
  { id: "toggle-group", title: "ToggleGroup" },
  { id: "tooltip", title: "Tooltip" },
  { id: "unread-title", title: "UnreadTitle" },
  { id: "data-table", title: "DataTable" },
  { id: "empty-state", title: "EmptyState" },
  { id: "filter-bar", title: "FilterBar" },
  { id: "list-row", title: "ListRow" },
  { id: "page-header", title: "PageHeader" },
  { id: "panel", title: "Panel" },
  { id: "settings", title: "Settings" },
] as const satisfies readonly GalleryEntryMeta[];

export type GalleryId = (typeof GALLERY_ENTRIES)[number]["id"];

/** Gallery 页地址（相对站点根）。 */
export function galleryPath(id: GalleryId, theme: GalleryTheme): string {
  return `/gallery.html?entry=${id}&theme=${theme}`;
}
