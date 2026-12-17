#!/usr/bin/env python3
"""Display completed Castor rounds on Antigravity background wakeups."""

import hashlib
import json
import os
import re
import stat
import sys
from contextlib import closing
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODULE_DIR = HERE if (HERE / "v2_store.py").is_file() else HERE.parent / "mcp"
if str(MODULE_DIR) not in sys.path:
    sys.path.insert(0, str(MODULE_DIR))

try:
    import v2_projection
    import v2_store
    from castor_platform import file_lock, resolve_locale, status_text
    from telemetry import atomic_output, default_state_root, read_meta
except ImportError:
    # A partially installed hook must not block unrelated conversations.
    if __name__ != "__main__":
        raise
    print("{}")
    sys.exit(0)


CODEX_TOOLS = ("codex_dispatch", "codex_resume", "codex_discuss")
LAUNCH = re.compile(r"Tool is running as a background task with task id:\s*(\S+)")
WAKEUP = re.compile(r'Task id "([^"]+)"\s*$')
SENDER = re.compile(r"(?:^|\s)sender=(\S+)")
RESULT_FIELDS = {"schema_version", "round_id", "task_id", "task_seq", "status"}
RESULT_SIGNATURE = ("artifacts", "workdir", "duration_seconds")
RESULT_KEY = re.compile(r'"(schema_version|task_id|round_id|task_seq|status|artifacts|workdir|duration_seconds)"\s*:\s*')
DECODER = json.JSONDecoder()


def is_safe_task_id(value) -> bool:
    return (isinstance(value, str) and bool(value) and "\0" not in value
            and value not in (".", "..") and Path(value).name == value)


def result_round(content, require_signature=False):
    start = content.find("{")
    if start == -1:
        return None
    body = content[start:]
    try:
        result, _ = DECODER.raw_decode(body)
    except json.JSONDecodeError:
        # Antigravity may truncate a long result after its identifying fields.
        result = {}
        for match in RESULT_KEY.finditer(body):
            key = match[1]
            if key in result:
                continue
            try:
                result[key], _ = DECODER.raw_decode(body, match.end())
            except (ValueError, RecursionError):
                break
    except (ValueError, RecursionError):
        return None
    if not isinstance(result, dict) or not RESULT_FIELDS.issubset(result) or result["schema_version"] != 2:
        return None
    if require_signature and not any(key in result for key in RESULT_SIGNATURE):
        return None
    task, seq, rid = result["task_id"], result["task_seq"], result["round_id"]
    if is_safe_task_id(task) and is_safe_task_id(rid) and type(seq) is int and seq > 0:
        return task, seq, rid
    return None


def completed_round(kind, content, state):
    if kind == "GENERIC":
        launch = LAUNCH.search(content)
        if launch:
            description = content.partition("Task Description:")[2]
            if any(tool in description for tool in CODEX_TOOLS):
                task = launch[1]
                state["bg_tasks"] = [item for item in state["bg_tasks"] if item != task][-49:] + [task]
    elif kind == "SYSTEM_MESSAGE":
        header, marker, body = content.partition("finished with result:")
        if marker:
            match = WAKEUP.search(header) or SENDER.search(header)
            if match:
                task = match[1]
                if task in state["bg_tasks"]:
                    state["bg_tasks"].remove(task)
                    return result_round(body)
                return result_round(body, require_signature=True)
    return None


def safe_conversation_id(conversation_id):
    return re.sub(r"[^a-zA-Z0-9._-]+", "_", conversation_id).strip("._")[:120] or "default"


def format_wakeup_summary(row, goal):
    duration = row["duration_seconds"]
    tokens = (row["usage"] or {}).get("total_tokens")
    seconds = f"{duration:.2f}s" if duration is not None else "duration —"
    usage = f"{tokens:,} tokens" if tokens is not None else "tokens —"
    count = goal["quality_rework_count"]
    phase = row["phase"] if row["phase"] != "implementation" else row["intent"]
    if resolve_locale() == "zh":
        phase = {"audit": "独立复核", "discussion": "只读讨论", "repair": "返工",
                 "new_goal": "实施", "continue": "继续实施"}.get(phase, phase)
        seconds = f"{duration:.2f} 秒" if duration is not None else "耗时 —"
        return (
            f"> **agy2codex** `{row['task_id']}` · 目标第 {row['goal_seq']} 轮 · "
            f"{status_text(row['exec_status'], 'zh')} · {row['effective_model'] or '—'} ({row['effective_effort'] or '—'}) · "
            f"{phase} · 返工 {count} 次 · {seconds} · {usage}"
        )
    return (
        f"> **agy2codex** `{row['task_id']}` · Goal attempt {row['goal_seq']} · "
        f"{row['exec_status']} · {row['effective_model'] or '—'} ({row['effective_effort'] or '—'}) · "
        f"{phase} · {count} {'rework' if count == 1 else 'reworks'} · {seconds} · {usage}"
    )


def input_digest(value):
    return hashlib.sha256(value.encode("utf-8", "surrogatepass")).hexdigest() if value else None


def scan(stream, state, live_input, extract_prompt):
    stream.seek(state["transcript_offset"])
    wakeups, replies = [], []
    waiting = state["awaiting_reply"]
    baseline = input_digest(live_input)
    for line in stream:
        if not line.endswith(b"\n"):
            break
        state["transcript_offset"] += len(line)
        try:
            step = json.loads(line)
        except (ValueError, RecursionError):
            continue
        if not isinstance(step, dict):
            continue
        kind = step.get("type")
        if kind == "USER_INPUT" and step.get("source") != "SYSTEM":
            prompt = extract_prompt(step.get("content")) if isinstance(step.get("content"), str) else ""
            if prompt:
                replies.extend((identity, prompt) for identity in waiting.values())
                waiting.clear()
                baseline = input_digest(prompt)
            wakeups.clear()
        elif kind in ("SYSTEM_MESSAGE", "GENERIC") and isinstance(step.get("content"), str):
            if completed := completed_round(kind, step["content"], state):
                wakeups.append(completed)
                task, seq, rid = completed
                if seq not in state["announced"].get(task, []):
                    waiting[rid] = [task, seq, rid, baseline]
    if live_input:
        for rid, identity in list(waiting.items()):
            if identity[-1] and identity[-1] != input_digest(live_input):
                replies.append((identity, live_input))
                del waiting[rid]
    return wakeups, replies


def capture_replies(conn, state, replies):
    # Keep original text local to this round. Never turn a reply into a rating or a route example.
    waiting = state["awaiting_reply"]
    if os.environ.get("AGY2CODEX_CAPTURE_REPLIES") == "0":
        waiting.clear()
        return
    for identity, text in replies + [(entry, None) for entry in list(waiting.values())]:
        task, seq, rid, _ = identity
        row = conn.execute("""SELECT d.payload_json FROM rounds r JOIN decisions d USING(decision_id)
                              WHERE r.task_id=? AND r.task_seq=? AND r.round_id=? AND r.exec_status='completed'""",
                           (task, seq, rid)).fetchone()
        if not row or not json.loads(row["payload_json"]).get("astra_only"):
            waiting.pop(rid, None)
        elif text:
            conn.execute("INSERT OR IGNORE INTO user_replies(round_id,reply,recorded_at) VALUES (?,?,?)",
                         (rid, text, v2_store.utc_now()))


def wakeup_summaries(conn, state, wakeups):
    summaries = []
    for task, seq, rid in wakeups:
        row = conn.execute("SELECT goal_id,exec_status FROM rounds WHERE task_id=? AND task_seq=? AND round_id=?",
                           (task, seq, rid)).fetchone()
        if not row or row["exec_status"] in v2_store.ACTIVE_EXEC_STATUSES:
            continue
        announced = state["announced"].setdefault(task, [])
        if seq in announced:
            continue
        goal = v2_projection.get_projected_goal(conn, row["goal_id"])
        attempt = next(r for r in goal["rounds"] if r["round_id"] == rid)
        summaries.append(format_wakeup_summary(attempt, goal))
        announced.append(seq)
    return summaries


def update_state(state_path, conversation_id, transcript_path, state_root, live_input, extract_prompt):
    state = read_meta(state_path) or {}
    if state and state.get("conversation_id") != conversation_id:
        digest = hashlib.sha256(conversation_id.encode("utf-8", "surrogatepass")).hexdigest()
        state_path = state_path.with_name(f"{state_path.stem[:55]}~{digest}.json")
        state = read_meta(state_path) or {}
    transcript = Path(transcript_path).expanduser()
    if not stat.S_ISREG(transcript.stat().st_mode):
        return
    with transcript.open("rb") as stream:
        info = os.fstat(stream.fileno())
        same_file = (transcript_path == state.get("transcript_path") and info.st_ino == state.get("transcript_ino")
                     and info.st_size >= state.get("transcript_offset", 0))
        offset = state.get("transcript_offset", 0) if same_file else 0
        if same_file and info.st_size == offset and not (state.get("awaiting_reply") and live_input):
            return
        state = dict(conversation_id=conversation_id, transcript_path=transcript_path, transcript_ino=info.st_ino,
                     transcript_offset=offset, bg_tasks=state.get("bg_tasks", []) if same_file else [],
                     announced=state.get("announced", {}),
                     awaiting_reply=state.get("awaiting_reply", {}) if same_file else {})
        wakeups, replies = scan(stream, state, live_input, extract_prompt)
    summaries = []
    if (wakeups or replies) and v2_store.v2_db_path(state_root).is_file():
        with closing(v2_store.open_db(state_root)) as conn:
            capture_replies(conn, state, replies)
            summaries = wakeup_summaries(conn, state, wakeups)
    elif not v2_store.v2_db_path(state_root).is_file():
        state["awaiting_reply"].clear()
    with atomic_output(state_path) as output:
        json.dump(state, output)
    return summaries


def wakeup_messages(root, cid, transcript_path, live_input, extract_prompt):
    directory = v2_store.v2_root(root) / "hook_state"
    directory.mkdir(parents=True, exist_ok=True)
    state_path = directory / (safe_conversation_id(cid) + ".json")
    with file_lock(state_path.with_suffix(".lock")):
        summaries = update_state(state_path, cid, transcript_path, root, live_input, extract_prompt)
    return summaries or []
