// 关系图几何：表框尺寸、坐标（注解给定或自动网格）、连线锚点。check 与 HTML 渲染共用同一份计算。

export const ER = { width: 1120, boxW: 260, head: 44, row: 20, pad: 12 };

export const COLORS = {
  blue: "#4f8cff",
  amber: "#f5a524",
  violet: "#a78bfa",
  green: "#2fd08a",
  red: "#ff5d6c",
  cyan: "#32d3d6",
  pink: "#f472b6",
  gray: "#9a9aa6",
};

export function erColumns(table, ann) {
  const picked = ann.tables?.[table.name]?.er;
  if (picked?.length)
    return picked.map((n) => table.columns.find((c) => c.name === n)).filter(Boolean);
  return table.columns.filter((c) => c.pk || c.references);
}

export function erBoxes(schema, ann) {
  const moduleColor = new Map(
    (ann.modules ?? []).map((m) => [m.id, COLORS[m.color] ?? COLORS.gray]),
  );
  const allLaid = schema.tables.every((t) => ann.tables?.[t.name]?.layout);
  const colY = [30, 30, 30, 30];
  return schema.tables.map((t, i) => {
    const a = ann.tables?.[t.name] ?? {};
    const rows = erColumns(t, ann);
    const h = ER.head + rows.length * ER.row + ER.pad;
    let x;
    let y;
    if (allLaid) {
      ({ x, y } = a.layout);
    } else {
      const col = i % 4;
      x = 30 + col * 272;
      y = colY[col];
      colY[col] += h + 60;
    }
    return {
      name: t.name,
      zh: a.zh ?? "",
      color: moduleColor.get(a.module) ?? COLORS.gray,
      x,
      y,
      w: a.layout?.w ?? ER.boxW,
      h,
      rows,
    };
  });
}

export function erEdges(schema, ann, boxes) {
  const byName = new Map(boxes.map((b) => [b.name, b]));
  const edges = [];
  for (const t of schema.tables) {
    for (const c of t.columns) {
      if (!c.references || !byName.has(c.references.table)) continue;
      // 一（被引用表）→ 多（引用方），乌鸦脚画在「多」端
      edges.push({
        from: c.references.table,
        to: t.name,
        label: c.name,
        kind: "fk",
        onDelete: c.references.onDelete,
      });
    }
  }
  for (const r of ann.relations ?? [])
    if (byName.has(r.from) && byName.has(r.to)) edges.push({ ...r });

  // 定边：水平不重叠走左右，否则走上下
  for (const e of edges) {
    const a = byName.get(e.from);
    const b = byName.get(e.to);
    // 自引用从同侧绕回，避免把外键与标签画在表框内部。
    if (e.from === e.to) {
      e.sideA = "r";
      e.sideB = "r";
      continue;
    }
    const separatedX = a.x + a.w < b.x || b.x + b.w < a.x;
    if (separatedX) {
      e.sideA = a.x < b.x ? "r" : "l";
      e.sideB = a.x < b.x ? "l" : "r";
    } else {
      e.sideA = a.y < b.y ? "b" : "t";
      e.sideB = a.y < b.y ? "t" : "b";
    }
  }
  // 同一条边上的多个端点按对端位置排序后均分
  const slots = new Map();
  const push = (box, side, e, end, other) => {
    const key = `${box.name}:${side}`;
    if (!slots.has(key)) slots.set(key, []);
    slots.get(key).push({
      e,
      end,
      order: side === "l" || side === "r" ? other.y + other.h / 2 : other.x + other.w / 2,
    });
  };
  for (const e of edges) {
    const a = byName.get(e.from);
    const b = byName.get(e.to);
    push(a, e.sideA, e, "A", b);
    push(b, e.sideB, e, "B", a);
  }
  for (const [key, list] of slots) {
    const [name, side] = key.split(":");
    const box = byName.get(name);
    list.sort((p, q) => p.order - q.order);
    list.forEach((p, i) => {
      const f = (i + 1) / (list.length + 1);
      const pt =
        side === "l"
          ? [box.x, box.y + box.h * f]
          : side === "r"
            ? [box.x + box.w, box.y + box.h * f]
            : side === "t"
              ? [box.x + box.w * f, box.y]
              : [box.x + box.w * f, box.y + box.h];
      p.e[`p${p.end}`] = pt;
    });
  }
  return edges;
}

/** 连线文字标签的位置（连线中点）。渲染与 check 共用。 */
export function edgeLabel(e) {
  const text =
    e.kind === "fk" ? `${e.label}${e.onDelete === "CASCADE" ? " · 级联删" : ""}` : e.label;
  const w = textWidth(text) + 12;
  // 自引用曲线控制点向外偏移 112，曲线中点实际偏移 3/4。
  const mx = (e.pA[0] + e.pB[0]) / 2 + (e.from === e.to ? 84 : 0);
  const my = (e.pA[1] + e.pB[1]) / 2;
  return { text, x: mx - w / 2, y: my - 10, w, h: 20, mx, my };
}

export function canvasHeight(boxes) {
  return Math.max(...boxes.map((b) => b.y + b.h)) + 30;
}

/** 文本像素宽度估算（12px）：CJK 12、其余 6.8。 */
export function textWidth(s, size = 12) {
  let w = 0;
  for (const ch of s) w += /[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? size : size * 0.57;
  return w;
}
