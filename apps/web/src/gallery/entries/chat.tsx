import { ChatThread, MessageComposer, RequestCard } from "../../ui/index.ts";
import type { GalleryGroup } from "../entry.ts";
import { GALLERY_CHAT_ENTRIES, GALLERY_REQUEST, GALLERY_REQUEST_OPTIONS } from "../fixtures.ts";
import { GalleryState } from "../gallery-frame.tsx";

// 对话视图（SIGO-142）：ChatThread 与 RequestCard 画板的 requestMode=keys / options，尺寸取画板预览。

const noop = () => undefined;

const REQUEST_MODES = [
  { mode: "keys", options: undefined },
  { mode: "options", options: GALLERY_REQUEST_OPTIONS },
] as const;

function ChatThreadGallery() {
  return (
    <>
      {REQUEST_MODES.map(({ mode, options }) => (
        <GalleryState key={mode} title="桌面对话视图" code={`requestMode=${mode}`}>
          <div className="h-155 w-160 overflow-hidden rounded-container border border-line">
            <ChatThread
              entries={GALLERY_CHAT_ENTRIES}
              request={{ ...GALLERY_REQUEST, options }}
              onSend={noop}
              onKey={noop}
              onTerminal={noop}
            />
          </div>
        </GalleryState>
      ))}
      <GalleryState title="没有请求时只有消息和输入框" code="request=undefined">
        <div className="h-100 w-160 overflow-hidden rounded-container border border-line">
          <ChatThread entries={GALLERY_CHAT_ENTRIES} onSend={noop} onKey={noop} onTerminal={noop} />
        </div>
      </GalleryState>
    </>
  );
}

function RequestCardGallery() {
  return (
    <>
      {REQUEST_MODES.map(({ mode, options }) => (
        <GalleryState key={mode} title="桌面请求卡片" code={`requestMode=${mode}`}>
          <div className="w-140 bg-surface-card p-3">
            <RequestCard {...GALLERY_REQUEST} options={options} onKey={noop} onTerminal={noop} />
          </div>
        </GalleryState>
      ))}
      <GalleryState title="只剩这一个在等你、刚开始等" code="others=0">
        <div className="w-140 bg-surface-card p-3">
          <RequestCard
            {...GALLERY_REQUEST}
            waitedSince={GALLERY_REQUEST.now}
            others={0}
            onKey={noop}
            onTerminal={noop}
          />
        </div>
      </GalleryState>
    </>
  );
}

// 胶囊消息输入框（决策 0055）：Bot 对话底部，宽度取 DeskShellMac 主区正文最宽 680。
function MessageComposerGallery() {
  return (
    <>
      <GalleryState title="完整：附件、语音、发送" code="onAttach onVoice">
        <div className="w-170 bg-surface-ground p-4">
          <MessageComposer
            label="给 Iris 发消息"
            placeholder="给 Iris 发消息"
            onSend={noop}
            onAttach={noop}
            onVoice={noop}
          />
        </div>
      </GalleryState>
      <GalleryState title="只有发送" code="onSend">
        <div className="w-170 bg-surface-ground p-4">
          <MessageComposer label="给 Iris 发消息" placeholder="给 Iris 发消息" onSend={noop} />
        </div>
      </GalleryState>
      <GalleryState title="禁用" code="disabled">
        <div className="w-170 bg-surface-ground p-4">
          <MessageComposer
            label="给 Iris 发消息"
            placeholder="Iris 已暂停"
            onSend={noop}
            onAttach={noop}
            onVoice={noop}
            disabled
          />
        </div>
      </GalleryState>
    </>
  );
}

export const chatEntries = {
  "chat-thread": { covers: [ChatThread], render: ChatThreadGallery },
  "message-composer": { covers: [MessageComposer], render: MessageComposerGallery },
  "request-card": { covers: [RequestCard], render: RequestCardGallery },
} satisfies GalleryGroup;
