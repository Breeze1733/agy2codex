# agy2codex (Antigravity ↔ Codex MCP 桥)

基于 https://github.com/JAY201368/codex-castor 进行个性化改造

本项目在 Antigravity 中注册为 `agy2codex` MCP 服务。Gemini 负责梳理方案和验收，本地 Codex CLI 在指定目录中执行任务。需要继续同一个任务时，Gemini 可以用原 `task_id` 恢复 Codex 会话。

## 动机

ChatGPT 往往不太“讲人话”，但工程落地稳、推理可靠；Gemini 想象力更丰富、沟通直观，但更容易产生幻觉。这个 MCP 桥的初衷就是让两者互补协作——先由两者围绕方案互相讨论、交叉核验，再由用户拍板并落地实现，从而取得更好的效果。

## 使用方式

1. **只读讨论。** 请 Gemini 用 `codex_discuss` 把方案和项目绝对路径交给 Codex，核对可行性、边界条件和验收方法。讨论提示可用 `message` 或 `message_file`。继续追问时沿用返回的 `task_id`。
   > 请先和 Codex 讨论这次改动。列出需要我决定的问题，以及你们打算怎么验证。等我确认后再动手。
2. **确认后实施。** 用户批准后，Gemini 用 `codex_resume(task_id=..., feedback=...)` 把决定交回原会话，Codex 会带着讨论上下文在原目录实施。需要单独派发时，用 `codex_dispatch` 提交完整规格。同一仓库并行实施时，为每个任务设置 `use_worktree: true`，从 `base_ref`（默认 `HEAD`）建立独立工作树和 `codex/<task_id>` 分支。
3. **独立验收。** 三种调用均在后台运行，完成后自动唤醒 Gemini。Gemini 检查实际 diff，并独立运行验收命令。需要返工时，用原 `task_id` 和具体 `feedback` 续接。工作树验收通过后，先合并或挑拣提交，再用 `codex_cleanup_worktree` 清理工作树。

讨论固定使用 `read-only`。派发和续接支持 `sandbox`，可选 `danger-full-access`（全权限）、`workspace-write`（工作区可写）或 `read-only`（只读）。新派发及讨论转实施默认全权限，后续实施轮次继承上次的沙箱。只读模式下不能添加 `extra_writable_dirs`。

讨论、派发和续接均可传 `request_key`（去除首尾空白后为 1 至 128 个字符）。重试同一提交时复用原键。任务仍在运行时会提示任务编号，结束后返回原轮结果并标记 `idempotent_replay: true`。同键提交不同内容会报错。每次新的讨论或返工使用新键。

### MCP 工具

| 工具 | 用途 |
| --- | --- |
| `codex_discuss` | 只读评审方案，可用同一 `task_id` 继续讨论。 |
| `codex_dispatch` | 用 `workdir` 和 `spec` 或 `spec_file` 派发新任务。 |
| `codex_resume` | 用 `task_id` 和 `feedback` 或 `feedback_file` 续接原任务。 |
| `codex_status` | 用 `task_id` 单次查询状态，省略时列出近期任务。 |
| `codex_cancel` | 用 `task_id` 停止运行中的任务。 |
| `codex_feedback` | 按 `task_id` 记录评分、验收结论、标签或备注，可用 `round` 指定轮次。 |
| `codex_cleanup_worktree` | 用 `task_id` 清理该任务的托管 Git 工作树。 |
| `codex_monitor` | 打开 Antigravity App 的 agy2codex 面板，也可获取任务快照。 |

### 模型与推理强度

讨论、派发和续接都支持用 `model`、`reasoning_effort` 覆写本轮配置。可以直接在聊天中指定，例如「这轮用 `medium` 推理强度」。首次派发时，`codex-orchestrator` 技能会参考本机 Codex 的模型缓存选择可用的模型和推理强度。首次调用若省略这些参数，则由 Codex 配置决定。续接时可沿用原会话的设置。Antigravity App 的输入框旁若显示 Codex 控件，可在控件中切换极速模式（Fast mode），也可在单轮调用中用 `fast_mode` 指定。

## 安装与配置

需要 Python 3.9+、Git、Antigravity 和已登录的本地 Codex CLI。安装和运行使用 Python 标准库。Windows 请使用原生 `codex.exe`。在仓库根目录执行对应命令。

### Windows PowerShell

```powershell
py -3 scripts/install.py
py -3 scripts/doctor.py
```

### macOS 和 Linux

```sh
python3 scripts/install.py
python3 scripts/doctor.py
```

安装器会把服务文件复制到 `~/.gemini/config/codex-castor/`，在 `~/.gemini/config/mcp_config.json` 注册 `agy2codex`，并安装 `PreInvocation` 钩子、`codex-orchestrator` 技能和 `GEMINI.md` 协作规则。安装或更新后重启 Antigravity。`doctor.py` 会检查依赖、配置和 MCP 握手。

- 安装或更新时加 `--install-statusline`，可在 Antigravity CLI 状态栏查看运行中的任务。
- 安装前加 `--dry-run` 可预览配置改动。无法自动找到 Codex 时，可传 `--codex-bin` 指定可执行文件的完整路径。
- 手动配置可参考 [MCP 配置示例](config/mcp_config.example.json)。将 Python、服务脚本和 Codex 的路径替换为本机路径。安装器会一并配置技能和钩子。

### 可选环境变量

| 变量 | 用途 |
| --- | --- |
| `CODEX_BIN` | 指定 Codex CLI 可执行文件。安装器会尝试自动发现，也可用 `--codex-bin` 显式配置。 |
| `CODEX_CASTOR_STATE_DIR` | 覆盖运行状态目录，默认为 `~/.gemini/codex-castor/`。自定义时，让 MCP 服务、钩子和终端工具使用同一个目录。 |
| `CODEX_CASTOR_LANG` | 设置 `watch.py` 和 `statusline.py` 的显示语言，默认 `zh`，可设为 `en`。两个脚本也支持 `--lang zh` 或 `--lang en`。 |
| `CODEX_CASTOR_DISABLE_COMPOSER_UI` | 设为 `1` 可关闭 Antigravity App 输入框旁的 Codex 控件。 |

## 监控与任务记录

在 Antigravity App 打开 **agy2codex** 面板，可查看任务进度、运行模型、推理强度、用量和失败原因，也可取消任务或填写反馈。面板默认显示简体中文，可用 `EN` / `中文` 按钮切换。讨论、派发和续接的结果会自动返回，`codex_status` 适合在需要时单次查询。

在仓库根目录可用以下命令查看实时列表、追踪指定任务或汇总历史数据。macOS 和 Linux 将 `py -3` 换成 `python3`。

```powershell
py -3 scripts/watch.py
py -3 scripts/watch.py --follow TASK_ID
py -3 scripts/analytics.py summary
```

默认情况下，`~/.gemini/codex-castor/tasks/<task_id>/` 保存任务规格、各轮讨论提示（`discuss-rN.md`）、实施反馈、事件日志和交付报告。状态目录下的 `telemetry.jsonl`、`telemetry.csv` 和 `report.md` 汇总运行数据和用户反馈。安装的 `PreInvocation` 钩子会在任务完成后记录用户的首条回复。

## 排查与卸载

- 连接或工具异常时，先运行 `py -3 scripts/doctor.py` 检查已安装配置。只检查本仓库和 MCP 握手时，加 `--repo-only`。
- 任务失败时，先看 Monitor 或工具结果中的 `report` 和 `git`，再按 `artifacts` 指向的路径查看事件日志和 stderr。
- 卸载时先关闭 Antigravity，再运行 `py -3 scripts/install.py --uninstall`。默认保留运行状态。加 `--purge-state` 会删除默认状态目录及其中的任务历史和托管工作树文件。

macOS 和 Linux 的排查及卸载命令用 `python3` 替换 `py -3`。自动化测试和真实客户端的验收步骤见 [Windows 测试说明](docs/windows-testing.md)。
