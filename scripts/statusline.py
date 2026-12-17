#!/usr/bin/env python3
"""Render agy2codex tasks in the Antigravity CLI status line."""

import json
import os
import sqlite3
import sys
import time

from watch import (
    ANSI_ESCAPE, clean, clock, codex_home, config_differences,
    elapsed, fast_mode, object_value, recency, scan_tasks, state_dir, trim,
)
from castor_platform import configure_stdio, read_available_stdin, resolve_locale, status_text


def activity(task):
    value = task.get("error_message") or task.get("report_summary") or task.get("current_activity") or ("等待活动" if resolve_locale() == "zh" else "Waiting for activity")
    if isinstance(value, str) and value.lstrip().startswith("{"):
        try:
            summary = object_value(json.loads(value)).get("summary")
        except ValueError:
            summary = None
        if isinstance(summary, str):
            value = summary
    return clean(ANSI_ESCAPE.sub("", str(value)))


def stdin_width():
    try:
        data = read_available_stdin(65536)
        value = object_value(json.loads(data)).get("terminal_width")
        if type(value) is int and value > 0:
            return value
    except (OSError, ValueError):
        pass
    return 100


def demo_task():
    stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 102))
    return {
        "task_id": "agy2codex-observability", "exec_status": "running", "alive": True, "task_seq": 1,
        "started_at": stamp, "effective_model": "gpt-6.3-astra",
        "effective_effort": "high", "config_model": "gpt-6.3-astra",
        "config_effort": "medium", "model_source": "runtime_rollout",
        "effort_source": "runtime_rollout", "current_activity": "▶ python3 -m unittest",
    }


def direct_activity(root, home):
    """Keep running direct tasks visible alongside routed rounds in the CLI."""
    import statusline_legacy as direct

    settings = direct.TaskSettings(os.path.expanduser(home))
    for _, task in direct.scan_tasks(root):
        if not task["alive"]:
            continue
        settings.enrich(task)
        yield dict(task_id=task["task_id"], alive=True, exec_status=task["status"],
                   started_at=task.get("round_started_at") or task.get("created_at"),
                   created_at=task.get("created_at") or "", last_activity_at=task.get("updated_at"),
                   finished_at=None, effective_model=task.get("effective_model"),
                   effective_effort=task.get("effective_reasoning_effort"), config_model=task.get("config_model"),
                   config_effort=task.get("config_reasoning_effort"), fast_mode=task.get("fast_mode"),
                   current_activity=direct.activity(task, resolve_locale()))


def main():
    from castor_platform import use_legacy_cli

    if use_legacy_cli("statusline"):
        from statusline_legacy import main as legacy_main
        return legacy_main()
    configure_stdio()
    import argparse

    parser = argparse.ArgumentParser(description=__doc__, epilog="Use --legacy to read direct tasks and pre-v2 history.")
    parser.add_argument("--state-dir", default=state_dir())
    parser.add_argument("--codex-home", default=codex_home())
    parser.add_argument("--width", type=int)
    parser.add_argument("--max-lines", type=int, default=3)
    parser.add_argument("--all", action="store_true", help="Show the latest finished task when idle")
    parser.add_argument("--demo", action="store_true")
    parser.add_argument("--no-color", action="store_true")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--lang", choices=("zh", "en"))
    args = parser.parse_args()
    if args.lang:
        os.environ["CODEX_CASTOR_LANG"] = args.lang
    if args.max_lines < 1 or (args.width is not None and args.width < 1):
        parser.error("--width and --max-lines must be positive")
    width = args.width if args.width is not None else stdin_width()

    if args.demo:
        active = [demo_task()]
        latest_finished = None
    else:
        try:
            rows = [task for _, task in scan_tasks(os.path.expanduser(args.state_dir), all_rounds=True)]
        except (sqlite3.Error, OSError):
            return 1
        # JSON consumers expect a single schema. --legacy selects the direct-task schema.
        if not args.json:
            rows.extend(direct_activity(os.path.expanduser(args.state_dir), args.codex_home))
        active = sorted((t for t in rows if t["alive"]), key=recency, reverse=True)
        latest_finished = max(rows, key=recency, default=None) if args.all and not active else None

    tasks = (active if args.json else active[:args.max_lines]) or ([latest_finished] if latest_finished else [])
    now = time.time()
    for task in tasks:
        task["elapsed_seconds"] = elapsed(task, now)
    if args.json:
        print(json.dumps({"schema_version": 2, "active_count": len(active), "tasks": tasks}, ensure_ascii=False))
        return 0

    color = not args.no_color and "NO_COLOR" not in os.environ
    lang = resolve_locale()
    for task in tasks:
        model = clean(task.get("effective_model") or "—")
        effort = clean(task.get("effective_effort") or "—")
        marker = ("*" if config_differences(task) else "") + ((" · 极速" if lang == "zh" else " · Fast") if fast_mode(task) else "")
        details = activity(task)
        if not task["alive"]:
            details = f"{status_text(clean(task.get('exec_status') or 'finished'), lang)} · {details}"
        line = (f"⚙ codex [{clean(task['task_id'])}] {model}·{effort}{marker}"
                f" · {clock(task['elapsed_seconds'])} · {details}")
        line = trim(line, width)
        print(f"\x1b[36m{line}\x1b[0m" if color else line)
    if len(active) > args.max_lines:
        count = len(active) - args.max_lines
        print(trim(f"另有 {count} 个 Codex 任务" if lang == "zh" else f"+{count} more codex tasks", width))
    return 0


if __name__ == "__main__":
    sys.exit(main())
