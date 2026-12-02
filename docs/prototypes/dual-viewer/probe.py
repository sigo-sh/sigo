"""测试 PTY 内的程序。按键只从 stdin 接收，旁路 socket 仅用于读取观测值。

第二个参数是画面模式：`fullscreen` 像 vim 一样进 alt screen 并开 SGR 鼠标上报，用来验收滚轮与点击；
`link` 在第二行画一个 OSC 8 链接，`keyboard-events` 开启 kitty 按键事件上报。
`history-keys` 先填历史。stdin 的 e/z 开关增强、v/b 开关备用屏；增强 PageUp 的松开也会退出增强模式。
`grid` 在 SIGWINCH 后按实际行列在右下角重画 X。
`search-history` 写入 1004 条带编号的匹配，其中最早一条区分大小写。
各模式都数收到的 SIGWINCH（读数 `winches`），用来核对一次获得注意只改一次 PTY 尺寸。
"""

import base64
import json
import os
import select
import signal
import socket
import sys
import time
import tty

MODES = {
    "fullscreen": (b"\x1b[?1049h\x1b[?1000h\x1b[?1006h", b""),
    "link": (b"", b"\r\n\x1b]8;;https://sigo.example/doc\x1b\\docs\x1b]8;;\x1b\\"),
    "bracketed-paste": (b"\x1b[?2004h", b""),
}


def main():
    tty.setraw(0)
    winches = 0
    on_winch = None

    winch_grids = []

    def count_winch(_signal, _frame):
        nonlocal winches
        winches += 1
        winch_grids.append("%dx%d" % tuple(os.get_terminal_size(0)))
        del winch_grids[:-16]
        if on_winch:
            on_winch(_signal, _frame)

    signal.signal(signal.SIGWINCH, count_winch)
    if len(sys.argv) > 2 and sys.argv[2] == "blocked":
        os.write(1, b"\x1b]7501;state=blocked:kind=question\x1b\\")
    keys = bytearray()
    first_key_at = None
    prefix, suffix = MODES.get(sys.argv[2] if len(sys.argv) > 2 else "", (b"", b""))
    if len(sys.argv) > 2 and sys.argv[2] == "bracketed-paste":
        def disable_paste(_signal, _frame):
            nonlocal prefix
            prefix = b""
            os.write(1, b"\x1b[?2004l\x1b[2;1HPASTE-MODE-OFF")

        def output_while_pasting(_signal, _frame):
            os.write(1, b"\x1b[2;1HOUTPUT-DURING-UPLOAD")

        signal.signal(signal.SIGUSR1, disable_paste)
        signal.signal(signal.SIGUSR2, output_while_pasting)
    if len(sys.argv) > 2 and sys.argv[2] == "keyboard-events":
        os.write(1, b"\x1b[>11u")

    history_keys = len(sys.argv) > 2 and sys.argv[2] == "history-keys"
    if history_keys:
        os.write(1, b"".join(f"HISTORY-{i:03d}\r\n".encode() for i in range(400)))

    once = len(sys.argv) > 3 and sys.argv[2] == "scene-once"
    search_history = len(sys.argv) > 2 and sys.argv[2] == "search-history"
    search_ticks = 0
    next_search_tick = 0.0
    continuous = once or (len(sys.argv) > 3 and sys.argv[2] == "scene-live")
    tick = 0
    redraw = len(sys.argv) > 3 and sys.argv[2] == "scene-resize" and sys.argv[3] == "4"
    resize_redraws = 0
    if len(sys.argv) > 3 and sys.argv[2] in ("scene", "scene-live", "scene-once", "scene-resize"):
        index = int(sys.argv[3])
        rgb = (180 if index < 4 else 35, 50 + 42 * (index % 4), 60 if index < 4 else 190)
        suffix = ("\r\n\x1b[48;2;%d;%d;%dm" % rgb).encode() + b" " * 12 + b"\x1b[0m"

    if continuous:
        # 独立色标用于逐帧核对，第三行链接可命中，历史行用于核对回看位置。
        os.write(1, b"".join(f"HISTORY-{i:03d}\r\n".encode() for i in range(400)))
        suffix += b"\r\n\x1b]8;;https://sigo.example/doc\x1b\\docs\x1b]8;;\x1b\\"
        # 第六行是真实 kitty 图层，压住放置帧时不可把单独的文字画面发布。
        picture = base64.b64encode(bytes((80, 50 + 42 * (index % 4), 180, 255)) * 2)
        image_row = b"\x1b[6;1H\x1b_Gi=8,p=1,a=T,f=32,s=2,v=1,c=8,r=2,q=2;" + picture + b"\x1b\\"
        if not once:
            suffix += image_row

    show_grid = sys.argv[2:3] == ["grid"]
    if show_grid:
        os.write(1, b"\x1b[?1049h")

    def paint():
        picture = prefix + b"\x1b[2J\x1b[HKEYS[" + keys.hex().encode() + b"]" + suffix
        if show_grid:
            cols, rows = os.get_terminal_size(0)
            picture += f"\r\nGRID[{cols}x{rows}]\x1b[{rows};{cols}HX".encode()
        os.write(1, picture)

    if continuous or show_grid:
        on_winch = lambda _signal, _frame: paint()
    if redraw:
        def redraw_after_resize(_signal, _frame):
            nonlocal resize_redraws
            # 模拟先清屏、再分批输出的终端程序。
            os.write(1, b"\x1b[2J\x1b[H")
            time.sleep(0.15)
            paint()
            resize_redraws += 1

        on_winch = redraw_after_resize
        os.write(1, b"\x1b]7501;state=working\x1b\\")

    with socket.socket(socket.AF_UNIX) as monitor:
        monitor.bind(sys.argv[1])
        monitor.listen()
        paint()
        if search_history:
            os.write(1, b"\x1b[999;1H\r\n")
            os.write(1, b"".join(
                f"{index:04d} {'NEEDLE-PAGE' if index else 'needle-page'}\r\n".encode()
                for index in range(1004)
            ))
        next_tick = time.monotonic()
        while True:
            timeout = max(0, next_tick - time.monotonic()) if continuous else None
            if search_ticks > 0 and search_ticks < 16:
                timeout = max(0, next_search_tick - time.monotonic())
            ready, _, _ = select.select([0, monitor], [], [], timeout)
            if continuous and time.monotonic() >= next_tick:
                tick += 1
                # 后加入的真实查看流也能收到完整图片，使用同一 placement id 替换原放置。
                content = image_row if not once and tick % 4 == 0 else b""
                os.write(1, content + f"\x1b[4;1HTICK-{tick:08d}".encode())
                next_tick = time.monotonic() + 0.15
            if 0 < search_ticks < 16 and time.monotonic() >= next_search_tick:
                search_ticks += 1
                os.write(1, f"\x1b[3;1H常规输出 {search_ticks:02d}".encode())
                next_search_tick = time.monotonic() + 0.03
            if 0 in ready:
                data = os.read(0, 4096)
                if not data:
                    return
                if first_key_at is None:
                    first_key_at = time.time_ns() / 1_000_000
                keys.extend(data)
                if search_history and data == b"k":
                    continue
                if search_history and data == b"q":
                    os.write(1, b"\x1b[2;2H\x1b]2;Sigo search metadata\x07")
                    continue
                if search_history and data == b"s":
                    os.write(1, b"\x1b[?2026h\x1b[999;1HSYNC-ONLY")
                    continue
                if search_history and data == b"e":
                    os.write(1, b"\x1b[?2026l")
                    continue
                if search_history and data == b"r":
                    os.write(1, b"\x1b[3J\x1b[2J\x1b[HREFRESHED NEEDLE-PAGE")
                    search_ticks = 1
                    next_search_tick = time.monotonic()
                    continue
                if history_keys:
                    if data == b"e":
                        os.write(1, b"\x1b[>11u")
                    elif data == b"z":
                        os.write(1, b"\x1b[<u")
                    elif data == b"n":
                        os.write(1, b"\x1b[999;1H" + b"\r\nNEW-OUTPUT" * 8)
                    elif data == b"v":
                        os.write(1, b"\x1b[?1049h")
                    elif data == b"b":
                        os.write(1, b"\x1b[?1049l")
                    elif keys.endswith(b"\x1b[5;9:3~"):
                        os.write(1, b"\x1b[<u")
                paint()
                if once and keys == b"p":
                    os.write(1, image_row)
            if monitor in ready:
                with monitor.accept()[0] as client:
                    state = dict(
                        pid=os.getpid(), grid=os.get_terminal_size(0), keys=keys.hex(), winches=winches,
                        winchGrids=winch_grids,
                    )
                    if first_key_at is not None and len(sys.argv) > 2 and sys.argv[2] == "scene":
                        state["firstKeyAt"] = first_key_at
                    if continuous:
                        state["tick"] = tick
                    elif search_history:
                        state["tick"] = search_ticks
                    if redraw:
                        state["resizeRedraws"] = resize_redraws
                    client.sendall(json.dumps(state).encode())


if __name__ == "__main__":
    main()
