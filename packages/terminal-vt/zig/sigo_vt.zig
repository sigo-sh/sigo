//! Sigo 的 wasm 扩展（SIGO-283，ADR-0028）：编进 wasm 版 libghostty-vt，只用库自己的 C API。
//!
//! - 按行打包导出屏幕：每格 4 个 u32（码位、前景、背景、样式），每行一段附加区（多码位字素、超链接），
//!   逐格读取留在 wasm 内部，JS 一次拷走脏行，避免逐格跨边界。
//! - 回调（响铃、标题、OSC 52 写剪贴板）写进本终端的事件缓冲，JS 写完后取走。
//! - 不装 write_pty：查询序列（DA、DSR 等）的应答由 core 负责，本地 VT 的应答丢弃。
//! - 历史读取与搜索也在这里完成坐标换算，JS 只收打包好的结果。
//!
//! 打包格式（与 `src/layout.ts` 一致，改动两边同步）：
//! - 码位：首码位，空格子为 0。
//! - 颜色：bit 24–25 为来源（0 默认、1 调色板、2 真彩色），低 24 位为序号或 0xRRGGBB。
//! - 样式：bit 0–7 粗体/斜体/下划线/删除线/反显/隐藏/闪烁/暗淡；bit 8–9 宽度（0 窄、1 宽、2 宽字尾格、
//!   3 行尾占位）；bit 10 有超链接；bit 11 有附加码位；bit 12 上划线；bit 13–15 下划线样式。
//! - 行附加区：word0 低 30 位为已用 word 数（不含 word0），bit 31 表示放不下而丢弃过记录，bit 30 表示本行
//!   软换行（下一行是它的延续）；
//!   记录 = [kind<<24 | len, x | x_end<<16, payload...]。kind 1 字素：len 个附加码位；
//!   kind 2 超链接：len 字节 UTF-8，覆盖 x..x_end（含）。

const std = @import("std");
const terminal = @import("terminal/main.zig");
const c = terminal.c_api;
const lib = @import("terminal/lib.zig");

const alloc = std.heap.wasm_allocator;

pub const CELL_WORDS: u32 = 4;
pub const EXTRA_WORDS: u32 = 256;
const MAX_GRAPHEME: u32 = 16;
const USED_MASK: u32 = 0x3fff_ffff;
const WRAP_BIT: u32 = 0x4000_0000;
const MAX_URI: usize = 2048;
const MAX_EVENTS: usize = 4 << 20;
const MAX_CLIPBOARD: usize = 1 << 20;

const INFO_LEN = 32;
/// info 槽位（与 `src/layout.ts` 的 `INFO` 一致）。
const Info = struct {
    const cols = 0;
    const rows = 1;
    const dirty_rows = 2;
    const full = 3;
    const cursor_x = 4;
    const cursor_y = 5;
    const cursor_flags = 6;
    const cursor_style = 7;
    const modes = 8;
    const kitty = 9;
    const alt_screen = 10;
    const scrollback = 11;
    const held = 12;
    const history_cols = 13;
    const key_flags = 14;
};

/// info.key_flags 的位：按键编码要看、但不是 DEC 模式的终端状态。
const KeyFlags = struct {
    /// xterm modifyOtherKeys 第 2 级（CSI > 4 ; 2 m）。
    const modify_other_keys_2: u32 = 1;
};

/// 输入层与渲染需要的 DEC 私有模式，按位放进 info.modes（顺序与 `src/layout.ts` 的 `TRACKED_MODES` 一致）。
const TRACKED_MODES = [_]u16{ 1, 66, 2004, 9, 1000, 1002, 1003, 1005, 1006, 1015, 1004, 25, 1016, 2026, 7, 6, 12, 45, 67, 1035, 1036 };

const Event = struct {
    const bell = 1;
    const title = 2;
    const clipboard = 3;
};

const Pack = struct {
    state: c.render.RenderState = null,
    rows: c.render.RowIterator = null,
    cells: c.render.RowCells = null,
    cell_buf: []u32 = &.{},
    extra_buf: []u32 = &.{},
    dirty: []u8 = &.{},
    cap_rows: u32 = 0,
    cols: u32 = 0,

    fn init(self: *Pack) bool {
        return c.render.new(null, &self.state) == .success and
            c.render.row_iterator_new(null, &self.rows) == .success and
            c.render.row_cells_new(null, &self.cells) == .success;
    }

    fn deinit(self: *Pack) void {
        c.render.row_cells_free(self.cells);
        c.render.row_iterator_free(self.rows);
        c.render.free(self.state);
        if (self.cell_buf.len > 0) alloc.free(self.cell_buf);
        if (self.extra_buf.len > 0) alloc.free(self.extra_buf);
        if (self.dirty.len > 0) alloc.free(self.dirty);
    }

    fn ensure(self: *Pack, cols: u32, rows: u32) bool {
        if (self.cols == cols and self.cap_rows >= rows) return true;
        const cell_buf = alloc.alloc(u32, cols * rows * CELL_WORDS) catch return false;
        const extra_buf = alloc.alloc(u32, rows * EXTRA_WORDS) catch {
            alloc.free(cell_buf);
            return false;
        };
        const dirty = alloc.alloc(u8, rows) catch {
            alloc.free(cell_buf);
            alloc.free(extra_buf);
            return false;
        };
        if (self.cell_buf.len > 0) alloc.free(self.cell_buf);
        if (self.extra_buf.len > 0) alloc.free(self.extra_buf);
        if (self.dirty.len > 0) alloc.free(self.dirty);
        self.cell_buf = cell_buf;
        self.extra_buf = extra_buf;
        self.dirty = dirty;
        self.cols = cols;
        self.cap_rows = rows;
        return true;
    }
};

const Term = struct {
    raw: c.terminal.Terminal = null,
    screen: Pack = .{},
    history: Pack = .{},
    search: c.search.Search = null,
    /// 要求至少保留的历史行数（按列数折算的页余量另加，见 applyScrollback）。
    scrollback: u32 = 0,
    events: []u8 = &.{},
    events_len: usize = 0,
    info: [INFO_LEN]u32 = [_]u32{0} ** INFO_LEN,
    uri: [MAX_URI]u8 = undefined,
    prev_uri: [MAX_URI]u8 = undefined,

    fn pushEvent(self: *Term, kind: u8, sub: u8, payload: []const u8) void {
        const need = self.events_len + 6 + payload.len;
        if (need > MAX_EVENTS) return;
        if (need > self.events.len) {
            const grown = @max(need, self.events.len * 2, 256);
            const next = alloc.realloc(self.events, grown) catch return;
            self.events = next;
        }
        const at = self.events[self.events_len..];
        at[0] = kind;
        at[1] = sub;
        std.mem.writeInt(u32, at[2..6], @intCast(payload.len), .little);
        @memcpy(at[6 .. 6 + payload.len], payload);
        self.events_len = need;
    }
};

fn termOf(userdata: ?*anyopaque) ?*Term {
    const ptr = userdata orelse return null;
    return @ptrCast(@alignCast(ptr));
}

fn onBell(_: c.terminal.Terminal, userdata: ?*anyopaque) callconv(.c) void {
    const t = termOf(userdata) orelse return;
    t.pushEvent(Event.bell, 0, &.{});
}

fn onTitle(_: c.terminal.Terminal, userdata: ?*anyopaque) callconv(.c) void {
    const t = termOf(userdata) orelse return;
    var title: lib.String = undefined;
    if (c.terminal.get(t.raw, .title, @ptrCast(&title)) != .success) {
        t.pushEvent(Event.title, 0, &.{});
        return;
    }
    t.pushEvent(Event.title, 0, title.ptr[0..title.len]);
}

fn onClipboardWrite(_: c.terminal.Terminal, userdata: ?*anyopaque, write: *const c.terminal.ClipboardWrite) callconv(.c) void {
    var accepted = false;
    if (termOf(userdata)) |t| {
        if (write.contents) |contents| {
            for (contents[0..write.contents_len]) |content| {
                const mime = content.mime.ptr[0..content.mime.len];
                if (!std.mem.startsWith(u8, mime, "text/")) continue;
                const data = content.data.ptr[0..content.data.len];
                if (data.len <= MAX_CLIPBOARD) {
                    t.pushEvent(Event.clipboard, @intCast(@intFromEnum(write.location) & 0xff), data);
                    accepted = true;
                }
                break;
            }
        }
    }
    const reply: c.terminal.ClipboardWriteReply = .{
        .size = @sizeOf(c.terminal.ClipboardWriteReply),
        .result = if (accepted) .success else .denied,
        .remember = false,
    };
    write.reply(write, &reply);
}

export fn sigo_vt_new(cols: u16, rows: u16, scrollback: u32) ?*Term {
    const t = alloc.create(Term) catch return null;
    t.* = .{};
    if (c.terminal.new(null, &t.raw, @max(cols, 1), @max(rows, 1)) != .success) {
        alloc.destroy(t);
        return null;
    }
    if (!t.screen.init() or !t.history.init()) {
        sigo_vt_free(t);
        return null;
    }
    _ = c.terminal.set(t.raw, .userdata, @ptrCast(t));
    _ = c.terminal.set(t.raw, .bell, @ptrCast(&onBell));
    _ = c.terminal.set(t.raw, .title_changed, @ptrCast(&onTitle));
    _ = c.terminal.set(t.raw, .clipboard_write, @ptrCast(&onClipboardWrite));
    sigo_vt_set_scrollback(t, scrollback);
    return t;
}

export fn sigo_vt_free(t: *Term) void {
    if (t.search != null) c.search.free(t.search);
    if (t.raw != null) c.terminal.free(t.raw);
    t.screen.deinit();
    t.history.deinit();
    if (t.events.len > 0) alloc.free(t.events);
    alloc.destroy(t);
}

/// 历史至少保留 `lines` 行，并去掉库默认的字节上限（默认很小，110 列下只留得住约 500 行）。
/// 库按整页裁剪，超出上限时一次删掉最旧的一整页，留下的行数会比上限少最多一页；所以上限再加一页的行数
/// （按当前列数折算），保证留满 `lines` 行，最多多留一页。
export fn sigo_vt_set_scrollback(t: *Term, lines: u32) void {
    t.scrollback = lines;
    applyScrollback(t);
}

fn applyScrollback(t: *Term) void {
    var cols: u16 = 0;
    _ = c.terminal.get(t.raw, .cols, @ptrCast(&cols));
    const std_capacity = terminal.page.std_capacity;
    const page_rows: usize = if (std_capacity.adjust(.{ .cols = @max(cols, 1) })) |capacity| capacity.rows else |_| std_capacity.rows;
    const value: usize = if (t.scrollback == 0) 0 else @as(usize, t.scrollback) + page_rows;
    _ = c.terminal.set(t.raw, .scrollback_max_bytes, null);
    _ = c.terminal.set(t.raw, .scrollback_max_lines, @ptrCast(&value));
}

export fn sigo_vt_raw(t: *Term) c.terminal.Terminal {
    return t.raw;
}

export fn sigo_vt_write(t: *Term, ptr: [*]const u8, len: usize) void {
    c.terminal.vt_write(t.raw, ptr, len);
}

export fn sigo_vt_resize(t: *Term, cols: u16, rows: u16) bool {
    const ok = c.terminal.resize(t.raw, @max(cols, 1), @max(rows, 1), 0, 0) == .success;
    applyScrollback(t);
    return ok;
}

export fn sigo_vt_info(t: *Term) [*]u32 {
    return &t.info;
}

export fn sigo_vt_events(t: *Term) [*]u8 {
    return t.events.ptr;
}

export fn sigo_vt_events_len(t: *Term) usize {
    return t.events_len;
}

export fn sigo_vt_events_clear(t: *Term) void {
    t.events_len = 0;
}

/// 0 格子、1 行附加区、2 行脏位（每行 1 字节）。`history` 为真时取历史读取的缓冲。
export fn sigo_vt_buffer(t: *Term, which: u32, history: bool) usize {
    const pack = if (history) &t.history else &t.screen;
    return switch (which) {
        0 => @intFromPtr(pack.cell_buf.ptr),
        1 => @intFromPtr(pack.extra_buf.ptr),
        else => @intFromPtr(pack.dirty.ptr),
    };
}

fn pushExtra(extra: []u32, kind: u32, x: u32, x_end: u32, len: u32, payload_words: []const u32) void {
    const used = extra[0] & USED_MASK;
    const need = 2 + payload_words.len;
    if (1 + used + need > extra.len) {
        extra[0] |= 0x8000_0000;
        return;
    }
    const at = 1 + used;
    extra[at] = (kind << 24) | len;
    extra[at + 1] = x | (x_end << 16);
    @memcpy(extra[at + 2 .. at + 2 + payload_words.len], payload_words);
    extra[0] = (extra[0] & ~USED_MASK) | @as(u32, @intCast(used + need));
}

/// 当前行的超链接目标写进 `t.uri`，返回字节数；没有或读失败为 0。
fn linkAt(t: *Term, x: u32, y: u32) usize {
    var ref: c.grid_ref.CGridRef = .{};
    if (c.terminal.grid_ref(t.raw, .{ .tag = .viewport, .value = .{ .viewport = .{ .x = @intCast(x), .y = y } } }, &ref) != .success) return 0;
    var len: usize = 0;
    if (c.grid_ref.grid_ref_hyperlink_uri(&ref, &t.uri, MAX_URI, &len) != .success) return 0;
    return len;
}

fn flushLink(t: *Term, extra: []u32, start: u32, end: u32, len: usize) void {
    if (len == 0) return;
    var words: [MAX_URI / 4]u32 = undefined;
    const n = (len + 3) / 4;
    @memset(words[0..n], 0);
    @memcpy(std.mem.sliceAsBytes(words[0..n])[0..len], t.prev_uri[0..len]);
    pushExtra(extra, 2, start, end, @intCast(len), words[0..n]);
}

fn styleColor(color: terminal.Style.Color) u32 {
    return switch (color) {
        .none => 0,
        .palette => |index| (1 << 24) | @as(u32, index),
        .rgb => |rgb| (2 << 24) | (@as(u32, rgb.r) << 16) | (@as(u32, rgb.g) << 8) | rgb.b,
    };
}

/// 把行迭代器当前所在行打包到第 `y` 行的位置。
///
/// 热路径：整屏 240×70 每批都可能全脏，逐格走 C API（每格七八次调用）每批要几毫秒。这里直接读 render_state
/// 已经解析好的格子、样式与字素切片（row_get(.cells) 填好的 RowCells），与 C API 的 row_cells_get 读同一份
/// 数据，只是省掉逐格分派。依赖锁定提交的内部结构，升级 Ghostty 时由 core-parity / vt 测试兜底。
fn packRow(t: *Term, pack: *Pack, y: u32, viewport_y: u32) void {
    const cols = pack.cols;
    const out = pack.cell_buf[y * cols * CELL_WORDS ..][0 .. cols * CELL_WORDS];
    const extra = pack.extra_buf[y * EXTRA_WORDS ..][0..EXTRA_WORDS];
    @memset(out, 0);
    extra[0] = 0;
    var row: c.row.CRow = 0;
    var wrap = false;
    if (c.render.row_get(pack.rows, .raw, @ptrCast(&row)) == .success and
        c.row.get(row, .wrap, @ptrCast(&wrap)) == .success and wrap) extra[0] = WRAP_BIT;
    if (c.render.row_get(pack.rows, .cells, @ptrCast(&pack.cells)) != .success) return;
    const rc = pack.cells orelse return;
    const n: u32 = @intCast(@min(rc.raws.len, cols));
    var link_start: u32 = 0;
    var link_len: usize = 0;
    var x: u32 = 0;
    while (x < n) : (x += 1) {
        const o = out[x * CELL_WORDS ..][0..CELL_WORDS];
        const cell = rc.raws[x];
        var flags: u32 = @as(u32, @intFromEnum(cell.wide)) << 8;
        var bg: u32 = 0;
        if (cell.hasStyling()) {
            const style = rc.styles[x];
            const f = style.flags;
            if (f.bold) flags |= 1;
            if (f.italic) flags |= 2;
            if (f.underline != .none) flags |= 4;
            if (f.strikethrough) flags |= 8;
            if (f.inverse) flags |= 16;
            if (f.invisible) flags |= 32;
            if (f.blink) flags |= 64;
            if (f.faint) flags |= 128;
            if (f.overline) flags |= 1 << 12;
            flags |= (@as(u32, @intFromEnum(f.underline)) & 7) << 13;
            o[1] = styleColor(style.fg_color);
            bg = styleColor(style.bg_color);
        }
        // 只有底色、没有文字的格子（带底色擦除）把颜色记在格子内容里。
        switch (cell.content_tag) {
            .bg_color_palette => bg = (1 << 24) | @as(u32, cell.content.color_palette.data),
            .bg_color_rgb => {
                const rgb = cell.content.color_rgb;
                bg = (2 << 24) | (@as(u32, rgb.r) << 16) | (@as(u32, rgb.g) << 8) | rgb.b;
            },
            else => {},
        }
        o[2] = bg;

        if (cell.wide != .spacer_tail and cell.wide != .spacer_head and cell.hasText()) {
            o[0] = cell.codepoint();
            if (cell.hasGrapheme()) {
                const rest = rc.graphemes[x];
                const extra_n: u32 = @intCast(@min(rest.len, MAX_GRAPHEME));
                if (extra_n > 0) {
                    var graphemes: [MAX_GRAPHEME]u32 = undefined;
                    for (rest[0..extra_n], 0..) |cp, i| graphemes[i] = cp;
                    flags |= 1 << 11;
                    pushExtra(extra, 1, x, x, extra_n, graphemes[0..extra_n]);
                }
            }
        }

        if (cell.hyperlink) {
            flags |= 1 << 10;
            const len = linkAt(t, x, viewport_y);
            const same = len > 0 and len == link_len and std.mem.eql(u8, t.uri[0..len], t.prev_uri[0..len]);
            if (!same) {
                flushLink(t, extra, link_start, x -| 1, link_len);
                link_start = x;
                link_len = len;
                @memcpy(t.prev_uri[0..len], t.uri[0..len]);
            }
        } else if (link_len > 0) {
            flushLink(t, extra, link_start, x - 1, link_len);
            link_len = 0;
        }
        o[3] = flags;
    }
    if (link_len > 0) flushLink(t, extra, link_start, x -| 1, link_len);
}

fn modeOn(raw: c.terminal.Terminal, mode: u16) bool {
    var config: c.terminal.ModeConfig = .{ .mode = mode & 0x7fff, .value = false };
    return c.terminal.get(raw, .mode, @ptrCast(&config)) == .success and config.value;
}

fn fillInfo(t: *Term, cols: u32, rows: u32) void {
    t.info[Info.cols] = cols;
    t.info[Info.rows] = rows;
    var cursor: c.render.Cursor = undefined;
    cursor.size = @sizeOf(c.render.Cursor);
    if (c.render.get(t.screen.state, .cursor, @ptrCast(&cursor)) == .success) {
        t.info[Info.cursor_x] = cursor.viewport_x;
        t.info[Info.cursor_y] = cursor.viewport_y;
        t.info[Info.cursor_flags] = @as(u32, @intFromBool(cursor.viewport_has_value)) |
            (@as(u32, @intFromBool(cursor.visible)) << 1) |
            (@as(u32, @intFromBool(cursor.blinking)) << 2) |
            (@as(u32, @intFromBool(cursor.wide_tail)) << 3) |
            (@as(u32, @intFromBool(cursor.password_input)) << 4);
        t.info[Info.cursor_style] = @intCast(@intFromEnum(cursor.visual_style));
    }
    var modes: u32 = 0;
    for (TRACKED_MODES, 0..) |mode, i| {
        if (modeOn(t.raw, mode)) modes |= @as(u32, 1) << @intCast(i);
    }
    t.info[Info.modes] = modes;
    var kitty: u8 = 0;
    _ = c.terminal.get(t.raw, .kitty_keyboard_flags, @ptrCast(&kitty));
    t.info[Info.kitty] = kitty;
    // modifyOtherKeys 不是 DEC 模式，C API 没有读口；与库自己的 key encoder（fromTerminal）读同一个字段。
    var key_flags: u32 = 0;
    if (t.raw) |wrapper| {
        if (wrapper.terminal.flags.modify_other_keys_2) key_flags |= KeyFlags.modify_other_keys_2;
    }
    t.info[Info.key_flags] = key_flags;
    var screen: c_int = 0;
    _ = c.terminal.get(t.raw, .active_screen, @ptrCast(&screen));
    t.info[Info.alt_screen] = @intCast(screen);
    var scrollback: usize = 0;
    _ = c.terminal.get(t.raw, .scrollback_rows, @ptrCast(&scrollback));
    t.info[Info.scrollback] = @intCast(scrollback);
}

/// 读一次屏幕：`force_full` 时整屏，否则只打包脏行。返回打包的行数（info.dirty_rows），-1 为内存不足。
export fn sigo_vt_capture(t: *Term, force_full: bool) i32 {
    const pack = &t.screen;
    if (c.render.update(pack.state, t.raw) != .success) return -1;
    var cols: u16 = 0;
    var rows: u16 = 0;
    _ = c.render.get(pack.state, .cols, @ptrCast(&cols));
    _ = c.render.get(pack.state, .rows, @ptrCast(&rows));
    const resized = pack.cols != cols or pack.cap_rows < rows;
    if (!pack.ensure(cols, rows)) return -1;
    var dirty: c.render.Dirty = .false;
    _ = c.render.get(pack.state, .dirty, @ptrCast(&dirty));
    const full = force_full or resized or dirty == .full;
    @memset(pack.dirty[0..rows], 0);
    var count: u32 = 0;
    if (full or dirty != .false) {
        _ = c.render.get(pack.state, .row_iterator, @ptrCast(&pack.rows));
        if (full) {
            var y: u32 = 0;
            while (c.render.row_iterator_next(pack.rows)) : (y += 1) {
                if (y >= rows) break;
                packRow(t, pack, y, y);
                pack.dirty[y] = 1;
                count += 1;
            }
        } else {
            var y: u16 = 0;
            while (c.render.row_iterator_next_dirty(pack.rows, &y)) {
                if (y >= rows) break;
                packRow(t, pack, y, y);
                pack.dirty[y] = 1;
                count += 1;
            }
        }
    }
    _ = c.render.clean(pack.state);
    fillInfo(t, cols, rows);
    t.info[Info.dirty_rows] = count;
    t.info[Info.full] = @intFromBool(full);
    return @intCast(count);
}

/// 历史第 `start` 行起（0 最旧）最多一屏的行，打包进历史缓冲，返回行数。两份 render_state 共用终端的
/// 脏标记（见 Host 的 history.rs）：先让屏幕的 render_state 吸收还没读走的脏行（留到下次 capture），
/// 读完滚回底部，再让历史的 render_state 吸收滚动留下的脏标记，屏幕不会因此整屏重画。
export fn sigo_vt_history(t: *Term, start: u32, count: u32) i32 {
    const pack = &t.history;
    _ = c.render.update(t.screen.state, t.raw);
    var total: usize = 0;
    _ = c.terminal.get(t.raw, .scrollback_rows, @ptrCast(&total));
    if (start >= total or count == 0) return 0;
    var rows: u16 = 0;
    var cols: u16 = 0;
    _ = c.terminal.get(t.raw, .rows, @ptrCast(&rows));
    _ = c.terminal.get(t.raw, .cols, @ptrCast(&cols));
    const want: u32 = @intCast(@min(@as(usize, count), total - start, rows));
    if (!pack.ensure(cols, rows)) return -1;
    t.info[Info.history_cols] = cols;
    c.terminal.scroll_viewport(t.raw, .{ .tag = .row, .value = .{ .row = start } });
    var n: u32 = 0;
    if (c.render.update(pack.state, t.raw) == .success) {
        _ = c.render.get(pack.state, .row_iterator, @ptrCast(&pack.rows));
        while (n < want and c.render.row_iterator_next(pack.rows)) : (n += 1) {
            packRow(t, pack, n, n);
        }
    }
    c.terminal.scroll_viewport(t.raw, .{ .tag = .bottom, .value = .{ .bottom = {} } });
    _ = c.render.update(pack.state, t.raw);
    _ = c.render.clean(pack.state);
    return @intCast(n);
}

/// 搜索：`needle` 为空时清除。匹配按整屏坐标写进 `out`（每个 4 个 u32：起点行、起点列、终点行、终点列，
/// 最多 `cap` 个），返回匹配总数；失败为 -1。
export fn sigo_vt_search(t: *Term, needle: [*]const u8, len: usize, case_sensitive: bool, out: [*]u32, cap: u32) i32 {
    if (t.search == null and c.search.new(null, &t.search, t.raw) != .success) return -1;
    if (len == 0) {
        _ = c.search.set(t.search, .needle, null);
        return 0;
    }
    const value: lib.String = .{ .ptr = needle, .len = len };
    const set = if (case_sensitive)
        c.search.setCaseSensitiveNeedleV1(t.search, &value)
    else
        c.search.set(t.search, .needle, @ptrCast(&value));
    if (set != .success or c.search.run(t.search) != .success) return -1;
    var buffer: c.selection.CSelectionBuffer = .{};
    _ = c.search.get(t.search, .matches, @ptrCast(&buffer));
    const total = buffer.len;
    if (total == 0) return 0;
    const storage = alloc.alloc(c.selection.CSelection, total) catch return -1;
    defer alloc.free(storage);
    for (storage) |*s| s.* = .{ .start = .{}, .end = .{} };
    buffer = .{ .ptr = storage.ptr, .cap = total, .len = 0 };
    if (c.search.get(t.search, .matches, @ptrCast(&buffer)) != .success) return -1;
    var written: u32 = 0;
    for (storage[0..buffer.len]) |sel| {
        if (written >= cap) break;
        var a: terminal.point.Coordinate = .{};
        var b: terminal.point.Coordinate = .{};
        if (c.terminal.point_from_grid_ref(t.raw, &sel.start, .screen, &a) != .success) continue;
        if (c.terminal.point_from_grid_ref(t.raw, &sel.end, .screen, &b) != .success) continue;
        if (a.y > b.y or (a.y == b.y and a.x > b.x)) std.mem.swap(terminal.point.Coordinate, &a, &b);
        const o = out[written * 4 ..][0..4];
        o[0] = a.y;
        o[1] = a.x;
        o[2] = b.y;
        o[3] = b.x;
        written += 1;
    }
    return @intCast(@min(total, std.math.maxInt(i32)));
}
