# dsh-chrome-devtools

让 DeepSeek Harness（dsh）的 agent 直接操作 Chrome：导航、快照可交互元素、点击、填表、拖拽、截图、
执行 JS、读控制台与网络请求。

目标是**不给 dsh 增加外部运行时**：插件用 Host 插件原生实现，直接用 Node 内置的 `fetch` 与 `WebSocket`
说 CDP（Chrome DevTools Protocol），不 npx、不依赖 Node 之外的运行时（也不需要 `chrome-devtools-mcp`）。
四种连接方案（启动新浏览器 / 复用当前浏览器 / 连调试端口 / WebSocket 直连）可在设置页里选，也能在运行时
用 `browser_connect` 随时切换；连接方案与工具集都有设置页。

适合两类使用：一是让 agent 在干净环境里跑浏览器自动化（方案 A），二是让 agent 复用你正在用的 Chrome
做日常调试与前端问题排查（方案 B：保留 Cookie、登录态与已打开的标签页）。

## 加载方式

加载方式：按需（skill: `browser-automation`；入口：`skill` 工具 / `/browser-automation`；关闭：该行 config 设 `onDemand: false`）

浏览器自动化是"任务需要才用"的情境型能力，工具 schema 常驻要付出每请求约 1.5 万字符的代价，所以默认按需：
22 个 `browser_*` 工具平时不在模型工具表里，加载本插件自带的 `browser-automation` skill 后**下一个模型步**
才出现。触发方式（任一即可，之后的会话内一直有效）：

1. 模型判断需要浏览器能力时调 `skill({ name: "browser-automation" })`；
2. 用户在输入框里输入 `/browser-automation` 斜杠调用；
3. resume / fork 之后，请求头里若已声明过本插件工具会自动放行（内存标记会丢，靠这个兜底）；工具仍不见就再加载一次 skill。

恢复常驻：把该行 config 的 `onDemand` 设为 `false`（`cordis.patch.yml` 里改，或在 profile 层覆盖该行配置），
然后**重载插件（重启 dsh）**——可见性视图在插件加载时建立，这个开关不像其它配置那样保存即生效。

边界：没有 `skill` 工具的模式（如 `minimal`）在插件视图层不门控、工具照旧可见，否则限制可见性等于把工具永久藏起来；
判据是该 Agent 自己 scope 的可见集（`ctx.tools.get('skill', agent)`）。`slim` 工具集同样受门控。

内置 `chat` 预设是另一层限制：它的根注册表 `tool-registry-native.allow` 只放行 `web_search` / `web_fetch`，
会把这些 `browser_*` 工具过滤掉——chat 中工具不可见、调用返回 `UNKNOWN_TOOL`，需要浏览器时请使用标准等模式。
插件的视图层 fail-open 只管自己的 `include` 层，不等于根注册表放行。

## 与运行时 cua / 内置 `computer-use` 技能的分工

网页与前端调试用本插件的 `browser_*`：它们直接走 Chrome DevTools Protocol，能拿 DOM 可交互元素快照与稳定 CSS selector、
读 console 与 network、在页面上下文 `browser_evaluate`、管理标签页、支持 headless 与四种连接方案（含复用当前 Chrome 的
auto-connect）——这些是桌面 GUI 自动化拿不到的独立价值。

操作**非网页的本机 GUI 应用**用运行时的 `cua_run_code`，并先按内置 `computer-use` 技能。`browser_*` 不是 `cua` 工具，
不需要为它加载 `computer-use`；`computer-use` 的“调用任何 cua 工具前先读”只约束 cua 工具，不适用于本插件。
DSH 当前默认开启自动电脑操作（`ui-cua`）并由原生提供方默认提供 `computer-use` 技能，两者可以并存、按任务对象选择。

## 安装

插件是标准的 dsh bundle（`dsh.bundle.patch`）：Host 半注册工具与连接层，Client 半画设置页。

```powershell
# 1) 装进目标 profile（本地路径即可）
dsh plugin --profile <profile> add <本插件目录>

# 2) 插件包自带依赖（@deepseek-ai/schemastery），装好后在插件目录跑一次
cd <本插件目录>
npm install

# 3) 重启 DeepSeek Harness（Loader 按 URL 缓存模块，改代码/新装插件都要重启）
```

装好后「设置 → 插件 → Chrome 浏览器」里出现配置页；标准 / 创造 / PTC / 极简等模式的 agent 都能用一组 `browser_*` 工具
（默认按需，见上一节）。内置 `chat` 预设只允许 `web_search` / `web_fetch`，不提供 `browser_*`。

## 工具

| 工具 | 作用 |
|---|---|
| `browser_status` | 当前方案、连接状态、Chrome 版本、四个方案的可用性探测 |
| `browser_connect` | 按方案连接（可临时覆盖 scheme / 地址 / headless 等参数） |
| `browser_disconnect` | 断开连接（可选关闭本插件启动的 Chrome） |
| `browser_navigate` | 打开 URL（可选新标签页、等待策略） |
| `browser_list_pages` | 列出所有标签页 |
| `browser_select_page` | 切换激活标签页 |
| `browser_close_page` | 关闭标签页 |
| `browser_screenshot` | 截图落盘（PNG/JPEG，支持整页），返回文件路径 |
| `browser_snapshot` | 生成页面可交互元素清单（含稳定 CSS selector），给模型定位元素用 |
| `browser_console` | 读取控制台消息与未捕获异常 |
| `browser_network` | 读取网络请求（方法、状态码、类型、失败原因） |
| `browser_click` | 真实鼠标事件点击元素中心 |
| `browser_fill` | 填表单（单字段或批量；对 React/Vue 受控组件生效） |
| `browser_type` | 逐字符键入文本 |
| `browser_press_key` | 按键（Enter/Tab/Escape/方向键/F1-F12 等） |
| `browser_hover` | 鼠标悬停 |
| `browser_drag` | 拖拽（从元素到元素） |
| `browser_wait_for` | 等待选择器出现或文本可见 |
| `browser_handle_dialog` | 处理 alert/confirm/prompt |
| `browser_upload_file` | 给 `<input type=file>` 设置文件 |
| `browser_evaluate` | 在页面上下文执行 JS |
| `browser_ping` | 最小连通性自检 |

`slim` 模式（配置项 `toolset: "slim"`）只注册 `browser_status` / `browser_connect` / `browser_navigate` /
`browser_screenshot` / `browser_ping` 五个。

典型流程：`browser_status` 看方案探测 → `browser_connect` 连接 → `browser_navigate` 打开页面 →
`browser_snapshot` 拿元素清单与 selector → `browser_click` / `browser_fill` 操作 →
`browser_screenshot` 或 `browser_evaluate` 验证结果 → `browser_disconnect`。

## 四种连接方案

| 方案 | id | 适用场景 | 是否保留登录态 | Chrome 版本 |
|---|---|---|---|---|
| **A. 启动全新浏览器** | `launch` | CI / 自动化 / 干净环境 | 否（全新临时 profile） | 任意 |
| **B. 复用当前浏览器**（autoConnect） | `auto-connect` | 日常调试：直接用你正在用的 Chrome，保留 Cookie、登录态与已打开的标签页 | 是 | 144+ |
| **C. 连接调试端口**（browser-url） | `browser-url` | 老版本 Chrome，或想精确控制调试端口 | 取决于 profile | 任意 |
| **D. WebSocket 直连**（ws-endpoint） | `ws-endpoint` | 已有 `webSocketDebuggerUrl`、需要直连（如远端/容器） | 取决于目标 | 任意 |

默认方案是 **B（auto-connect）**：只要 Chrome 144+ 且在 `chrome://inspect/#remote-debugging` 里允许过远程调试，
插件就能读到该 profile 下的 `DevToolsActivePort` 并直连——不用重启浏览器，也不用带任何调试参数。

### 方案 B：复用当前浏览器

1. Chrome 版本 ≥ 144（`chrome://settings/help` 查看）。
2. 打开 `chrome://inspect/#remote-debugging`，在页面里**允许远程调试**。
3. 设置页把方案切到「方案 B：复用当前浏览器（autoConnect）」，点「测试连接」。
4. 首次连接 Chrome 可能弹一次确认框，点允许。

插件读 `<userDataDir>/DevToolsActivePort`（两行：端口 + `/devtools/browser/<id>`），再用 Node 的全局
`WebSocket` 连 `ws://127.0.0.1:<port><path>`。这个端口的 HTTP JSON 路由（`/json/version`）在较新 Chrome 上
返回 404 是**正常现象**，不要用它判断可用性。

### 方案 C：手动开调试端口

Chrome 136+ 禁止对默认 profile 开远程调试，必须指定独立 profile：

```powershell
& "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  --remote-debugging-port=9222 `
  --user-data-dir="$env:TEMP\chrome-debug-profile"
```

`curl http://127.0.0.1:9222/json/version` 能看到 `webSocketDebuggerUrl` 就说明端点活着；设置页把方案切到
「方案 C」并填 `browserUrl`，或直接 `browser_connect`。

### 方案 D 的限制

Node 内置的全局 `WebSocket` 构造函数是 `new WebSocket(url, protocols)`：**既没有 headers 选项，也会静默
丢弃 URL 里内嵌的凭据**（`ws://user:pass@host/x` 发出的 upgrade 请求不带 `Authorization`，
`new WebSocket(url, {headers})` 不报错但忽略）。所以：

- `wsEndpoint` 指向**无需鉴权**的 CDP 端点时正常连接；
- `wsHeaders` 非空、或 `wsEndpoint` 里带凭据时，**明确报 `INVALID_ARGUMENT`** 而不是静默失败。

需要鉴权的场景请先在本地做端口转发（例如 `ssh -L 9222:127.0.0.1:9222 user@host`），再用方案 C 连
`http://127.0.0.1:9222`。

## 配置

设置页里每个字段都可改、保存即生效（`onDemand` 除外，改完要重载插件）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `scheme` | `auto-connect` | 当前连接方案 |
| `browserUrl` | `http://127.0.0.1:9222` | 方案 C 的调试端点 |
| `wsEndpoint` | 空 | 方案 D 的 WebSocket 地址 |
| `wsHeaders` | 空 | 方案 D 的自定义 HTTP 头（JSON）。**必须留空**，见「方案 D 的限制」 |
| `channel` | `stable` | Chrome 渠道：stable / beta / dev / canary |
| `executablePath` | 空 | 显式 Chrome 路径（空 = 自动探测） |
| `headless` | `false` | 方案 A 是否无头 |
| `isolated` | `true` | 方案 A 用临时 profile（退出即删） |
| `userDataDir` | 空 | 显式 profile 目录 |
| `viewport` | `1280x800` | 方案 A 窗口尺寸 |
| `toolset` | `full` | `full` / `slim`（切换后需重启应用） |
| `screenshotDir` | 空 | 截图目录（空 = `$DSH_HOME/chrome-devtools/screenshots`） |
| `connectTimeoutMs` | `15000` | 连接超时 |
| `actionTimeoutMs` | `10000` | 单个动作超时 |
| `onDemand` | `true` | 按需工具层：`true` = 加载 `browser-automation` skill 后工具才出现；`false` = 常驻（改完需重载插件） |

按 id 定向的 patch 会**整块替换** `config`、不做深合并，所以在 profile 层覆盖该行时要把全部字段重述一遍
（`cordis.patch.yml` 里已经写全）。

## 常见问题

**Q：`browser_status` 显示 `CONNECT_FAILED` / `NO_DEBUG_ENDPOINT`？**
方案 B 需要 Chrome 144+ 且已在 `chrome://inspect/#remote-debugging` 允许调试；否则改用方案 A（全新浏览器）
或方案 C。

**Q：调用 `browser_status` 报 `Error: unknown tool "browser_status"`？**
工具默认按需：先加载 `browser-automation` skill（模型调 `skill` 工具，或用户 `/browser-automation`），
工具从下一步出现。想让工具一直可见就把 `onDemand` 设为 `false` 并重载插件。

**Q：为什么截图不直接返回图片？**
截图落盘并返回路径，用 dsh 的 `read_image` 打开即可。这样不会把 base64 塞进上下文。

**Q：agent 怎么知道该点哪个元素？**
先 `browser_snapshot`，它输出可交互元素清单与稳定 CSS selector，然后用 `browser_click` / `browser_fill`。

**Q：会不会控制、关闭我自己正在用的浏览器？**
方案 B/C/D 只建立连接，**从不关闭**别人的浏览器；只有方案 A 启动的 Chrome 会由插件在断开/卸载时关闭。
`browser_disconnect` 的 `closeBrowser` 参数也只会影响插件自己启动的那个实例。

**Q：改了 `toolset` 为什么不生效？**
工具的注册发生在插件加载时，`toolset` 改动需要重启应用；其余字段（方案、地址、超时等）保存即生效。

## 已知限制

- 方案 B 依赖 `DevToolsActivePort` 与用户手动允许远程调试，非 Windows/受限环境不一定可用；不可用时用方案 A。
- 方案 D 无法携带鉴权头（Node 全局 `WebSocket` 的限制），只能连无需鉴权的端点。
- 工具只能驱动 Chrome / Chromium 系浏览器（CDP），不支持 Firefox / WebKit。
- 内置 `chat` 预设不提供本插件工具（根注册表只允许 `web_search` / `web_fetch`）；需要浏览器自动化时请使用标准等模式。

## 安全提示

方案 B 复用你的真实浏览器会话，agent 因此能读到当前页面内容、执行 JS、点击页面。请只在可信的开发环境使用；
不需要浏览器能力时，可在插件管理里禁用本插件，或先把方案切到 A。

## 图标

包根 `icon.svg`（36×36、透明底、官方 artwork 调色板）在插件页卡片、详情页头图与「包含的组件」行生效
（`package.json` 的 `"icon": "./icon.svg"`）。client 半还把同一份字节以 data URI 登记进
`globalThis.__DSH_PLUGIN_ITEM_ARTWORK__['chrome-devtools']`，供「设置 → 插件 → 内置插件配置」卡片插画使用；
若随附的插件管理页不查询该登记表，则回落官方默认插画。

改图标的顺序：改 `icon.svg` → `node <devkit>/scripts/embed-plugin-artwork.mjs .`（同步 `client.js` 的
`ITEM_ARTWORK_URI`）→ 跑本包测试。图标规范见 dsh-plugin-devkit 的 skill
`dsh-plugin-development/references/icon-design-language.md`。

## 开发与测试

```powershell
# 离线单测（CDP 协议层用自建 fake WebSocket 服务器，不依赖真实 Chrome）
node --test "test/**/*.test.mjs"

# 真机 E2E（方案 A：启动 headless Chrome 跑完整链路）
node test/e2e-cdp.mjs
```

契约（设置页 RPC、工具 schema、配置字段）见 `docs/CONTRACT.md`；工具 schema 另有两道独立审计
（`test/tool-schema.test.mjs` 与 `test/lead-schema-audit.mjs`），两套实现互相钉住。

兼容要求：DSH 0.3.0-rc.3；Node ≥ 22（用内置 `fetch` 与 `WebSocket`）；方案 B 需要 Chrome ≥ 144。

## 仓库

- 仓库：<https://github.com/lldwb/dsh-chrome-devtools>（**公开**，MIT 许可证）
- 问题反馈：<https://github.com/lldwb/dsh-chrome-devtools/issues>
- 变更历史见 [CHANGELOG.md](CHANGELOG.md)
