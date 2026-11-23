import { useState } from "react";

import { ThemeScope } from "../../../platform/theme/ThemeScope";
import { defineStory } from "../../gallery-kit/story";
import { ChatComposer, type ChatComposerAttachment } from "./ChatComposer";

function Idle({ attachment = null }: { attachment?: ChatComposerAttachment | null }) {
  const [value, setValue] = useState("");
  return (
    <ThemeScope surface="chat" className="bg-background">
      <ChatComposer
        testID="gallery-composer"
        placeholder="Message your bot"
        sendLabel="Send"
        stopLabel="Stop"
        value={value}
        onChangeText={setValue}
        busy={false}
        ready
        attachment={attachment}
        onPickUpload={{ label: "Upload a file", onPress: () => undefined }}
        onSend={() => setValue("")}
        onStop={() => undefined}
      />
    </ThemeScope>
  );
}

function Busy() {
  const [value, setValue] = useState("");
  return (
    <ThemeScope surface="chat" className="bg-background">
      <ChatComposer
        testID="gallery-composer-busy"
        placeholder="Message your bot"
        sendLabel="Send"
        stopLabel="Stop"
        value={value}
        onChangeText={setValue}
        busy
        ready
        onSend={() => undefined}
        onStop={() => undefined}
      />
    </ThemeScope>
  );
}

function Locked() {
  const [value, setValue] = useState("");
  return (
    <ThemeScope surface="chat" className="bg-background">
      <ChatComposer
        testID="gallery-composer-locked"
        placeholder="Chat resumes at 08:00"
        sendLabel="Send"
        stopLabel="Stop"
        value={value}
        onChangeText={setValue}
        busy={false}
        ready
        locked
        onSend={() => undefined}
        onStop={() => undefined}
      />
    </ThemeScope>
  );
}

function Inline() {
  const [value, setValue] = useState("");
  return (
    <ThemeScope surface="plain" className="bg-background p-4">
      <ChatComposer
        testID="gallery-composer-inline"
        placement="inline"
        placeholder="Ask a bot…"
        sendLabel="Send"
        stopLabel="Stop"
        value={value}
        onChangeText={setValue}
        busy={false}
        ready
        onSend={() => setValue("")}
        onStop={() => undefined}
      />
    </ThemeScope>
  );
}

export const story = defineStory({
  components: ["ChatComposer"],
  summary:
    "聊天输入栏：浮起胶囊（float + overlay 阴影）里多行输入 + 圆形发送键，进行中换框外停止键；locked 时不可编辑、占位换成恢复说明；attachment 在输入框上方出附件 chip（名字 + 大小 / Uploading… + 移除）与一行提示，invalid 时 chip 描红、提示换错误色；无可见 label（placeholder 兼读屏名），外层向上渐隐、自带底部安全区。chat 屏型底部浮在列表上用它；placement=inline 嵌在页面内容流里（Bot 访客首页）；要带 label 的多行说明用 TextareaField。",
  cases: [
    { label: "idle", Demo: Idle },
    { label: "busy (停止)", Demo: Busy },
    { label: "locked (额度耗尽)", Demo: Locked },
    { label: "inline (嵌在内容流里)", Demo: Inline },
    {
      label: "upload (附件 chip)",
      Demo: () => (
        <Idle
          attachment={{
            fileName: "positions.csv",
            detail: "18 KB",
            note: "Your bot reads uploaded files, and they may show up in the chat. Don’t upload private keys or passwords.",
            onRemove: () => undefined,
          }}
        />
      ),
    },
    {
      label: "upload tooLarge (超限)",
      Demo: () => (
        <Idle
          attachment={{
            fileName: "recording.mov",
            detail: "42 MB",
            note: "Too large to upload. Files can be up to 25 MB.",
            invalid: true,
            onRemove: () => undefined,
          }}
        />
      ),
    },
  ],
});
