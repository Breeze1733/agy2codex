# agy2codex (Antigravity ↔ Codex MCP 桥)

基于 https://github.com/JAY201368/codex-castor 进行个性化改造

在 Antigravity 聊天里，请它用 `agy2codex` 向 Codex 征询方案、继续讨论或落实已确认的任务。发给 Codex 的内容由 Antigravity 组织，Codex 的追问和结果通过工具返回。每个协作会话在 Codex App Server 中有独立上下文，并绑定到对应的工作区目录（`cwd`）。请复用同一个 `conversation_id` 来继续讨论和实现。

## 动机

ChatGPT 往往不太“讲人话”，但工程落地稳、推理可靠；Gemini 想象力更丰富、沟通直观，但更容易产生幻觉。这个 MCP 桥的初衷就是让两者互补协作——先由两者围绕方案互相讨论、交叉核验，再由用户拍板并落地实现，从而取得更好的效果。

## 使用

先在 Antigravity 里发起讨论。

> 请用 agy2codex 和 Codex 讨论这套方案。先让它审查可行性、边界条件和验证方法，再把它的疑问和你建议的修订告诉我。

决定实施后，在原聊天里确认方案。

> 我确认这个方案。请在原协作会话里交给 Codex 实现和验证，把改动文件、跑过的验证和遗留问题发回这里。

| 工具 | 行为 |
| --- | --- |
| `codex_discuss` | 以只读模式讨论。提交 `message` 和目标项目路径 `cwd`（续聊时提交先前的 `conversation_id` 即可自动沿用原 `cwd`）；可选传入 `model` 和 `reasoning_effort` 覆写本次模型配置。 |
| `codex_implement` | 在目标仓库里实现并验证。提交 `message`、`cwd`（或复用 `conversation_id`）、明确的验收标准，以及当前聊天中用户已经同意的 `user_approved: true`；同样支持通过 `model` 和 `reasoning_effort` 覆写本次模型配置。 |
| `codex_status` | 用 `job_id` 查询进度或取回最终回复。 |

### 模型与推理强度

- **默认配置**：`model = "gpt-6.2-sol"`，`reasoning_effort = "high"`。
- **按次覆写**：在向 Antigravity 下达指令时，只要显式指定模型或推理强度（例如“用 `medium` 推理强度简单问一下 Codex”或指定其他模型名），调用 `codex_discuss` / `codex_implement` 时会通过 `model` / `reasoning_effort` 参数覆写本次请求的默认值（支持 `none` / `minimal` / `low` / `medium` / `high` / `xhigh`）。

工具默认等待 20 秒，可用 `wait_seconds` 设为 0 到 30 秒。返回 `running` 时用 `codex_status` 继续等待。`completed` 表示 Codex 已经回复。具体改动、验证结果和阻塞见 `response`。重复发送同一个请求时复用 `request_key`，以便取回原任务。桥一次运行一个任务。Antigravity 关闭或重启工具连接会中断该连接启动的任务。写入过程中断后，先查看工作区改动，再决定如何继续。

## 安装与配置

需要 Node.js 22.13 或以上版本，以及已登录的 Codex CLI。以下命令在本仓库根目录执行：

```powershell
npm ci
npm --silent run mcp-config
```

第二条命令输出可粘贴的 JSON。在 **CC Switch → MCP → 添加 MCP → 粘贴配置** 填入这段 JSON，并在「写入到」勾选 Antigravity（或直接写入 `~/.gemini/config/mcp_config.json`）。桌面端可在 **Customizations → Installed → MCP Servers** 查看连接。桌面端未刷新时，重开 Antigravity 后再检查。

### 可选环境变量

- `AGY2CODEX_MODEL`：自定义默认模型（未设置时默认为 `gpt-6.2-sol`）。
- `AGY2CODEX_REASONING_EFFORT`：自定义默认推理强度（未设置时默认为 `high`）。
- `AGY2CODEX_CWD`：默认目标工作区目录（当调用方未显式传入 `cwd` 时使用）。
- `AGY2CODEX_EXE`：自定义 Codex CLI 可执行文件路径。

桥通过本地标准输入输出调用 Codex App Server，复用 Codex 登录。讨论禁写，实施使用目标工作区写入沙箱。状态和回复保存在 `.local/jobs.sqlite`。Codex 会话历史由 Codex 存储。

如果实现回复包含 `app runtime provisioning service is unavailable`，Codex 的 Windows 沙箱未能启动任务所需的本地命令。讨论和状态查询仍可用。实现是否落盘、验证是否运行，以 Codex 回复和仓库实际内容为准。
