import { setupI18n, type I18n } from "@lingui/core";

import type { Locale } from "@sigla/i18n-locales";

import type { PanelButton, PanelSection, PanelView } from "./addonContract";
import { catalogs } from "./catalogs";
import type {
  ActionCategory,
  ActionContent,
  ActionFieldKind,
  ConfirmScreen,
} from "./hardenedConfirm";

/** 等宽显示的参数：路径 / 命令 / URL 要逐字看清。 */
const MONOSPACE_FIELDS: ReadonlySet<ActionFieldKind> = new Set(["url", "path", "command", "cwd"]);

function categoryName(i18n: I18n, category: ActionCategory): string {
  switch (category) {
    case "browser":
      return i18n._(/* i18n */ { id: "Browser", message: "Browser" });
    case "files":
      return i18n._(/* i18n */ { id: "Files", message: "Files" });
    case "command":
      return i18n._(/* i18n */ { id: "Command", message: "Command" });
  }
}

function fieldLabel(i18n: I18n, kind: ActionFieldKind): string {
  switch (kind) {
    case "url":
      return i18n._(/* i18n */ { id: "URL", message: "URL" });
    case "element":
      return i18n._(/* i18n */ { id: "Element", message: "Element" });
    case "text":
      return i18n._(/* i18n */ { id: "Text to enter", message: "Text to enter" });
    case "path":
      return i18n._(/* i18n */ { id: "Path", message: "Path" });
    case "content":
      return i18n._(/* i18n */ { id: "Content", message: "Content" });
    case "command":
      return i18n._(/* i18n */ { id: "Command line", message: "Command line" });
    case "cwd":
      return i18n._(/* i18n */ { id: "Working directory", message: "Working directory" });
  }
}

function actionSections(i18n: I18n, action: ActionContent): PanelSection[] {
  const sections: PanelSection[] = [
    ...(action.userIntent === ""
      ? []
      : [
          {
            label: i18n._(/* i18n */ { id: "Your request", message: "Your request" }),
            text: action.userIntent,
            boxed: true,
          },
        ]),
    {
      label: i18n._(/* i18n */ { id: "Action type", message: "Action type" }),
      text: categoryName(i18n, action.category),
      boxed: true,
    },
    ...action.fields.map((field) => ({
      label: fieldLabel(i18n, field.kind),
      text: field.value,
      monospace: MONOSPACE_FIELDS.has(field.kind),
      boxed: true,
    })),
  ];
  if (action.background)
    sections.push({
      label: null,
      text: i18n._(
        /* i18n */ {
          id: "Runs in the background for up to 6 hours.",
          message: "Runs in the background for up to 6 hours.",
        },
      ),
      boxed: true,
      icon: "timer",
    });
  if (action.tainted)
    sections.push({
      label: null,
      warning: true,
      icon: "warning",
      text: i18n._(
        /* i18n */ {
          id: "This conversation has read outside content. This request may have been prompted by a web page or file.",
          message:
            "This conversation has read outside content. This request may have been prompted by a web page or file.",
        },
      ),
    });
  return sections;
}

/** 规格 §4.5 的风险文案（含 §9 的命令残余：本机 API key 仍能动钱）。 */
function trustRisk(i18n: I18n): PanelSection[] {
  return [
    {
      label: null,
      text: i18n._(
        /* i18n */ {
          id: "After this, the bot won't ask you before doing anything on this computer, including deleting files, running commands, posting on web pages, and sending messages or clicking buttons in apps you allowed. Exchange and wallet websites stay view-only, and Sigla's trading keys stay out of its reach.",
          message:
            "After this, the bot won't ask you before doing anything on this computer, including deleting files, running commands, posting on web pages, and sending messages or clicking buttons in apps you allowed. Exchange and wallet websites stay view-only, and Sigla's trading keys stay out of its reach.",
        },
      ),
    },
    {
      label: null,
      warning: true,
      icon: "warning",
      text: i18n._(
        /* i18n */ {
          id: "Commands can still use API keys stored on this computer, including exchange API keys that can move funds.",
          message:
            "Commands can still use API keys stored on this computer, including exchange API keys that can move funds.",
        },
      ),
    },
  ];
}

function screenBody(
  i18n: I18n,
  screen: ConfirmScreen,
): { title: string; sections: PanelSection[]; buttons: PanelButton[] } {
  const deny = i18n._(/* i18n */ { id: "Deny", message: "Deny" });
  const cancel = i18n._(/* i18n */ { id: "Cancel", message: "Cancel" });
  const trustThisComputer = i18n._(
    /* i18n */ { id: "Trust this computer", message: "Trust this computer" },
  );
  const trustQuestion = i18n._(
    /* i18n */ { id: "Trust this computer?", message: "Trust this computer?" },
  );
  switch (screen.kind) {
    case "action":
      return {
        title: i18n._(
          /* i18n */ {
            id: "{botName} wants to do this on your computer",
            message: "{botName} wants to do this on your computer",
            values: { botName: screen.action.botName },
          },
        ),
        sections: actionSections(i18n, screen.action),
        buttons: [
          { id: "trust", title: trustThisComputer, leading: true },
          { id: "deny", title: deny },
          {
            id: "allow_once",
            title: i18n._(/* i18n */ { id: "Allow once", message: "Allow once" }),
            primary: true,
          },
        ],
      };
    case "trust_step":
      return {
        title: trustQuestion,
        sections: [
          ...trustRisk(i18n),
          {
            label: null,
            text: i18n._(
              /* i18n */ {
                id: "The current request will also be allowed.",
                message: "The current request will also be allowed.",
              },
            ),
          },
        ],
        buttons: [
          { id: "deny", title: deny },
          {
            id: "confirm_trust",
            title: i18n._(/* i18n */ { id: "Trust and allow", message: "Trust and allow" }),
            primary: true,
          },
        ],
      };
    case "trust":
      return {
        title: trustQuestion,
        sections: trustRisk(i18n),
        buttons: [
          { id: "deny", title: cancel },
          { id: "confirm_trust", title: trustThisComputer, primary: true },
        ],
      };
    case "add_approver":
      return {
        title: i18n._(
          /* i18n */ {
            id: "Add {deviceName} as an approval phone?",
            message: "Add {deviceName} as an approval phone?",
            values: { deviceName: screen.deviceName },
          },
        ),
        sections: [
          {
            label: null,
            text: i18n._(
              /* i18n */ {
                id: "This phone will be able to approve or deny what the bot does on this computer.",
                message:
                  "This phone will be able to approve or deny what the bot does on this computer.",
              },
            ),
          },
        ],
        buttons: [
          { id: "deny", title: cancel },
          {
            id: "add",
            title: i18n._(/* i18n */ { id: "Add", message: "Add" }),
            primary: true,
          },
        ],
      };
  }
}

/** 按 locale 把一屏渲染成 addon 吃的本地化内容（不含 contentKey / 排队计数，由核心补）。 */
export function renderConfirmScreen(
  locale: Locale,
  screen: ConfirmScreen,
): Omit<PanelView, "contentKey" | "queueLabel"> {
  const i18n = setupI18n({ locale, messages: { [locale]: catalogs[locale] } });
  const expiresAt = screen.kind === "trust" ? null : screen.expiresAt;
  return {
    ...screenBody(i18n, screen),
    countdown:
      expiresAt === null
        ? null
        : {
            expiresAtMs: expiresAt,
            // addon 每秒把 `{time}` 换成 m:ss；这里把占位符原样留给它。
            template: i18n._(
              /* i18n */ {
                id: "Expires in {time}",
                message: "Expires in {time}",
                values: { time: "{time}" },
              },
            ),
          },
    rejectedHint: i18n._(
      /* i18n */ {
        id: "Click directly with your mouse.",
        message: "Click directly with your mouse.",
      },
    ),
    footer: i18n._(
      /* i18n */ {
        id: "If you use a screen reader or remote control, approve on your phone.",
        message: "If you use a screen reader or remote control, approve on your phone.",
      },
    ),
  };
}
