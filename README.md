# agy2codex

[![M8ven Score](https://m8ven.ai/badge/mcp/breeze1733-agy2codex-8c4tjz?v=7da11415aa65f431b05061f6e0eb617a)](https://m8ven.ai/mcp/breeze1733-agy2codex-8c4tjz?s=readme)
[![Python 3.9+](https://img.shields.io/badge/Python-3.9%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE) [![MCP](https://img.shields.io/badge/MCP-server-blueviolet)](https://modelcontextprotocol.io/)

## Why

Gemini 比较会讲人话，想法丰富也多，可惜幻觉很重。GPT 江湖人称全自动叠加机，做事仔细但防御性实在太强。所以搭建 `agy2codex`，让 Antigravity 里的 Gemini 和本地 Codex 先聊聊方案，拿实际代码核对各自的判断。Codex 接着刚才的讨论动手，Gemini 再自己看改动、跑测试，回来讲清楚做成了什么，还有哪些地方要收尾。项目是基于 [Codex Castor](https://github.com/JAY201368/codex-castor) 进行个性化适配修改。

[快速开始](#快速开始) · [在 Antigravity 中使用](#在-antigravity-中使用) · [任务监控](#任务监控) · [配置与排查](#配置与排查)

## 快速开始

准备 **Python 3.9+、Git、Antigravity** 和已登录的本地 **Codex CLI**。服务使用 Python 标准库。Windows 使用原生 `codex.exe`。

在仓库根目录运行对应命令。

**Windows PowerShell**

```powershell
py -3 scripts/install.py
py -3 scripts/doctor.py
```

**macOS 和 Linux**

```sh
python3 scripts/install.py
python3 scripts/doctor.py
```

安装器注册 `agy2codex` MCP 服务，并部署 `codex-orchestrator` 技能、`GEMINI.md` 协作规则和 `PreInvocation` 钩子。服务文件位于 `~/.gemini/config/codex-castor/`，注册配置位于 `~/.gemini/config/mcp_config.json`。`doctor.py` 检查依赖、配置和 MCP 握手。完成后重新加载 Antigravity。

> [!TIP]
> 已安装的版本可以用同一条安装命令更新。若通过 CC Switch 管理 MCP，在 `agy2codex` 条目里同步新版 `tools` 列表和本机路径。后台设置见 [MCP 配置示例](config/mcp_config.example.json)。

## 在 Antigravity 中使用

```mermaid
flowchart LR
    Discuss["只读讨论<br/>codex_discuss"] --> Approve["用户确认"]
    Approve --> Implement["原会话实施<br/>codex_resume"]
    Implement --> Review["Gemini 独立验收"]
    Review -->|需要返工| Implement
```

### 从讨论到交付

先在聊天里给 Gemini 项目路径和目标。

> 请用 agy2codex 和 Codex 只读评审这次改动。先看现有代码，告诉我风险、待确认问题和验收方法。等我确认后再动手。

有疑问就在同一聊天里追问。Gemini 用原 `task_id` 继续 `codex_discuss`。你确认方案后，可以这样交接。

> 方案确认。请把决定交回刚才的 Codex 会话，用 `workspace-write` 实施。完成后请检查实际 diff，并独立跑一遍约定的测试。

Gemini 用原 `task_id` 调用 `codex_resume`，Codex 沿用讨论上下文和工作目录。Gemini 对照报告核对实际改动和测试，有缺陷就把具体反馈交回原任务。讨论、独立派发和续接在后台执行，结果会自动返回 Antigravity。

`codex-orchestrator` 让 Gemini 用英文向 Codex 提交问题、规格和反馈，并请求英文报告。Gemini 用你的语言汇报，项目中的代码、命令、路径和原文照录。

### 额度耗尽后继续

Codex 确认额度耗尽时，Gemini 会暂停当前协作，保留任务编号和已有改动，告诉你停在哪一步，并在可用时给出重置时间。此时 Gemini 结束当前轮，等你回到原聊天说「继续」。

收到「继续」后，Gemini 查询一次额度。恢复后从暂停处接着做，仍在讨论的任务继续只读讨论，已批准的实施沿用原有范围和权限。额度仍不足或暂时无法确认时，任务继续等待你的下一次消息。

### 独立派发与 Git 工作树

方案已定且需要独立会话或工作树时，用 `codex_dispatch` 提交包含背景、范围和验收命令的完整规格。单任务默认在指定目录运行。同一仓库并行实施时，为每项任务设置 `use_worktree: true`，从 `base_ref`（默认 `HEAD`）创建独立工作树和 `codex/<task_id>` 分支。

直接在项目目录运行时，`git.diff_stat` 从任务开始时记录的提交计算，涵盖 Codex 在任务中已提交的改动。

验收后先合并或挑拣所需提交，再用 `codex_cleanup_worktree` 清理工作树。传 `delete_branch: true` 可一并请求删除任务分支。

### 运行选项

在 Antigravity 输入框的 agy2codex 控件中可以设置默认权限。设置保存在状态目录的 `settings.json` 中，初始值为 `full_access`。新派发和讨论转实施使用默认权限，已开始的实施任务续接时沿用上一轮权限。任务详情会显示实际使用的策略及其来源。

| 选项 | 行为 |
| --- | --- |
| `permission_mode` | 派发或实施续接可按轮选择 `full_access`（全权限）、`approve_for_me`（工作区写入，自动审查提权请求）、`workspace_write`（工作区写入）、`read_only`（只读）。讨论固定只读。 |
| `sandbox` | 继续支持 `read-only`、`workspace-write` 和 `danger-full-access`。每轮可传 `sandbox` 或 `permission_mode` 中的一项。 |
| `model`、`reasoning_effort` | 三个后台工具均可指定。编排技能会参考本机 Codex 模型缓存。续接分别沿用上一轮实际使用的模型和推理强度。可单独覆盖任一项。 |
| `fast_mode` | 三个后台工具均可按轮覆盖。Antigravity App 显示 agy2codex 输入框控件时，也可在控件里切换。 |
| `request_key` | 去除首尾空白后为 1 至 128 字符。同一提交因传输问题重试时复用原键，任务完成后可取回原结果并看到 `idempotent_replay: true`。新请求使用新键。 |

> [!IMPORTANT]
> 全权限模式以当前系统用户权限运行。Git 工作树隔离分支和工作目录，写入权限由沙箱决定。

## 任务监控

在 Antigravity App 打开 **agy2codex** 面板，可查看任务进度、讨论或实施阶段、沙箱、模型、用量和失败原因，也可取消任务或填写反馈。面板默认显示简体中文，可用 **EN** / **中文** 切换。Antigravity CLI 用户可在安装时加 `--install-statusline`，把运行中的任务显示在状态栏。

在仓库根目录运行以下命令。macOS 和 Linux 将 `py -3` 换成 `python3`。

| 命令 | 用途 |
| --- | --- |
| `py -3 scripts/watch.py` | 查看任务列表和进度。 |
| `py -3 scripts/watch.py --follow TASK_ID` | 跟踪指定任务的事件。 |
| `py -3 scripts/analytics.py summary` | 汇总历史运行数据。 |

默认历史目录为 `~/.gemini/codex-castor/`。`tasks/<task_id>/` 保存规格、讨论、实施反馈、日志和报告。`telemetry.jsonl`、`telemetry.csv` 和 `report.md` 汇总运行数据和反馈。安装的钩子会记录每轮结束后的首条用户回复。

<details>
<summary>MCP 工具速查</summary>

| 工具 | 用途 |
| --- | --- |
| `codex_discuss` | 用项目绝对路径 `workdir` 和 `message` 或 `message_file` 发起只读讨论，后续可传原 `task_id`。 |
| `codex_dispatch` | 用 `workdir` 和 `spec` 或 `spec_file` 派发独立任务。 |
| `codex_resume` | 用 `task_id` 和 `feedback` 或 `feedback_file` 从讨论转实施，或继续原实施任务。 |
| `codex_status` | 按 `task_id` 单次查询任务，省略时列出近期任务。 |
| `codex_cancel` | 按 `task_id` 停止运行中的任务。 |
| `codex_feedback` | 按 `task_id` 记录评分、验收结果和备注，可用 `round` 指定轮次。 |
| `codex_cleanup_worktree` | 按 `task_id` 清理托管 Git 工作树。 |
| `codex_monitor` | 打开面板或获取任务和额度快照。 |

</details>

## 配置与排查

| 环境变量 | 用途 |
| --- | --- |
| `CODEX_BIN` | 指定本地 Codex CLI。安装器也支持 `--codex-bin`。 |
| `CODEX_CASTOR_STATE_DIR` | 指定历史和状态目录。自定义时，服务、钩子和终端工具使用同一路径。 |
| `CODEX_CASTOR_LANG` | 设置 `watch.py` 和 `statusline.py` 的语言，支持 `zh`（默认）和 `en`。两个脚本也支持 `--lang`。 |
| `CODEX_CASTOR_DISABLE_COMPOSER_UI` | 设为 `1` 可关闭 Antigravity App 输入框旁的控件。 |

- **预览安装。** 给安装命令加 `--dry-run`。
- **连接异常。** 运行 `py -3 scripts/doctor.py` 检查安装，加 `--repo-only` 可检查仓库版本的服务和握手。
- **任务失败。** 先在面板检查失败原因，或看工具结果中的 `report` 和 `git`，再按 `artifacts` 指向的位置查看日志。
- **卸载。** 关闭 Antigravity 后运行 `py -3 scripts/install.py --uninstall`。默认保留历史和托管工作树。加 `--purge-state` 会删除默认状态目录及其中的文件。

macOS 和 Linux 将上述命令的 `py -3` 换成 `python3`。自动化测试命令和客户端验收步骤见 [Windows 测试说明](docs/windows-testing.md)。

## 许可证

[MIT](LICENSE)。本项目基于 [Codex Castor](https://github.com/JAY201368/codex-castor)（MIT）适配修改，上游版权声明保留在 LICENSE 中。
