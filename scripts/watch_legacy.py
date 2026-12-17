#!/usr/bin/env python3
"""Watch agy2codex tasks or follow a task's Codex event stream."""

import argparse
from itertools import islice
import json
import math
import os
import re
import shlex
import sys
import time

from statusline_legacy import (
    LIVE_STATUSES, ZH_ACTIVITY, TaskSettings, activity, clean, clock, codex_home, config_differences,
    elapsed, localize_activity, object_value, pid_alive, read_meta, recency, reverse_lines, scan_tasks,
    state_dir, timestamp, trim,
)
from castor_platform import configure_stdio, enable_terminal_sequences, resolve_locale, status_text


ICONS = {"completed": "✓", "failed": "✗", "cancelled": "⊘", "interrupted": "⊘"}
SNIPPET_WIDTH = 140
USAGE_FIELDS = (
    ("input_tokens", "input"), ("output_tokens", "output"),
    ("cached_input_tokens", "cached"), ("reasoning_output_tokens", "reasoning"),
)
ZH_USAGE_LABELS = {"input": "输入", "output": "输出", "cached": "缓存", "reasoning": "推理"}


def paint(text, code, color):
    return f"\x1b[{code}m{text}\x1b[0m" if color else text


def model_line(task, lang="en"):
    model = clean(task.get("effective_model") or status_text("unknown", lang))
    effort = clean(task.get("effective_reasoning_effort") or status_text("unknown", lang))
    sources = list(dict.fromkeys(clean(task[key]) for key in ("model_source", "reasoning_effort_source")))
    defaults = ", ".join(map(clean, config_differences(task)))
    override = f" · ≠ config.toml ({defaults})" if defaults else ""
    return f"{model} · {effort} [{'/'.join(sources)}]{override}"


def usage_line(value, lang="en"):
    usage = object_value(value)
    labels = ZH_USAGE_LABELS if lang == "zh" else {}
    counts = [f"{usage[key]:,} {labels.get(label, label)}"
              for key, label in USAGE_FIELDS if type(usage.get(key)) is int]
    if not counts:
        return ""
    total = sum(usage[key] for key, _ in USAGE_FIELDS[:2] if type(usage.get(key)) is int)
    return f"{total:,} tokens ({', '.join(counts)})"


def task_view(task, settings, now, lang="en"):
    settings.enrich(task)
    task["elapsed_seconds"] = elapsed(task, now)
    task["status"] = task.get("status") or "unknown"
    if task.get("status") in LIVE_STATUSES and not task["alive"]:
        task["status"] = "interrupted"
    task["current_activity"] = activity(task, lang)
    task["workdir"] = task.get("effective_workdir") or task.get("requested_workdir") or task.get("workdir")
    task["worktree_branch"] = object_value(task.get("worktree")).get("branch") or task.get("worktree_branch")
    return task


def legacy_activities(directory, task, lang="en"):
    if "recent_activities" in task:
        return
    task["recent_activities"] = entries = []
    path = os.path.join(directory, f"events-r{round_number(task)}.jsonl")
    try:
        with open(path, "rb") as stream:
            for line in islice(reverse_lines(stream), 32):
                try:
                    event = object_value(json.loads(line))
                except ValueError:
                    continue
                text = summarize_event(event, lang)
                if text:
                    entries.append({"ts": event.get("timestamp") or event.get("ts"),
                                    "kind": event.get("type"), "text": text})
                if len(entries) == 4:
                    break
    except OSError:
        pass
    entries.reverse()


def task_rows(root):
    return sorted(scan_tasks(root), key=lambda row: (row[1]["alive"], recency(row[1])), reverse=True)


def event_clock(value, fallback=None):
    epoch = timestamp(value)
    return time.strftime("%H:%M:%S", time.gmtime(epoch if epoch is not None else fallback))


def render_frame(tasks, active_count, total, color, lang):
    chinese = lang == "zh"
    heading = paint("AGY2CODEX · 实时监控" if chinese else "AGY2CODEX · LIVE WATCH", "1;36", color)
    now = time.strftime("%H:%M:%S", time.gmtime())
    counts = f"运行中：{active_count} · 总计：{total}" if chinese else f"Active: {active_count} · Total: {total}"
    lines = [f"{heading}  |  {counts}  |  UTC {now}"]
    if not tasks:
        lines += ["", "暂无可显示任务。" if chinese else "No tasks to display."]
    previous = None
    for task in tasks:
        active = task["alive"]
        if active != previous:
            running, finished = ("运行中的任务", "最近完成的任务") if chinese else ("Running tasks", "Recent finished tasks")
            lines += ["", running if active else finished]
            previous = active
        status = clean(task.get("status") or "unknown")
        icon = "●" if active else ICONS.get(status, "·")
        name = status_text(status, lang) if chinese else status.upper()
        label = paint(f"{icon} {name}", "36" if active else "2", color)
        title = f"{label}  {clean(task['task_id'])}  r{clean(task.get('round') or 1)}"
        duration = clock(task["elapsed_seconds"])
        if active:
            lines += [f"{title}  {duration}", f"  {model_line(task, lang)}"]
            location = task["worktree_branch"] or task["workdir"]
            if location:
                lines.append(f"  {clean(location)}")
            activity_label = "当前活动：" if chinese else "Current Activity: "
            lines.append(f"  {activity_label}{task['current_activity']}")
            for entry in (task.get("recent_activities") or [])[-4:]:
                entry = object_value(entry)
                if entry.get("text"):
                    event_time = timestamp(entry.get("ts"))
                    stamp = f"[{event_clock(None, event_time)}] " if event_time is not None else ""
                    text = trim(localize_activity(clean(entry["text"]), lang), SNIPPET_WIDTH)
                    lines.append(f"    {stamp}{text}")
        else:
            tokens = usage_line(task.get("usage"), lang)
            suffix = f" · {tokens}" if tokens else ""
            lines += [f"{title}  {model_line(task, lang)} · {duration}{suffix}", f"  {task['current_activity']}"]
    return "\n".join(lines) + "\n"


def unwrap_command(command):
    command = str(command or "")
    # Codex records a shell-quoted command as the last argument to the login shell.
    if re.match(r"^(?:/\S*/)?(?:zsh|bash|sh|fish) -[a-z]*c(?:\s|$)", command):
        try:
            parts = shlex.split(command)
            if len(parts) == 3:
                command = parts[2]
        except ValueError:
            pass
    return trim(clean(command), SNIPPET_WIDTH)


def exit_suffix(code, lang):
    if type(code) is not int:
        return ""
    return f"（退出码 {code}）" if lang == "zh" else f" (exit {code})"


def summarize_event(event, lang="en"):
    chinese = lang == "zh"
    events = ZH_ACTIVITY if chinese else {}
    kind = event.get("type")
    item = object_value(event.get("item"))
    item_type = item.get("type")
    if kind in ("item.started", "item.completed", "item.updated"):
        if item_type == "command_execution" and kind != "item.updated":
            command = unwrap_command(item.get("command"))
            if kind == "item.started":
                return f"▶ {command}"
            code = item.get("exit_code")
            icon = "✓" if code == 0 else "✗"
            return f"{icon} {command}{exit_suffix(code, lang)}"
        if kind == "item.completed":
            if item_type == "file_change":
                changes = [object_value(change) for change in item.get("changes") or []]
                paths = ", ".join(clean(change["path"]) for change in changes if change.get("path"))
                if chinese:
                    return f"✎ 已修改 {paths}" if paths else "✎ 文件变更"
                return f"✎ changed {paths}" if paths else "✎ file changes"
            if item_type == "agent_message":
                return f"💬 {trim(clean(item.get('text') or ''), SNIPPET_WIDTH)}"
            if item_type == "error":
                fallback = "操作失败" if chinese else "Item failed"
                return f"✗ {trim(clean(item.get('message') or fallback), SNIPPET_WIDTH)}"
            if item_type:
                return f"· {clean(item_type)} {'已完成' if chinese else 'completed'}"
    elif kind == "turn.completed":
        tokens = usage_line(event.get("usage"), lang)
        label = events.get(kind, kind)
        return f"✓ {label} · {tokens}" if tokens else f"✓ {label}"
    elif kind in ("turn.failed", "error"):
        message = object_value(event.get("error")).get("message") or event.get("message") or events.get(kind, kind)
        return f"✗ {trim(clean(message), SNIPPET_WIDTH)}"
    elif kind in ("turn.started", "thread.started"):
        return events.get(kind, kind)
    return ""


def round_number(task):
    value = task.get("round")
    return value if type(value) is int and value > 0 else 1


def print_header(task, color, now, lang):
    heading = "实时追踪" if lang == "zh" else "FOLLOW"
    label = f"AGY2CODEX · {heading}  {clean(task['task_id'])}  r{round_number(task)}"
    print(paint(label, "1;36", color))
    location = " · ".join(clean(task[key]) for key in ("workdir", "worktree_branch") if task.get(key))
    if location:
        print(f"  {location}")
    print(f"  {model_line(task, lang)}")
    elapsed_label, event_label = ("已耗时", "事件时间为 UTC") if lang == "zh" else ("Elapsed", "Event times in UTC")
    print(f"  {elapsed_label} {clock(elapsed(task, now))} · {event_label}", flush=True)


def event_logs(directory, first_round):
    with os.scandir(directory) as entries:
        logs = []
        for entry in entries:
            match = re.fullmatch(r"events-r(\d+)\.jsonl", entry.name)
            if match and entry.is_file() and int(match[1]) >= first_round:
                logs.append((int(match[1]), entry.path))
    return sorted(logs)


def tail_events(path, cursor, final, color, lang):
    try:
        with open(path, "rb") as stream:
            state = os.fstat(stream.fileno())
            identity = (state.st_dev, state.st_ino)
            offset = cursor[1] if cursor and cursor[0] == identity and cursor[1] <= state.st_size else 0
            stream.seek(offset)
            saw_usage = bool(offset and cursor[2])
            for line in iter(stream.readline, b""):
                if not final and not line.endswith(b"\n"):
                    break
                offset += len(line)
                try:
                    event = object_value(json.loads(line))
                except ValueError:
                    continue
                summary = summarize_event(event, lang)
                if summary:
                    stamp = event_clock(event.get("timestamp") or event.get("ts"))
                    print(f"[{stamp}] {paint(summary, '36', color) if summary.startswith('▶') else summary}", flush=True)
                if event.get("type") == "turn.completed" and usage_line(event.get("usage")):
                    saw_usage = True
            return identity, offset, saw_usage
    except OSError:
        return cursor


def follow(args, color):
    lang = args.lang
    rows = task_rows(args.state_dir)
    match = next(((directory, task) for directory, task in rows
                  if args.follow == "auto" or task["task_id"] == args.follow), None)
    if match is None:
        empty, missing = (("未找到 Codex 任务。", "未找到 Codex 任务：") if lang == "zh" else
                          ("No Codex tasks found.", "Codex task not found: "))
        print(empty if args.follow == "auto" else missing + clean(args.follow), file=sys.stderr)
        return 1
    directory, task = match
    meta_path = os.path.join(directory, "meta.json")
    task_id = task["task_id"]
    first_round = round_number(task)
    banner = None
    reported_end = None
    cursors = {}
    while True:
        latest = read_meta(meta_path)
        if not latest:
            if not os.path.isdir(directory):
                print("Codex 任务已移除。" if lang == "zh" else "Codex task was removed.", flush=True)
                return 0
            time.sleep(args.interval)
            continue
        latest["task_id"] = task_id
        now = time.time()
        status = latest.get("status")
        latest["alive"] = status in LIVE_STATUSES and pid_alive(latest.get("pid"), latest.get("windows_job"))
        updated = timestamp(latest.get("updated_at") or latest.get("created_at"))
        # The process may exit before the server finishes writing its final metadata.
        stale = not latest["alive"] and updated is not None and now - updated > 30
        terminal = status not in LIVE_STATUSES or stale
        view = task_view(latest, TaskSettings(args.codex_home), now, lang)
        current_round = round_number(view)
        signature = (current_round, model_line(view))
        if signature != banner:
            print_header(view, color, now, lang)
            banner = signature
        try:
            logs = event_logs(directory, first_round)
        except OSError:
            logs = []
        for number, path in logs:
            # A new log can appear after we read the previous round's metadata.
            final = number < current_round or (number == current_round and terminal)
            cursor = tail_events(path, cursors.get(path), final, color, lang)
            if cursor is not None:
                cursors[path] = cursor
        if terminal and reported_end != (current_round, view["status"]):
            reported_end = (current_round, view["status"])
            code = view.get("exit_code")
            status = status_text(clean(view["status"]), lang)
            print(f"{ICONS.get(view['status'], '·')} {status}{exit_suffix(code, lang)}", flush=True)
            saw_usage = any(cursors.get(path, (None, 0, False))[2] for number, path in logs
                            if number == current_round)
            tokens = usage_line(view.get("usage"), lang)
            if tokens and not saw_usage:
                print(tokens, flush=True)
        if terminal and not args.keep_open:
            return 0
        time.sleep(args.interval)


def dashboard(args, color, tty):
    lang = "en" if args.json else args.lang
    while True:
        rows = task_rows(args.state_dir)
        active = sum(task["alive"] for _, task in rows)
        total = len(rows)
        now = time.time()
        settings = TaskSettings(args.codex_home)
        visible = rows if args.json else [(directory, task) for directory, task in rows
                                          if not args.active_only or task["alive"]][:args.limit]
        tasks = []
        for directory, task in visible:
            legacy_activities(directory, task, lang)
            tasks.append(task_view(task, settings, now, lang))
        if args.json:
            print(json.dumps({"active_count": active, "total": total, "tasks": tasks}, ensure_ascii=False))
            return 0
        frame = render_frame(tasks, active, total, color, lang)
        sys.stdout.write(("\x1b[H\x1b[J" if tty and not args.once else "") + frame)
        sys.stdout.flush()
        if args.once:
            return 0
        time.sleep(args.interval)


def main():
    configure_stdio()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state-dir", default=state_dir())
    parser.add_argument("--codex-home", default=codex_home())
    parser.add_argument("--interval", type=float, default=0.5)
    parser.add_argument("--limit", type=int, default=8)
    parser.add_argument("--active-only", action="store_true")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("-f", "--follow", nargs="?", const="auto", metavar="TASK_ID")
    parser.add_argument("--keep-open", action="store_true", help="Keep following after the task finishes")
    colors = parser.add_mutually_exclusive_group()
    colors.add_argument("--no-color", action="store_true")
    colors.add_argument("--color", action="store_true")
    parser.add_argument("--json", action="store_true", help="Emit all tasks as JSON with --once")
    parser.add_argument("--lang", choices=("zh", "en"), default=None)
    args = parser.parse_args()
    args.lang = resolve_locale(args.lang)
    if not math.isfinite(args.interval) or args.interval <= 0 or args.limit < 1:
        parser.error("--interval 和 --limit 必须为正数" if args.lang == "zh" else "--interval and --limit must be positive")
    if args.json and (not args.once or args.follow is not None):
        parser.error("--json 仅可在仪表板模式下与 --once 一起使用" if args.lang == "zh" else
                     "--json requires dashboard mode with --once")
    args.state_dir = os.path.expanduser(args.state_dir)
    args.codex_home = os.path.expanduser(args.codex_home)
    tty = enable_terminal_sequences()
    color = args.color or (tty and not args.no_color and "NO_COLOR" not in os.environ)
    try:
        return follow(args, color) if args.follow is not None else dashboard(args, color, tty)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
