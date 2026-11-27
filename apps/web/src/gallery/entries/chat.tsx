import { ChatThread, RequestCard } from "../../ui/index.ts";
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

export const chatEntries = {
  "chat-thread": { covers: [ChatThread], render: ChatThreadGallery },
  "request-card": { covers: [RequestCard], render: RequestCardGallery },
} satisfies GalleryGroup;
