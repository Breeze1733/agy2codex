(() => {
  "use strict";

  const WIDGET_VERSION = "1.1.4-zh";
  if (globalThis.__codexCastorWidget?.version === WIDGET_VERSION) return;
  globalThis.__codexCastorWidget?.dispose();

  const localeStorageKey = "codex-castor-lang";
  const I18N = {
    zh: {
      fast: "极速", fastOn: "极速 开", fastOff: "极速 关", fastMode: "极速模式",
      fastDescription: "2倍速 · 配额消耗更高", refreshing: "刷新中…",
      quota: "Codex 配额", quotaPlan: "Codex 配额 ({plan})",
      quotaWindow: "{label}: 剩余 {remaining}%（已用 {used}%）", quotaReset: "，重置于 {time}",
      quotaEmpty: "配额不可用 — 点击刷新", quotaUnavailable: "配额不可用", refresh: "点击刷新",
      timeout: "agy2codex 未响应", refreshFailed: "无法刷新配额，请重试。",
      fastFailed: "无法保存极速模式，请重试。", connectionFailed: "无法连接到 agy2codex，请重试。",
      replaced: "agy2codex 挂件已替换",
      permissions: "权限策略", permissionFailed: "无法保存权限策略，请重试。",
      full_access: "全权限", full_accessDescription: "无沙箱，跳过审批",
      approve_for_me: "代为审批", approve_for_meDescription: "允许写入工作区，自动审查提权请求",
      workspace_write: "工作区写入", workspace_writeDescription: "仅写入工作区，无提权审批",
      read_only: "只读", read_onlyDescription: "仅查看文件",
    },
    en: {
      fast: "Fast", fastOn: "Fast ON", fastOff: "Fast OFF", fastMode: "Fast mode",
      fastDescription: "2x speed · higher usage", refreshing: "Refreshing…",
      quota: "Codex quota", quotaPlan: "Codex quota ({plan})",
      quotaWindow: "{label}: {remaining}% left ({used}% used)", quotaReset: ", resets {time}",
      quotaEmpty: "Quota unavailable — click to refresh", quotaUnavailable: "Quota unavailable", refresh: "Click to refresh",
      timeout: "agy2codex did not respond", refreshFailed: "Could not refresh quota. Try again.",
      fastFailed: "Could not save Fast mode. Try again.", connectionFailed: "Could not reach agy2codex. Try again.",
      replaced: "agy2codex widget was replaced",
      permissions: "Permissions", permissionFailed: "Could not save permission mode. Try again.",
      full_access: "Full access", full_accessDescription: "No sandbox · skip all approvals",
      approve_for_me: "Approve for me", approve_for_meDescription: "Workspace sandbox · auto-review escalations",
      workspace_write: "Workspace write", workspace_writeDescription: "Write in workspace only · no escalations",
      read_only: "Read only", read_onlyDescription: "Inspect files only",
    },
  };
  function resolveLocale() {
    try { return /^en(?:-us)?$/i.test(localStorage.getItem(localeStorageKey)?.trim()) ? "en" : "zh"; }
    catch { return "zh"; }
  }
  let locale = resolveLocale();
  function t(key, vars = {}) {
    return (I18N[locale][key] ?? I18N.en[key] ?? key).replace(/\{(\w+)\}/g, (placeholder, name) => vars[name] ?? placeholder);
  }
  function onStorage(event) {
    if (event.key === localeStorageKey || event.key === null) {
      locale = resolveLocale();
      render();
    }
  }

  const rootSelector = '[data-codex-castor-root="composer"]';
  const monitorIconSelector = '[data-codex-castor-root="monitor-icon"]';
  const cardSelector = ".surface-composer-card";
  const modelSelector = '[data-testid="model-selector-trigger"]';
  const portalId = "codex-castor-composer-popover";
  const tooltipId = "codex-castor-composer-tooltip";
  const ownSelector = `${rootSelector}, #${portalId}, #${tooltipId}, ${monitorIconSelector}`;
  const mounts = new Map();
  const monitorIcons = new Map();
  const pending = new Map();
  const permissionOptions = ["full_access", "approve_for_me", "workspace_write", "read_only"];
  const requestPrefix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let nextRequest = 0;
  let nextMount = 0;
  const state = { settings: { fast_mode: false, permission_mode: "full_access" }, quota: null };
  let active = null;
  let currentSummary = "";
  let tooltipMount = null;
  let tooltipTimer;
  let refreshing = false;
  let pendingFast = null;
  let pendingPermission = null;
  let quotaError = "";
  let fastError = "";
  let permissionError = "";
  let frame = 0;
  let observer;
  let disposed = false;

  const style = document.createElement("style");
  style.textContent = `
    ${ownSelector} {
      --cc-popover: var(--popover, #fff);
      --cc-foreground: var(--popover-foreground, var(--foreground, #182336));
      --cc-muted: var(--muted-foreground, #606d7f);
      --cc-border: var(--border, #e4e8ee);
      --cc-hover: var(--accent, #f2f4f7);
      --cc-track: #e4e8ee;
      --cc-fast: #a65008;
      --cc-switch-on: #9b510e;
      --cc-error: #b91c1c;
      --cc-quota-green: #1e9e4a;
      --cc-quota-blue: #2f7cf6;
      --cc-quota-yellow: #d99100;
      --cc-quota-red: #dc362e;
      font-family: inherit;
    }
    ${rootSelector}[data-cc-theme="dark"], #${portalId}[data-cc-theme="dark"],
    #${tooltipId}[data-cc-theme="dark"], ${monitorIconSelector}[data-cc-theme="dark"] {
      --cc-popover: var(--popover, #1b2029);
      --cc-foreground: var(--popover-foreground, var(--foreground, #ecf0f5));
      --cc-muted: var(--muted-foreground, #9ca9ba);
      --cc-border: var(--border, #394351);
      --cc-hover: var(--accent, #242b36);
      --cc-track: #394351;
      --cc-fast: #fbbf24;
      --cc-switch-on: #b96b14;
      --cc-error: #f87171;
      --cc-quota-green: #4ade80;
      --cc-quota-blue: #60a5fa;
      --cc-quota-yellow: #facc15;
      --cc-quota-red: #f87171;
    }
    ${rootSelector} { display: inline-flex; align-items: center; flex: none; }
    ${rootSelector} .cc-trigger, #${portalId} button {
      appearance: none; border: 0; background: transparent; color: inherit;
      font: inherit; cursor: pointer; box-sizing: border-box;
    }
    ${rootSelector} .cc-trigger {
      display: inline-flex; align-items: center; justify-content: center; gap: 4px;
      height: 28px; min-width: 28px; padding: 0 6px; border-radius: 6px;
      border: 1px solid transparent; color: var(--cc-muted);
    }
    ${rootSelector} .cc-trigger:hover, ${rootSelector} .cc-trigger:active,
    ${rootSelector} .cc-trigger[aria-expanded="true"] {
      background: var(--cc-hover); color: var(--cc-foreground);
    }
    ${rootSelector} .cc-trigger[data-fast="true"] .cc-trigger-label { color: var(--cc-fast); }
    [data-cc-replaced-icon="true"] { display: none !important; }
    ${monitorIconSelector} {
      display: inline-block; width: var(--cc-monitor-icon-size, 18px);
      height: var(--cc-monitor-icon-size, 18px); flex: none; vertical-align: middle;
      background: currentColor;
      clip-path: polygon(55% 0, 13% 57%, 45% 57%, 39% 100%, 87% 38%, 55% 38%);
    }
    ${rootSelector} .cc-trigger-label { font-size: 11px; font-weight: 550; }
    ${rootSelector} [hidden], #${portalId} [hidden] { display: none !important; }
    ${rootSelector} button:focus-visible, #${portalId} button:focus-visible {
      outline: 2px solid var(--cc-foreground); outline-offset: 2px;
    }
    #${portalId} {
      position: fixed; z-index: 2147483000; box-sizing: border-box;
      width: 284px; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px);
      overflow: auto; padding: 12px; border: 1px solid var(--cc-border); border-radius: 10px;
      background: var(--cc-popover); color: var(--cc-foreground);
      box-shadow: 0 5px 16px rgb(0 0 0 / 0.16);
      line-height: 1.4; font-size: 12.5px;
    }
    #${tooltipId} {
      position: fixed; z-index: 2147483001; box-sizing: border-box; pointer-events: none;
      padding: 5px 12px; border-radius: 9999px;
      border: 1px solid var(--cc-border); background: var(--cc-popover); color: var(--cc-foreground);
      box-shadow: 0 4px 12px rgb(0 0 0 / 0.10), 0 1px 3px rgb(0 0 0 / 0.06);
      font-size: 12px; font-weight: 400; line-height: 1.3; white-space: nowrap;
      width: max-content; max-width: calc(100vw - 16px); overflow: hidden; text-overflow: ellipsis;
      opacity: 0; transform: translateY(2px);
      transition: opacity 110ms ease, transform 110ms cubic-bezier(0.16, 1, 0.3, 1);
    }
    #${tooltipId}[data-cc-theme="dark"] {
      box-shadow: 0 6px 18px rgb(0 0 0 / 0.36), 0 1px 4px rgb(0 0 0 / 0.22);
    }
    #${tooltipId}[data-open="true"] { opacity: 1; transform: translateY(0); }
    #${portalId} .cc-header, #${portalId} .cc-fast-row {
      display: flex; justify-content: space-between; align-items: center; gap: 8px;
    }
    #${portalId} .cc-title { font-weight: 500; }
    #${portalId} .cc-time, #${portalId} .cc-subtitle { color: var(--cc-muted); font-size: 11px; }
    #${portalId} .cc-time, #${portalId} .cc-percent { font-variant-numeric: tabular-nums; }
    #${portalId} .cc-quota {
      width: 100%; display: block; margin-top: 4px; padding: 6px 0;
      text-align: start; border-radius: 4px;
    }
    #${portalId} .cc-quota:hover { background: var(--cc-hover); }
    #${portalId} .cc-windows {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 8px;
    }
    #${portalId} .cc-windows > :nth-child(even) {
      border-inline-start: 1px solid var(--cc-border); padding-inline-start: 8px;
    }
    #${portalId} .cc-window {
      display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; font-size: 11px;
    }
    #${portalId} .cc-window[data-tier="green"] { --cc-quota-color: var(--cc-quota-green); }
    #${portalId} .cc-window[data-tier="blue"] { --cc-quota-color: var(--cc-quota-blue); }
    #${portalId} .cc-window[data-tier="yellow"] { --cc-quota-color: var(--cc-quota-yellow); }
    #${portalId} .cc-window[data-tier="red"] { --cc-quota-color: var(--cc-quota-red); }
    #${portalId} .cc-label, #${portalId} .cc-empty { color: var(--cc-muted); }
    #${portalId} .cc-percent { color: var(--cc-quota-color); }
    #${portalId} .cc-quota-meter {
      width: 24px; min-width: 8px; height: 4px; border-radius: 4px;
      overflow: hidden; background: var(--cc-track);
    }
    #${portalId} .cc-quota-fill {
      display: block; height: 100%; border-radius: inherit; background: var(--cc-quota-color);
      transition: width 240ms ease, background-color 240ms ease;
    }
    #${portalId} .cc-divider { border-top: 1px solid var(--cc-border); margin: 10px 0; }
    #${portalId} .cc-fast-label { font-weight: 400; }
    #${portalId} .cc-switch {
      position: relative; flex: none; width: 34px; height: 19px; padding: 0;
      border-radius: 10px; background: var(--cc-muted);
      transition: background-color 150ms ease;
    }
    #${portalId} .cc-switch[aria-checked="true"] { background: var(--cc-switch-on); }
    #${portalId} .cc-switch::before {
      content: ""; position: absolute; top: 3px; left: 3px; width: 13px; height: 13px;
      border-radius: 50%; background: #fff; transition: transform 150ms ease;
    }
    #${portalId} .cc-switch[aria-checked="true"]::before { transform: translateX(15px); }
    #${portalId} .cc-section-label { margin-bottom: 4px; color: var(--cc-muted); font-size: 11px; font-weight: 500; }
    #${portalId} .cc-permissions { display: grid; gap: 2px; }
    #${portalId} .cc-permission-option {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px;
      width: 100%; padding: 5px 8px; border-radius: 5px; text-align: start;
    }
    #${portalId} .cc-permission-option:hover,
    #${portalId} .cc-permission-option[aria-checked="true"] { background: var(--cc-hover); }
    #${portalId} .cc-permission-title { display: block; font-size: 12.5px; font-weight: 400; }
    #${portalId} .cc-permission-desc { display: block; font-size: 11px; color: var(--cc-muted); }
    #${portalId} .cc-permission-option[aria-checked="false"] svg { visibility: hidden; }
    #${portalId} button[aria-busy="true"],
    #${portalId} .cc-permission-option[aria-disabled="true"] { cursor: progress; }
    #${portalId} .cc-error { color: var(--cc-error); font-size: 11px; margin: 4px 0 0; }
    #${portalId} ::selection { background: var(--cc-hover); color: var(--cc-foreground); }
    @media (max-width: 225px) {
      #${portalId} .cc-windows { grid-template-columns: 1fr; }
      #${portalId} .cc-windows > :nth-child(even) { border-inline-start: 0; padding-inline-start: 0; }
    }
    @media (prefers-reduced-motion: reduce) {
      #${portalId} .cc-quota-fill, #${portalId} .cc-switch, #${portalId} .cc-switch::before,
      #${tooltipId} { transition: none; }
    }
  `;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function svgNode(tag, attributes, ...children) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    element.append(...children);
    return element;
  }

  const triggerTooltip = node("div", "cc-tooltip");
  triggerTooltip.id = tooltipId;
  triggerTooltip.setAttribute("role", "tooltip");
  triggerTooltip.dataset.open = "false";

  const portal = node("div", "cc-popover");
  portal.id = portalId;
  portal.setAttribute("role", "dialog");
  portal.setAttribute("aria-label", "agy2codex");
  const header = node("div", "cc-header");
  const updated = node("span", "cc-time");
  updated.setAttribute("role", "status");
  header.append(node("span", "cc-title", "agy2codex"), updated);
  const quota = node("button", "cc-quota");
  quota.type = "button";
  const windows = node("span", "cc-windows");
  const empty = node("span", "cc-empty");
  quota.append(windows, empty);
  quota.addEventListener("click", refreshQuota);
  const quotaNotice = node("p", "cc-error");
  quotaNotice.setAttribute("role", "alert");
  const fastRow = node("div", "cc-fast-row");
  const fastCopy = node("div", "cc-fast-copy");
  const subtitle = node("div", "cc-subtitle");
  const fastLabel = node("div", "cc-fast-label");
  subtitle.id = "codex-castor-fast-description";
  fastCopy.append(fastLabel, subtitle);
  const fastSwitch = node("button", "cc-switch");
  fastSwitch.type = "button";
  fastSwitch.setAttribute("role", "switch");
  fastSwitch.setAttribute("aria-describedby", subtitle.id);
  fastSwitch.dataset.testid = "codex-castor-fast-switch";
  fastSwitch.addEventListener("click", toggleFast);
  fastRow.append(fastCopy, fastSwitch);
  const fastNotice = node("p", "cc-error");
  fastNotice.setAttribute("role", "alert");
  const permissions = node("div", "cc-permissions");
  permissions.setAttribute("role", "radiogroup");
  const permissionLabel = node("div", "cc-section-label");
  permissions.dataset.testid = "codex-castor-permissions";
  const permissionButtons = permissionOptions.map((value, index) => {
    const button = node("button", "cc-permission-option");
    button.type = "button";
    button.setAttribute("role", "radio");
    button.dataset.permissionMode = value;
    button.dataset.testid = `codex-castor-permission-${value}`;
    const copy = node("span", "cc-permission-copy");
    const title = node("span", "cc-permission-title");
    const desc = node("span", "cc-permission-desc");
    title.id = `${button.dataset.testid}-title`;
    desc.id = `${button.dataset.testid}-description`;
    button.setAttribute("aria-labelledby", title.id);
    button.setAttribute("aria-describedby", desc.id);
    copy.append(title, desc);
    const check = svgNode("svg", { width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": "true" },
      svgNode("path", { d: "m3 7 2.5 2.5L11 4", fill: "none", stroke: "currentColor",
        "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" }));
    button.append(copy, check);
    button.addEventListener("click", () => selectPermission(value));
    button.addEventListener("keydown", event => {
      const offset = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!offset) return;
      event.preventDefault();
      event.stopPropagation();
      if (pendingPermission !== null) return;
      const next = (index + offset + permissionOptions.length) % permissionOptions.length;
      permissionButtons[next].button.focus();
      selectPermission(permissionOptions[next]);
    });
    return { button, title, desc };
  });
  permissions.append(...permissionButtons.map(({ button }) => button));
  const permissionNotice = node("p", "cc-error");
  permissionNotice.setAttribute("role", "alert");
  portal.append(header, quota, quotaNotice, node("div", "cc-divider"), fastRow, fastNotice,
    node("div", "cc-divider"), permissionLabel, permissions, permissionNotice);

  function request(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = `${requestPrefix}-${++nextRequest}`;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(Object.assign(new Error(t("timeout")), {name: "TimeoutError"}));
      }, 16000);
      pending.set(id, { resolve, reject, timeout });
      try {
        globalThis.__codexCastorHost(JSON.stringify({ id, method, params }));
      } catch (error) {
        pending.delete(id);
        clearTimeout(timeout);
        reject(error);
      }
    });
  }

  function onHostReply(id, ok, data) {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timeout);
    if (ok) entry.resolve(data);
    else entry.reject(new Error(data?.message));
  }

  function onHostState(data) {
    if (!data || disposed) return;
    if (data.settings) state.settings = data.settings;
    if (Object.hasOwn(data, "quota")) {
      const current = Date.parse(state.quota?.updated_at);
      const incoming = Date.parse(data.quota?.updated_at);
      if (!(incoming < current)) state.quota = data.quota;
    }
    render();
  }

  function quotaWindows() {
    return Array.isArray(state.quota?.windows)
      ? state.quota.windows.filter(window => Number.isFinite(window?.remaining_percent))
      : [];
  }

  function isFast() {
    return pendingFast ?? Boolean(state.settings.fast_mode);
  }

  function currentPermissionMode() {
    return permissionOptions.includes(state.settings.permission_mode) ? state.settings.permission_mode : "full_access";
  }

  function render() {
    const available = quotaWindows();
    const fast = isFast();
    const mode = pendingPermission ?? currentPermissionMode();
    currentSummary = ["agy2codex", ...available.map(window => `${window.label} ${window.remaining_percent}%`),
      t(fast ? "fastOn" : "fastOff"), t(mode)].join(" · ");
    for (const mount of mounts.values()) {
      mount.button.setAttribute("aria-label", currentSummary);
      mount.button.dataset.fast = fast;
      mount.label.hidden = !fast;
      mount.label.textContent = t("fast");
    }
    if (triggerTooltip.isConnected) {
      triggerTooltip.textContent = currentSummary;
      positionTooltip();
    }
    if (!active) return;

    const timestamp = new Date(state.quota?.updated_at);
    const tag = locale === "zh" ? "zh-CN" : "en-US";
    updated.textContent = refreshing ? t("refreshing") : Number.isFinite(timestamp.getTime())
      ? timestamp.toLocaleTimeString(tag, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "";
    empty.textContent = t("quotaEmpty");
    fastLabel.textContent = t("fastMode");
    subtitle.textContent = t("fastDescription");
    fastSwitch.setAttribute("aria-label", t("fastMode"));
    quota.setAttribute("aria-busy", String(refreshing));
    while (windows.childElementCount > available.length) windows.lastElementChild.remove();
    const plan = state.quota?.plan_type;
    const tooltip = [plan ? t("quotaPlan", {plan}) : t("quota")];
    available.forEach((window, index) => {
      let item = windows.children[index];
      if (!item) {
        item = node("span", "cc-window");
        const meter = node("span", "cc-quota-meter");
        meter.setAttribute("aria-hidden", "true");
        meter.append(node("span", "cc-quota-fill"));
        item.append(node("span", "cc-label"), node("span", "cc-percent"), meter);
        windows.append(item);
      }
      const remaining = Math.max(0, Math.min(100, window.remaining_percent));
      const [label, percent, meter] = item.children;
      item.dataset.tier = remaining >= 75 ? "green" : remaining >= 45 ? "blue" : remaining >= 20 ? "yellow" : "red";
      label.textContent = window.label;
      percent.textContent = `${remaining}%`;
      meter.firstElementChild.style.width = `${remaining}%`;
      const reset = new Date(window.resets_at * 1000);
      const resetText = Number.isFinite(window.resets_at) && Number.isFinite(reset.getTime())
        ? t("quotaReset", {time: reset.toLocaleString(tag)}) : "";
      tooltip.push(t("quotaWindow", {label: window.label, remaining, used: window.used_percent}) + resetText);
    });
    windows.hidden = available.length === 0;
    empty.hidden = available.length > 0;
    if (!available.length) tooltip.push(t("quotaUnavailable"));
    tooltip.push(t("refresh"));
    quota.title = tooltip.join("\n");
    quota.setAttribute("aria-label", tooltip.join(locale === "zh" ? "。" : ". "));
    quotaNotice.hidden = !quotaError;
    quotaNotice.textContent = quotaError && t(quotaError);
    fastSwitch.setAttribute("aria-checked", String(fast));
    fastSwitch.setAttribute("aria-busy", String(pendingFast !== null));
    fastNotice.hidden = !fastError;
    fastNotice.textContent = fastError && t(fastError);
    permissions.setAttribute("aria-busy", String(pendingPermission !== null));
    permissions.setAttribute("aria-label", t("permissions"));
    permissionLabel.textContent = t("permissions");
    for (const { button, title, desc } of permissionButtons) {
      const value = button.dataset.permissionMode;
      const selected = value === mode;
      title.textContent = t(value);
      desc.textContent = t(value + "Description");
      button.setAttribute("aria-checked", String(selected));
      button.setAttribute("aria-disabled", String(pendingPermission !== null));
      button.tabIndex = selected ? 0 : -1;
    }
    permissionNotice.hidden = !permissionError;
    permissionNotice.textContent = permissionError && t(permissionError);
    position();
  }

  async function refreshQuota() {
    if (refreshing || disposed) return;
    refreshing = true;
    quotaError = "";
    render();
    try {
      onHostState(await request("refresh_quota"));
    } catch (error) {
      quotaError = error.name === "TimeoutError" ? "timeout" : "refreshFailed";
    } finally {
      refreshing = false;
      if (!disposed) render();
    }
  }

  async function toggleFast() {
    if (pendingFast !== null || disposed) return;
    pendingFast = !isFast();
    fastError = "";
    render();
    try {
      onHostState(await request("set_fast_mode", { fast_mode: pendingFast }));
    } catch (error) {
      fastError = error.name === "TimeoutError" ? "timeout" : "fastFailed";
    } finally {
      pendingFast = null;
      if (!disposed) render();
    }
  }

  async function selectPermission(mode) {
    if (pendingPermission !== null || disposed || mode === currentPermissionMode()) return;
    pendingPermission = mode;
    permissionError = "";
    render();
    try {
      onHostState(await request("set_permission_mode", { permission_mode: mode }));
    } catch {
      permissionError = "permissionFailed";
    } finally {
      pendingPermission = null;
      if (!disposed) render();
    }
  }

  function theme(card) {
    const root = document.documentElement;
    for (const element of [root, document.body]) {
      if (element.classList.contains("dark") || element.dataset.theme === "dark") return "dark";
      if (element.classList.contains("light") || element.dataset.theme === "light") return "light";
    }
    const scheme = getComputedStyle(card).colorScheme.match(/\b(dark|light)\b/g) || [];
    if (scheme.length === 1) return scheme[0];
    for (const element of [card, document.body, root]) {
      const color = getComputedStyle(element).backgroundColor;
      const channels = color.startsWith("rgb") ? color.match(/[\d.]+/g)?.map(Number) : null;
      if (!channels || channels.length < 3 || channels[3] === 0) continue;
      const [red, green, blue] = channels.slice(0, 3).map(value => {
        const srgb = value / 255;
        return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 0.22 ? "dark" : "light";
    }
    return preference.matches ? "dark" : "light";
  }

  function position() {
    if (!active?.mount.button.isConnected) return;
    const rect = active.mount.button.getBoundingClientRect();
    const width = portal.offsetWidth;
    const height = portal.offsetHeight;
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const margin = 8;
    const gap = 6;
    const above = rect.top - height - gap;
    const below = rect.bottom + gap;
    const preferred = above >= margin || below + height > viewportHeight - margin ? above : below;
    portal.style.left = `${Math.max(margin, Math.min(rect.left, viewportWidth - width - margin))}px`;
    portal.style.top = `${Math.max(margin, Math.min(preferred, viewportHeight - height - margin))}px`;
  }

  function positionTooltip() {
    if (!triggerTooltip.isConnected || !tooltipMount?.button.isConnected) return;
    triggerTooltip.dataset.ccTheme = tooltipMount.host.dataset.ccTheme;
    const rect = tooltipMount.button.getBoundingClientRect();
    const width = triggerTooltip.offsetWidth;
    const height = triggerTooltip.offsetHeight;
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const margin = 8;
    const gap = 8;
    const center = rect.left + (rect.width - width) / 2;
    const above = rect.top - height - gap;
    const below = rect.bottom + gap;
    const preferred = above >= margin || below + height > viewportHeight - margin ? above : below;
    triggerTooltip.style.left = `${Math.max(margin, Math.min(center, viewportWidth - width - margin))}px`;
    triggerTooltip.style.top = `${Math.max(margin, Math.min(preferred, viewportHeight - height - margin))}px`;
  }

  function hideTooltip() {
    if (!tooltipMount) return;
    clearTimeout(tooltipTimer);
    tooltipTimer = undefined;
    triggerTooltip.dataset.open = "false";
    tooltipMount.button.removeAttribute("aria-describedby");
    tooltipMount = null;
    triggerTooltip.remove();
  }

  function showTooltip(mount, delay) {
    if (disposed || active?.mount === mount) return;
    if (tooltipMount === mount && triggerTooltip.isConnected) return;
    hideTooltip();
    tooltipMount = mount;
    const show = () => {
      tooltipTimer = undefined;
      if (disposed || active?.mount === mount || !mount.button.isConnected) {
        hideTooltip();
        return;
      }
      triggerTooltip.textContent = currentSummary;
      document.body.append(triggerTooltip);
      positionTooltip();
      triggerTooltip.dataset.open = "true";
      mount.button.setAttribute("aria-describedby", tooltipId);
    };
    if (delay) tooltipTimer = setTimeout(show, delay);
    else show();
  }

  function onScroll() {
    position();
    positionTooltip();
  }

  async function open(mount, keyboard) {
    locale = resolveLocale();
    hideTooltip();
    const opening = { mount, keyboard };
    active = opening;
    mount.button.setAttribute("aria-expanded", "true");
    portal.dataset.ccTheme = mount.host.dataset.ccTheme;
    quotaError = "";
    fastError = "";
    permissionError = "";
    document.body.append(portal);
    render();
    if (keyboard) quota.focus({ preventScroll: true });
    try {
      onHostState(await request("state"));
      if (active === opening && !quotaWindows().length) refreshQuota();
    } catch (error) {
      if (active !== opening) return;
      quotaError = error.name === "TimeoutError" ? "timeout" : "connectionFailed";
      render();
    }
  }

  function close(restoreFocus = false) {
    if (!active) return;
    const { mount } = active;
    active = null;
    mount.button.setAttribute("aria-expanded", "false");
    portal.remove();
    if (restoreFocus && mount.button.isConnected) mount.button.focus({ preventScroll: true });
  }

  function outside(event) {
    if (active && !event.composedPath().includes(portal) && !event.composedPath().includes(active.mount.host)) close();
  }

  function escape(event) {
    if (event.key !== "Escape") return;
    if (active) {
      event.preventDefault();
      event.stopPropagation();
      close(active.keyboard || portal.contains(document.activeElement));
    }
    hideTooltip();
  }

  function mountButton() {
    const host = node("span", "cc-composer");
    host.dataset.codexCastorRoot = "composer";
    const button = node("button", "cc-trigger");
    button.type = "button";
    button.dataset.testid = "codex-castor-trigger";
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", portal.id);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [name, value] of Object.entries({
      width: 15, height: 15, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
      "stroke-width": 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true",
    })) svg.setAttribute(name, value);
    const bolt = document.createElementNS(svg.namespaceURI, "path");
    bolt.setAttribute("d", "M13 2.75 5.5 13h5.3l-.8 8.25L18.5 11h-5.3z");
    svg.append(bolt);
    const label = node("span", "cc-trigger-label");
    button.append(svg, label);
    host.append(button);
    const mount = { host, button, label };
    const dismissTooltip = () => {
      if (tooltipMount === mount) hideTooltip();
    };
    button.addEventListener("pointerenter", () => showTooltip(mount, 150));
    button.addEventListener("pointerleave", dismissTooltip);
    button.addEventListener("blur", dismissTooltip);
    button.addEventListener("pointerdown", dismissTooltip);
    button.addEventListener("focus", () => {
      let focusVisible;
      try {
        focusVisible = button.matches?.(":focus-visible");
      } catch {
        return;
      }
      if (focusVisible) showTooltip(mount, 0);
    });
    button.addEventListener("click", event => {
      dismissTooltip();
      if (active?.mount === mount) close();
      else {
        close();
        open(mount, event.detail === 0);
      }
    });
    return mount;
  }

  function composerAnchor(model, card) {
    for (let anchor = model; anchor && anchor !== card; anchor = anchor.parentElement) {
      const parent = getComputedStyle(anchor.parentElement);
      if (parent.display === "flex" && parent.flexDirection.startsWith("row")) return anchor;
    }
    return null;
  }

  function leadingMonitorSvg(control) {
    let svg;
    function reachesText(element) {
      if (element.localName === "svg") {
        const button = element.closest?.('button, [role="button"]');
        // Nested action buttons retain their icons. A decorative wrapper can hold the leading icon.
        if (!button || button === control || !control.contains(button) ||
            button.getAttribute("aria-hidden") === "true") svg ??= element;
        return false;
      }
      if (element.nodeType === 3) return Boolean(element.textContent.trim());
      if (element.nodeType === 8) return false;
      const children = element.childNodes ?? element.children ?? [];
      if (children.length === 0) return Boolean(element.textContent?.trim());
      return Array.from(children).some(reachesText);
    }
    return reachesText(control) ? svg : undefined;
  }

  function restoreMonitorIcon(svg, { badge }) {
    svg.removeAttribute("data-cc-replaced-icon");
    badge.remove();
  }

  function reconcileMonitorIcons() {
    const seenSvgs = new Set();
    for (const control of document.querySelectorAll('button, a, [role="tab"], [role="menuitem"], [role="option"], [role="treeitem"]')) {
      if (control.closest?.(ownSelector) || control.textContent?.trim() !== "agy2codex") continue;
      const svg = leadingMonitorSvg(control);
      if (!svg || seenSvgs.has(svg)) continue;
      seenSvgs.add(svg);
      let entry = monitorIcons.get(svg);
      if (!entry) {
        const badge = node("span", "cc-monitor-icon");
        badge.dataset.codexCastorRoot = "monitor-icon";
        badge.setAttribute("aria-hidden", "true");
        // Measure before hiding the SVG so later reconciliations keep the original size.
        const width = svg.getBoundingClientRect?.().width || Number(svg.getAttribute?.("width"));
        const size = width > 0 ? Math.max(16, Math.min(22, width + 2)) : 18;
        if (badge.style.setProperty) badge.style.setProperty("--cc-monitor-icon-size", `${size}px`);
        else badge.style.width = badge.style.height = `${size}px`;
        entry = { badge, control };
        monitorIcons.set(svg, entry);
      }
      entry.control = control;
      const { badge } = entry;
      if (svg.getAttribute("data-cc-replaced-icon") !== "true") svg.setAttribute("data-cc-replaced-icon", "true");
      if (svg.nextElementSibling !== badge) svg.after(badge);
      const mode = theme(entry.control);
      if (badge.dataset.ccTheme !== mode) badge.dataset.ccTheme = mode;
    }
    for (const [svg, entry] of monitorIcons) {
      if (seenSvgs.has(svg)) continue;
      restoreMonitorIcon(svg, entry);
      monitorIcons.delete(svg);
    }
  }

  function reconcile() {
    frame = 0;
    if (disposed) return;
    reconcileMonitorIcons();
    const seen = new Set();
    let added = false;
    for (const model of document.querySelectorAll(`${cardSelector} ${modelSelector}`)) {
      const card = model.closest(cardSelector);
      const anchor = composerAnchor(model, card);
      if (!anchor) continue;
      seen.add(model);
      let mount = mounts.get(model);
      if (!mount) {
        mount = mountButton();
        mounts.set(model, mount);
        added = true;
      }
      let adjacent = anchor;
      const ringSelector = '[data-agy-powertools-root="ring"]';
      while (adjacent.nextElementSibling?.matches(ringSelector)) adjacent = adjacent.nextElementSibling;
      if (adjacent.nextElementSibling !== mount.host) adjacent.after(mount.host);
      const mode = theme(card);
      if (mount.host.dataset.ccTheme !== mode) mount.host.dataset.ccTheme = mode;
      if (active?.mount === mount) portal.dataset.ccTheme = mode;
    }
    for (const [model, mount] of mounts) {
      if (seen.has(model)) continue;
      if (active?.mount === mount) close();
      if (tooltipMount === mount) hideTooltip();
      mount.host.remove();
      mounts.delete(model);
    }
    if (added) render();
    else {
      position();
      positionTooltip();
    }
  }

  function schedule() {
    if (!frame && !disposed) frame = requestAnimationFrame(reconcile);
  }

  const preference = matchMedia("(prefers-color-scheme: dark)");
  function start() {
    if (disposed) return;
    document.head.append(style);
    observer = new MutationObserver(records => {
      if (records.some(({ target }) => !(target.nodeType === 3 ? target.parentElement : target)?.closest?.(ownSelector))) {
        schedule();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ["class", "data-theme", "style", "role", "aria-hidden", "data-testid", "data-agy-powertools-root"] });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("resize", schedule);
    window.addEventListener("storage", onStorage);
    window.addEventListener("scroll", onScroll, true);
    preference.addEventListener("change", schedule);
    reconcile();
    request("state").then(onHostState).catch(() => {});
  }

  function dispose() {
    disposed = true;
    document.removeEventListener("DOMContentLoaded", start);
    observer?.disconnect();
    if (frame) cancelAnimationFrame(frame);
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", escape, true);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("scroll", onScroll, true);
    preference.removeEventListener("change", schedule);
    hideTooltip();
    close();
    for (const { host } of mounts.values()) host.remove();
    mounts.clear();
    for (const [svg, entry] of monitorIcons) restoreMonitorIcon(svg, entry);
    monitorIcons.clear();
    style.remove();
    for (const { timeout, reject } of pending.values()) {
      clearTimeout(timeout);
      reject(new Error(t("replaced")));
    }
    pending.clear();
    delete globalThis.__codexCastorWidget;
  }

  globalThis.__codexCastorWidget = { version: WIDGET_VERSION, dispose, onHostReply, onHostState };
  onHostState(globalThis.__codexCastorInitialState);
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
})();
