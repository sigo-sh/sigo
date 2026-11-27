import { createRoot } from "react-dom/client";

import { GALLERY_ENTRIES, GALLERY_THEMES, galleryPath, type GalleryId } from "./catalog.ts";
import { GALLERY } from "./registry.tsx";

import "../styles.css";

// 组件 Gallery 入口（SIGO-136）：`?entry=<id>&theme=light|dark` 渲染一页，缺参数时列出目录。
// 只经 gallery.html / vite.gallery.config.ts 构建，生产包不含本目录。

const params = new URLSearchParams(window.location.search);
const theme = GALLERY_THEMES.find((value) => value === params.get("theme")) ?? "light";
const entry = GALLERY_ENTRIES.find(({ id }) => id === params.get("entry"));

// token 的深色作用域是根元素上的 `.dark`；浮层 Portal 到 body 也跟着换主题。
document.documentElement.classList.add(theme);

function GalleryIndex() {
  return (
    <main className="max-w-none">
      <h1>组件 Gallery</h1>
      <ul className="m-0 grid list-none grid-cols-3 gap-2 p-0">
        {GALLERY_ENTRIES.map(({ id, title }) => (
          <li key={id} className="flex gap-2">
            <span className="flex-1">{title}</span>
            {GALLERY_THEMES.map((value) => (
              <a key={value} href={galleryPath(id, value)}>
                {value === "light" ? "浅色" : "深色"}
              </a>
            ))}
          </li>
        ))}
      </ul>
    </main>
  );
}

function GalleryPage({ id, title }: { id: GalleryId; title: string }) {
  const Render = GALLERY[id].render;
  return (
    <main className="max-w-none" data-gallery-entry={id}>
      <h1>{title}</h1>
      <div className="flex flex-col gap-6">
        <Render />
      </div>
    </main>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    entry ? <GalleryPage id={entry.id} title={entry.title} /> : <GalleryIndex />,
  );
}
