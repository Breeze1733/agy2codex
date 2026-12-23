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

### Windows 输入框控件

从 v2.0.1 起，Windows 默认不会为了打开本机调试端口（CDP）而重启 Antigravity。只使用 MCP 工具时，按上面的步骤安装即可。要使用输入框旁的控件，可以在安装或升级时创建专用快捷方式。

```powershell
py -3 scripts/install.py --install-cdp-shortcut
```

保存工作，在 Antigravity 中按 **Ctrl+Q** 并确认退出，再从开始菜单打开 **Antigravity (agy2codex)**。运行 `py -3 scripts/doctor.py`，检查 `composer_cdp` 是否为 `PASS`。仅关闭窗口可能让程序继续在托盘运行。

安装器会自动查找 Antigravity。可用 `--antigravity-exe PATH` 指定程序，或用 `--shortcut-dir PATH` 指定快捷方式目录。已有自定义启动方式时，也可以自行加上 `--remote-debugging-port=0`。详见 [Windows 安装与诊断](docs/windows-testing.md#输入栏组件)。

## 在 Antigravity 中使用

一个需求对应一个 **Goal（目标）**。讨论、写代码、复核、返工都记录在同一条时间线上。Gemini 负责方案和验收，Astra 负责技术审查和实施。你可以随时指定只讨论、直接实施或加一次独立复核。

```mermaid
flowchart TD
    A[用户提出需求] --> B[Gemini 分析需求、阅读仓库]
    B --> C[智能路由 · 查询仓库历史经验]
    C --> D{任务复杂度与风险}

    D -->|简单且范围明确| E[Astra · medium 直接实施]
    D -->|常规或复杂需求| F[Gemini 起草方案和验收标准]
    F --> G[Astra · high 只读审查方案]
    G --> H[Gemini 综合意见并定稿]
    H --> I{方案是否已获授权}
    I -->|待确认| J[用户确认或调整]
    J -->|调整| F
    J -->|确认| K[实施路由]
    I -->|已授权| K

    K --> L[Astra · high 继承讨论上下文实施]
    E --> M[Gemini 检查实际 diff 并独立跑测试]
    L --> M
    M --> N{验收结果}
    N -->|存在缺陷| O[记录驳回原因并路由返工]
    O --> R[Astra · high 原实施会话修复]
    R --> M
    N -->|高风险或指定复核| P[Astra · high 新会话只读复核]
    P --> Q{Gemini 核实复核结论}
    Q -->|发现缺陷| O
    Q -->|通过| S[记录最终验收并交付用户]
    N -->|通过| S
    S --> T[汇总用量与可复用经验]
```

| 路径 | 适用场景 | 执行方式 |
| --- | --- | --- |
| 快速 | 需求明确的简单修复、小型配置调整 | Astra 用 `medium` 实施，Gemini 验收。发现缺陷后提到 `high` 返工。 |
| 标准 | 常规功能、多文件改动 | Gemini 起草，Astra 用 `high` 只读审查。方案确认后在原会话实施，再由 Gemini 验收。 |
| 深度 | 高风险改动、大型重构，或指定独立复核 | 可多轮讨论。实施后另开 Astra 只读会话检查实际工作目录，Gemini 核实结论并作最终判断。 |

路由从本机可用目录和白名单选择 **Astra**。简单任务用 `medium`（即 mid），常规、复杂、高风险、讨论、复核和返工用 `high`。同类任务曾出现推理不足时，路由也会提高强度。不会自动选择 `xhigh` 或 `max`。若所需组合不可用，会提示检查模型目录和白名单。

### 从讨论到交付

先给 Gemini 项目路径和目标，也可以指定是否停下来等你确认。

> 先用 agy2codex 讨论数据库迁移方案。看一下现有代码，列出回滚风险和验收方法，等我确认后再动手。

Gemini 调用 `codex_route` 获取只读讨论的路由，再用 `codex_discuss` 把方案交给 Astra。后续问题共用同一目标和会话。确认方案后可以这样说。

> 方案确认。沿用刚才的会话，以 workspace_write 权限实施。验证后再开一个独立会话做只读复核，先别提交。

Gemini 重新路由，带上原 `goal_id`、`task_id` 和 `approved=true`，用 `codex_resume` 交接实施。复核使用全新会话，查看实际实施目录。最终由 Gemini 对**实施轮**调用 `codex_review`。需要修复时返回原实施会话，复核会话保持只读。

讨论、实施和复核都在后台执行，完成后自动唤醒 Gemini，无需轮询。模型间使用英文提示和报告。Gemini 用你的语言沟通，项目中的命令、路径、标识符和引用保留原文。

### 额度耗尽后继续

Codex 确认额度耗尽时，Gemini 会暂停当前协作，保留任务编号和已有改动，告诉你停在哪一步，并在可用时给出重置时间。此时 Gemini 结束当前轮，等你回到原聊天说「继续」。

收到「继续」后，Gemini 查询一次额度。恢复后从暂停处接着做，仍在讨论的任务继续只读讨论，已批准的实施沿用原有范围和权限。额度仍不足或暂时无法确认时，任务继续等待你的下一次消息。

### 独立派发与 Git 工作树

方案已定且需要独立会话或工作树时，用 `codex_dispatch` 提交包含背景、范围和验收命令的完整规格。单任务默认在指定目录运行。同一仓库并行实施时，为每项任务设置 `use_worktree: true`，从 `base_ref`（默认 `HEAD`）创建独立工作树和 `codex/<task_id>-r<轮次>` 分支。

直接在项目目录运行时，`git.diff_stat` 从任务开始时记录的提交计算，涵盖 Codex 在任务中已提交的改动。

验收后先合并或挑拣所需提交，再用 `codex_cleanup_worktree` 清理工作树。传 `delete_branch: true` 可一并请求删除任务分支。

### 运行选项

在 Antigravity 输入框的 agy2codex 控件中可以设置默认权限。设置保存在状态目录的 `settings.json` 中，初始值为 `full_access`。新派发和讨论转实施使用默认权限，已开始的实施任务续接时沿用上一轮权限。任务详情会显示实际使用的策略及其来源。

| 选项 | 行为 |
| --- | --- |
| `permission_mode` | 派发或实施续接可按轮选择 `full_access`（全权限）、`approve_for_me`（工作区写入，自动审查提权请求）、`workspace_write`（工作区写入）、`read_only`（只读）。讨论固定只读。 |
| `sandbox` | 继续支持 `read-only`、`workspace-write` 和 `danger-full-access`。每轮可传 `sandbox` 或 `permission_mode` 中的一项。 |
| `model`、`reasoning_effort` | 默认采用本轮推荐的 Astra 和推理强度。用户明确指定更高档位时需要填写 `selection_origin=user_specified` 和 `override_reason`。 |
| `fast_mode` | 控制 Codex 极速服务，可按轮覆盖或在输入框控件切换。与流程中的快速路径相互独立。 |
| `operation_key` | 每轮路由生成或传入一个新键。执行时原样传回 `decision_id` 和该键。相同请求遇到传输中断可复用，已记录的失败轮次另取新键并传 `retry_of_round_id`。兼容旧名 `request_key`。 |

> [!IMPORTANT]
> 全权限模式以当前系统用户权限运行。Git 工作树隔离分支和工作目录，写入权限由沙箱决定。

## 任务监控

在 Antigravity App 打开 **agy2codex** 面板，可查看任务进度、讨论或实施阶段、沙箱、模型、用量和失败原因，也可取消任务或填写反馈。面板默认显示简体中文，可用 **EN** / **中文** 切换。Antigravity CLI 用户可在安装时加 `--install-statusline`，把运行中的任务显示在状态栏。

在仓库根目录运行以下命令。macOS 和 Linux 将 `py -3` 换成 `python3`。

| 命令 | 用途 |
| --- | --- |
| `py -3 scripts/watch.py` | 交互式终端监控，按目标查看会话与验收记录。 |
| `py -3 scripts/watch.py --demo` | 使用演示数据预览终端面板。 |
| `py -3 scripts/watch.py --follow TASK_ID` | 跟踪指定会话的事件。 |
| `py -3 scripts/analytics.py summary` | 查看交付、返工、用量和推理强度统计。 |
| `py -3 scripts/watch.py --legacy --once` | 查看升级前的直接任务。 |

新任务存放在 `~/.gemini/codex-castor/v2/castor.db`，提示、报告和事件文件位于 `v2/tasks/`。讨论和复核计入总耗时与 Token，单独显示次数，不计入实施返工或一次通过率。

安装器只部署一个新版 `hook.py`，升级时会移除原来的 `hook_v2.py`。钩子只处理 v2 唤醒，在摘要中区分讨论、实施、复核和返工，按可用数据展示模型、耗时和 Token 用量。Astra 统一流程中每轮成功后的首条用户回复单独记录在本机，不自动评分或批准方案。旧版 `tasks/` 和 `telemetry.jsonl` 保留原位置，可通过 `codex_tasks` 或命令行 `--legacy` 查阅。

<details>
<summary>MCP 工具速查</summary>

| 工具 | 用途 |
| --- | --- |
| `codex_route` | 每轮先选择阶段、复杂度和风险，获取历史经验、推荐模型及执行凭据。 |
| `codex_discuss` | 在 `discussion` 阶段只读讨论，或在 `audit` 阶段独立复核。 |
| `codex_dispatch` | 派发独立实施任务，按需创建工作树。 |
| `codex_resume` | 在原会话实施已确认的方案、续接下一阶段或修复被驳回的交付。 |
| `codex_review` | Gemini 记录最终通过、阶段通过、驳回、阻塞或终止目标。 |
| `codex_status`、`codex_cancel` | 按需查进度或取消执行。 |
| `codex_monitor`、`codex_tasks` | 打开目标面板或兼容旧任务的面板。 |
| `codex_feedback`、`codex_settings` | 用户在面板中反馈质量和匹配度、归档目标或调整设置。 |
| `codex_cleanup_worktree` | 在确认改动安全保留后清理托管工作树。 |

</details>

## 配置与排查

| 环境变量 | 用途 |
| --- | --- |
| `CODEX_BIN` | 指定本地 Codex CLI。安装器也支持 `--codex-bin`。 |
| `CODEX_CASTOR_STATE_DIR` | 指定历史和状态目录。自定义时，服务、钩子和终端工具使用同一路径。 |
| `CODEX_CASTOR_LANG` | 设置唤醒摘要、`watch.py` 和 `statusline.py` 的语言，支持 `zh`（默认）和 `en`。两个脚本也支持 `--lang`。 |
| `AGY2CODEX_CAPTURE_REPLIES` | 在钩子环境中设为 `0`，关闭统一流程的首次回复记录。 |
| `CODEX_CASTOR_ENABLE_WINDOWS_AUTO_RELAUNCH` | 如需自动重启，先关闭 Antigravity 的 **Run in background**，再在 MCP 服务环境中设为 `1`。 |
| `CODEX_CASTOR_DISABLE_AUTO_RELAUNCH` | 设为 `1` 禁止自动重启，优先于 Windows 启用选项。macOS 和 Linux 默认允许自动重启。 |
| `CODEX_CASTOR_DISABLE_COMPOSER_UI` | 设为 `1` 可关闭 Antigravity App 输入框旁的控件。 |

- **预览安装。** 给安装命令加 `--dry-run`。
- **连接异常。** 运行 `py -3 scripts/doctor.py` 检查安装，加 `--repo-only` 可检查仓库版本的服务和握手。
- **任务失败。** 先在面板检查失败原因，或看工具结果中的 `report` 和 `git`，再按 `artifacts` 指向的位置查看日志。
- **卸载。** 关闭 Antigravity 后运行 `py -3 scripts/install.py --uninstall`。默认保留历史和托管工作树。加 `--purge-state` 会删除默认状态目录及其中的文件。

macOS 和 Linux 将上述命令的 `py -3` 换成 `python3`。自动化测试命令和客户端验收步骤见 [Windows 测试说明](docs/windows-testing.md)。

## 许可证

[MIT](LICENSE)
