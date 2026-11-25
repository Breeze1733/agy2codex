import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

const exec = promisify(execFile);
const baseOptions = [
  "--disable", "apps",
  "--disable", "computer_use",
  "--disable", "hooks",
  "--disable", "plugins",
  "-c", 'web_search="disabled"',
];

const instructions = `You are the implementation partner for the current project. The text below is a project message relayed by Antigravity. Follow the repository's instructions and distinguish assumptions from verified results. Reply in the language of the task.
In a discussion turn, review the proposal, explain feasibility and verification, and return concrete questions or decisions. Treat the turn as read-only.
In an implementation turn, stay within the approved task and preserve existing user changes. Prefer apply_patch for targeted edits and run relevant checks. Report changed files, checks actually run, results, and open issues, including any sandbox error that blocked a check. Do not commit, push, publish, or ask another agent to act. Do not disclose credentials or unrelated local data.`;

function command() {
  if (process.env.AGY2CODEX_EXE) return [process.env.AGY2CODEX_EXE, []];
  if (process.platform !== "win32") return ["codex", []];

  for (const directory of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    const bin = directory.replace(/^"|"$/g, "");
    const native = join(bin, "codex.exe");
    if (existsSync(native)) return [native, []];
    const script = join(bin, "node_modules", "@openai", "codex", "bin", "codex.js");
    if (existsSync(script)) return [process.execPath, [script]];
  }
  throw new Error("Codex CLI was not found. Install it or set AGY2CODEX_EXE.");
}

async function appServerOptions(executable, prefix, cwd, signal) {
  // Explicitly disable inherited MCP tools, which are outside the shell sandbox.
  const { stdout } = await exec(executable, [...prefix, ...baseOptions, "mcp", "list", "--json"], {
    cwd, signal, timeout: 20_000, windowsHide: true,
  });
  const overrides = JSON.parse(stdout).flatMap(({ name, enabled }) => enabled
    ? ["-c", `mcp_servers.${JSON.stringify(name)}={command="disabled",enabled=false}`]
    : []);
  return [...prefix, ...baseOptions, ...overrides, "app-server", "--stdio"];
}

function connect(executable, args, cwd, onNotification) {
  const child = spawn(executable, args, {
    cwd, windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
  });
  const pending = new Map();
  let lastId = 0;
  let failure;
  let rejectOnExit;
  const exit = new Promise((resolve) => child.once("close", resolve));
  const disconnected = new Promise((_, reject) => { rejectOnExit = reject; });
  // The process can exit while initialization is still in flight.
  disconnected.catch(() => {});

  function fail(error) {
    if (failure) return;
    failure = error;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
    rejectOnExit(error);
  }

  child.once("error", fail);
  child.stdin.on("error", fail);
  child.once("close", (code, signal) => {
    fail(new Error(`Codex App Server closed (${signal ?? code}).`));
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      fail(new Error("Codex App Server returned an invalid protocol message."));
      return;
    }

    if (message.method && message.id !== undefined) {
      // The bridge uses approvalPolicy=never and does not grant server requests.
      send({ id: message.id, error: { code: -32601, message: "Client action unavailable." } });
    } else if (message.id !== undefined) {
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    } else if (message.method) {
      onNotification(message.method, message.params);
    }
  });

  function send(message) {
    if (!failure) child.stdin.write(JSON.stringify(message) + "\n");
  }

  return {
    disconnected,
    notify(method, params) { send({ method, params }); },
    request(method, params) {
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        const id = ++lastId;
        pending.set(id, { resolve, reject });
        send({ id, method, params });
      });
    },
    async close() {
      child.stdin.end();
      const kill = setTimeout(() => child.kill(), 3_000);
      try {
        await exit;
      } finally {
        clearTimeout(kill);
      }
    },
  };
}

export async function runCodex({ cwd, job, thread, signal, onThread, onProgress }) {
  const [executable, prefix] = command();
  const args = await appServerOptions(executable, prefix, cwd, signal);
  signal.throwIfAborted();
  let threadId = thread;
  let turnId;
  let final = "";
  let finish;
  const completion = new Promise((resolve) => { finish = resolve; });
  const client = connect(executable, args, cwd, (method, params) => {
    if (params?.threadId !== threadId) return;
    if (method === "item/completed" && params.item?.type === "agentMessage") {
      if (params.item.phase === "commentary") onProgress(params.item.text);
      else final = params.item.text;
    } else if (method === "turn/completed") {
      finish(params.turn);
    }
  });

  let cancel;
  const aborted = new Promise((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  const sandbox = job.mode === "discuss" ? "read-only" : "workspace-write";

  try {
    return await Promise.race([client.disconnected, aborted, (async () => {
      await client.request("initialize", {
        clientInfo: { name: "agy2codex", version: "1.0.0" },
      });
      client.notify("initialized", {});
      const session = await client.request(thread ? "thread/resume" : "thread/start", {
        ...(thread ? { threadId: thread, excludeTurns: true } : {}),
        ...(job.model ? { model: job.model } : {}),
        cwd, sandbox, approvalPolicy: "never", developerInstructions: instructions,
      });
      threadId = session.thread.id;
      const sandboxPolicy = job.mode === "discuss"
        ? { type: "readOnly", networkAccess: false }
        : {
          type: "workspaceWrite", writableRoots: [cwd], networkAccess: false,
          excludeSlashTmp: true, excludeTmpdirEnvVar: true,
        };
      const turn = await client.request("turn/start", {
        threadId, cwd, sandboxPolicy, approvalPolicy: "never",
        ...(job.model ? { model: job.model } : {}),
        ...(job.reasoningEffort ? { effort: job.reasoningEffort } : {}),
        input: [{
          type: "text",
          text: `Antigravity project handoff. Mode: ${job.mode}.\n\n${job.message}`,
        }],
      });
      turnId = turn.turn.id;
      onThread(threadId);
      const result = await completion;
      if (result.id !== turnId || result.status !== "completed") {
        throw new Error(result.error?.message ?? `Codex turn ended with status ${result.status}.`);
      }
      if (!final) throw new Error("Codex completed the turn without a final reply.");
      return final;
    })()]);
  } finally {
    signal.removeEventListener("abort", cancel);
    if (signal.aborted && turnId) {
      await Promise.race([
        client.request("turn/interrupt", { threadId, turnId }).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2_000).unref()),
      ]);
    }
    await client.close();
  }
}
