import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { runCodex } from "./codex.mjs";

const defaultCwd = process.env.AGY2CODEX_CWD ? resolve(process.env.AGY2CODEX_CWD) : undefined;
const defaultModel = process.env.AGY2CODEX_MODEL?.trim() || "gpt-6.2-sol";
const defaultReasoningEffort = process.env.AGY2CODEX_REASONING_EFFORT?.trim() || "high";
const stateDir = fileURLToPath(new URL("./.local/", import.meta.url));
mkdirSync(stateDir, { recursive: true });
const db = new DatabaseSync(resolve(stateDir, "jobs.sqlite"));
db.exec(`
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    thread_id TEXT,
    cwd TEXT
  );
  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id),
    mode TEXT NOT NULL,
    model TEXT,
    reasoning_effort TEXT,
    status TEXT NOT NULL,
    owner_pid INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    request_key TEXT UNIQUE,
    fingerprint TEXT NOT NULL,
    progress TEXT,
    response TEXT,
    error TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_running_job ON jobs(status) WHERE status = 'running';
`);
const conversationColumns = db.prepare("PRAGMA table_info(conversations)").all();
if (!conversationColumns.some((col) => col.name === "cwd")) {
  db.exec("ALTER TABLE conversations ADD COLUMN cwd TEXT");
}
const jobColumns = db.prepare("PRAGMA table_info(jobs)").all();
if (!jobColumns.some((col) => col.name === "model")) {
  db.exec("ALTER TABLE jobs ADD COLUMN model TEXT");
}
if (!jobColumns.some((col) => col.name === "reasoning_effort")) {
  db.exec("ALTER TABLE jobs ADD COLUMN reasoning_effort TEXT");
}

const server = new McpServer({ name: "agy2codex", version: "1.0.0" }, {
  instructions: `Use codex_discuss to consult Codex with read-only access to the target workspace, retain conversation_id for follow-ups, and use codex_status until the job completes. Pass the target project root directory in cwd when starting a new conversation. Default Codex model is ${defaultModel} with reasoning_effort=${defaultReasoningEffort}; pass model and/or reasoning_effort to override whenever the user explicitly specifies them. Present Codex's questions and results in the same Antigravity conversation. Call codex_implement only after the user explicitly authorizes that task. Codex owns repository edits for delegated tasks.`,
});

const getJob = db.prepare("SELECT * FROM jobs WHERE id = ?");
const getActive = db.prepare("SELECT * FROM jobs WHERE status = 'running'");
const closeJob = db.prepare("UPDATE jobs SET status = ?, response = ?, error = ? WHERE id = ? AND status = 'running'");
const shutdown = new AbortController();
let running;
let closing = false;

function resolveWorkspace(raw) {
  const target = raw ?? defaultCwd;
  if (!target) {
    throw new Error("Missing cwd. Pass the target workspace directory in `cwd` (or set AGY2CODEX_CWD).");
  }
  const resolved = resolve(target);
  let stat;
  try {
    stat = statSync(resolved);
  } catch {
    throw new Error(`Workspace directory does not exist: ${resolved}`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Workspace path is not a directory: ${resolved}`);
  }
  return resolved;
}

function recoverInterruptedJob() {
  const active = getActive.get();
  if (!active || active.owner_pid === process.pid) return;
  try {
    process.kill(active.owner_pid, 0);
  } catch (error) {
    if (error.code === "ESRCH") {
      closeJob.run("failed", null, "The MCP process closed before completion. Check the worktree before retrying an implementation.", active.id);
    }
  }
}

function prepareJob(mode, args) {
  const normalizedCwd = args.cwd ? resolve(args.cwd) : null;
  const model = args.model ?? defaultModel;
  const reasoningEffort = args.reasoning_effort ?? defaultReasoningEffort;
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([mode, args.conversation_id, normalizedCwd, model, reasoningEffort, args.message]))
    .digest("hex");
  db.exec("BEGIN IMMEDIATE");
  try {
    recoverInterruptedJob();
    const previous = args.request_key
      ? db.prepare("SELECT * FROM jobs WHERE request_key = ?").get(args.request_key)
      : undefined;
    if (previous && previous.fingerprint !== fingerprint) {
      throw new Error("Use a new request_key for a different task.");
    }
    if (previous) {
      db.exec("COMMIT");
      return { job: previous };
    }

    const active = getActive.get();
    if (active) {
      db.exec("COMMIT");
      return { busy: active };
    }
    const conversationId = args.conversation_id ?? randomUUID();
    const conversation = db.prepare("SELECT * FROM conversations WHERE id = ?").get(conversationId);
    if (args.conversation_id && !conversation) throw new Error("Unknown conversation_id.");

    let targetCwd;
    if (conversation) {
      if (conversation.cwd) {
        if (args.cwd && resolveWorkspace(args.cwd) !== conversation.cwd) {
          throw new Error("cwd does not match this conversation. Omit cwd to reuse it, or start a new conversation_id for a different workspace.");
        }
        targetCwd = conversation.cwd;
      } else {
        targetCwd = resolveWorkspace(args.cwd);
        db.prepare("UPDATE conversations SET cwd = ? WHERE id = ?").run(targetCwd, conversationId);
      }
    } else {
      targetCwd = resolveWorkspace(args.cwd);
      db.prepare("INSERT INTO conversations(id, cwd) VALUES (?, ?)").run(conversationId, targetCwd);
    }

    const id = randomUUID();
    db.prepare(`
      INSERT INTO jobs(id, conversation_id, mode, model, reasoning_effort, status, owner_pid, started_at, request_key, fingerprint)
      VALUES(?, ?, ?, ?, ?, 'running', ?, ?, ?, ?)
    `).run(id, conversationId, mode, model, reasoningEffort, process.pid, Date.now(), args.request_key ?? null, fingerprint);
    const job = getJob.get(id);
    db.exec("COMMIT");
    return { job, start: true, thread: conversation?.thread_id, cwd: targetCwd, model, reasoningEffort };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function result(value, isError = false) {
  return { isError, content: [{ type: "text", text: JSON.stringify(value) }] };
}

function showJob(job) {
  return {
    job_id: job.id,
    conversation_id: job.conversation_id,
    mode: job.mode,
    ...(job.model ? { model: job.model } : {}),
    ...(job.reasoning_effort ? { reasoning_effort: job.reasoning_effort } : {}),
    status: job.status,
    started_at: new Date(job.started_at).toISOString(),
    ...(job.progress ? { progress: job.progress } : {}),
    ...(job.response ? { response: job.response } : {}),
    ...(job.error ? { error: job.error } : {}),
  };
}

async function waitForJob(id, seconds, signal) {
  const deadline = Date.now() + seconds * 1_000;
  let job = getJob.get(id);
  while (job?.status === "running" && Date.now() < deadline) {
    await delay(Math.max(0, Math.min(500, deadline - Date.now())), undefined, { signal });
    job = getJob.get(id);
  }
  return job;
}

async function start(mode, args, signal) {
  if (closing) return result({ error: "The bridge is closing." }, true);
  const { job, start: isNew, thread, cwd: targetCwd, model, reasoningEffort, busy } = prepareJob(mode, args);
  if (busy) {
    return result({ status: "busy", active_job_id: busy.id, message: "Check the active job with codex_status, then retry." });
  }
  if (isNew) {
    const turnSignal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(20 * 60 * 1_000)]);
    running = runCodex({
      cwd: targetCwd, job: { mode, message: args.message, model, reasoningEffort }, thread, signal: turnSignal,
      onThread: (id) => db.prepare("UPDATE conversations SET thread_id = ? WHERE id = ?").run(id, job.conversation_id),
      onProgress: (text) => db.prepare("UPDATE jobs SET progress = ? WHERE id = ?").run(text.slice(0, 2_000), job.id),
    }).then(
      (response) => closeJob.run("completed", response, null, job.id),
      (error) => closeJob.run("failed", null, error.message, job.id),
    );
    running.catch((error) => console.error("Failed to store job outcome:", error.message));
  }
  return result(showJob(await waitForJob(job.id, args.wait_seconds ?? 20, signal)));
}

const waitSeconds = z.number().int().min(0).max(30).optional()
  .describe("Wait up to this many seconds before returning the job. Defaults to 20. Use 0 for an immediate response.");
const reasoningEfforts = ["none", "minimal", "low", "medium", "high", "xhigh"];
const handoff = {
  message: z.string().trim().min(1).max(24_000).describe("Task scope, context, and question or acceptance criteria."),
  cwd: z.string().trim().min(1).optional().describe("Absolute path to the target project workspace. Required when starting a new conversation (unless AGY2CODEX_CWD is set); optional when resuming a conversation_id."),
  model: z.string().trim().min(1).max(128).optional().describe(`Codex model to use. Defaults to ${defaultModel}. Pass explicitly to override when requested by the user.`),
  reasoning_effort: z.enum(reasoningEfforts).optional().describe(`Reasoning effort to use (${reasoningEfforts.join(", ")}). Defaults to ${defaultReasoningEffort}. Pass explicitly to override when requested by the user.`),
  conversation_id: z.uuid().optional().describe("Resume a conversation returned by this bridge. Omit to start a new project conversation."),
  request_key: z.string().trim().min(1).max(128).optional().describe("Reuse the same key when retrying the same request after a disconnect."),
  wait_seconds: waitSeconds,
};

server.registerTool("codex_discuss", {
  description: "Ask Codex to review a proposal, analyze code, or answer questions with read-only access to the target workspace.",
  inputSchema: handoff,
}, (args, extra) => start("discuss", args, extra.signal));

server.registerTool("codex_implement", {
  description: "Ask Codex to implement and verify a change in the target workspace after explicit approval from the user in the current Antigravity chat.",
  inputSchema: {
    ...handoff,
    user_approved: z.literal(true).describe("Set to true only when the human user has explicitly authorized this task."),
  },
}, (args, extra) => start("implement", args, extra.signal));

server.registerTool("codex_status", {
  description: "Poll a task started by codex_discuss or codex_implement and collect the final Codex response.",
  inputSchema: { job_id: z.uuid(), wait_seconds: waitSeconds },
  annotations: { readOnlyHint: true },
}, async (args, extra) => {
  recoverInterruptedJob();
  const job = await waitForJob(args.job_id, args.wait_seconds ?? 20, extra.signal);
  return job ? result(showJob(job)) : result({ error: "Unknown job_id." }, true);
});

async function stop() {
  if (closing) return;
  closing = true;
  shutdown.abort(new Error("The MCP client disconnected before the task completed. Check the worktree before retrying."));
  await running?.catch(() => {});
  db.close();
  process.exit(0);
}

server.server.onclose = () => void stop();
process.stdin.once("end", () => void stop());
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
await server.connect(new StdioServerTransport());
