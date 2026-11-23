// Bot tab 顶栏（SIGLA-1654；SIGLA-1673 随列表首页改版，稿 `mobile-bot`；SIGLA-1696 起原生导航栏，iOS 26+ 透明玻璃头）。
// SIGLA-2356 照稿还原为**一行 inline 顶栏**（ADR-0286 §2）：左头像触发件 · 居中标题「Chats」· 右槽玻璃圆键「+」，
// 不再是大标题折叠（原 SIGLA-2072 的 `Header large`）。
// SIGLA-2355 起「+」是**所有新建入口的唯一一处**（ADR-0286 §2 / §4）：New bot / Browse templates / New message /
// New group / Scan to log in；私信与建群接现有社交流程（建群直接以建群表单态打开 New message sheet）。
// 不再有 Blockie 设置入口与运行态胶囊——bot 几乎恒为运行中，胶囊会与行内异常红字自相矛盾；
// 全部暂停 / 恢复只在 Settings › Bot，暂停期间由列表顶横幅提示（`BotPausedBanner`）。
// 本机读取那几帧（`pending`）不画标题：下一帧多半就是列表，大标题一闪再换反而是跳变（ADR-0240）。
// SIGLA-2135：tab 改名 Chats（Bot 线程 + 私信一个列表）。其余门态只显示大标题「Chats」。
import { Platform, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { ActionMenu, Header, Icon, supportsLiquidGlass } from "../../ui";
import { DrawerAvatarTrigger } from "../navigation/drawer/DrawerAvatarTrigger";

type NewAction = "new" | "templates" | "message" | "group" | "scan";

// iOS 26+ 栏按钮由系统包成玻璃圆（ADR-0203 决策 3）：宿主布局框 36，玻璃向外扩 4 画成视觉 44×44（SIGLA-1718 像素量），
// 本件只给字形；旧系统与 Android 自绘 40 灰圆。
const GLASS = supportsLiquidGlass(Platform);
const CIRCLE = GLASS ? 36 : 40;

// 左槽 = 全局抽屉触发件（ADR-0286 §4，SIGLA-2351），各门态都在：pending 也能点开抽屉。
const DRAWER_TRIGGER = <DrawerAvatarTrigger testID="drawer-trigger-bot" />;

/** 「+」动作菜单（SIGLA-1955，SIGLA-2355 扩成五项）；触发件是纯视觉圆键，点按由菜单自己接。 */
function NewMenu({
  onNewBot,
  onBrowseTemplates,
  onNewMessage,
  onNewGroup,
  onScan,
}: {
  onNewBot: () => void;
  onBrowseTemplates: () => void;
  onNewMessage: () => void;
  onNewGroup: () => void;
  onScan: () => void;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const handlers: Record<NewAction, () => void> = {
    new: onNewBot,
    templates: onBrowseTemplates,
    message: onNewMessage,
    group: onNewGroup,
    scan: onScan,
  };
  return (
    <ActionMenu<NewAction>
      testID="bot-new"
      title={t({ message: "New", context: "new-chat" })}
      accessibilityLabel={t({ message: "New", context: "new-chat" })}
      actions={[
        { key: "new", label: t`New bot`, systemImage: "plus" },
        { key: "templates", label: t`Browse templates`, systemImage: "sparkles" },
        { key: "message", label: t`New message`, systemImage: "square.and.pencil" },
        { key: "group", label: t`New group`, systemImage: "person.2" },
        { key: "scan", label: t`Scan to log in`, systemImage: "qrcode.viewfinder" },
      ]}
      onAction={(key) => handlers[key]()}
    >
      <View
        style={{ width: CIRCLE, height: CIRCLE }}
        className={`items-center justify-center rounded-full ${GLASS ? "" : "bg-fill-2"}`}
      >
        <Icon name="add" size={22} color={colors.foreground} />
      </View>
    </ActionMenu>
  );
}

export function BotTopBar({
  pending,
  onNewBot,
  onBrowseTemplates,
  onNewMessage,
  onNewGroup,
  onScan,
}: {
  /** 还在读本机身份 / 会话 / 快照。 */
  pending?: boolean;
  /** 列表态才给五项：右槽「+」菜单（ADR-0286 §2）。 */
  onNewBot?: () => void;
  onBrowseTemplates?: () => void;
  onNewMessage?: () => void;
  onNewGroup?: () => void;
  onScan?: () => void;
}) {
  const { t } = useLingui();
  const title = t({ message: "Chats", context: "bottom-navigation" });
  // 读本机那几帧与就绪态同一套版式，标题不闪（ADR-0240）。
  if (pending) return <Header border={false} title={title} left={DRAWER_TRIGGER} />;
  if (
    onNewBot !== undefined &&
    onBrowseTemplates !== undefined &&
    onNewMessage !== undefined &&
    onNewGroup !== undefined &&
    onScan !== undefined
  ) {
    return (
      <Header
        border={false}
        title={title}
        left={DRAWER_TRIGGER}
        right={
          <NewMenu
            onNewBot={onNewBot}
            onBrowseTemplates={onBrowseTemplates}
            onNewMessage={onNewMessage}
            onNewGroup={onNewGroup}
            onScan={onScan}
          />
        }
      />
    );
  }
  return <Header border={false} title={title} left={DRAWER_TRIGGER} />;
}
