# 浏览器自动化（Chrome DevTools Protocol）

用 `browser_*` 工具操作**真实 Chrome**：导航、快照、点击、填表、按键、拖拽、截图、
读控制台与网络请求、在页面里执行 JS。工具直接用 CDP 说话，不经 playwright/puppeteer。

> **工具是按需的**：22 个 `browser_*` 工具平时**不在**工具表里（省掉每请求
> 约 1.5 万字符的 schema）。你加载了本技能之后，它们会从**下一个模型步**开始出现。所以：
> - 加载后如果这一轮还调不到 `browser_*`，不要当成"没有这个能力"，下一步再调；
> - resume / fork 后工具又不见了，重新加载一次本技能即可；
> - `minimal` 这类没有 `skill` 工具的模式在插件视图层不门控、工具可见；但内置 chat 预设的根注册表只允许 `web_search` / `web_fetch`，那里看不到也调不到 `browser_*`（调用返回 `UNKNOWN_TOOL`）——需要浏览器时切到标准等模式。

## 0. 先决定：这活儿该开浏览器吗

- 只是取一个 URL 的 HTML / 接口 JSON，页面不需要交互 → 用 `web_fetch`（更快、更省）。
- 需要登录态、需要点、需要看渲染、需要读 console/network → 才是本工具集的主场。
- 只是本地文件/命令 → 用文件与 shell 工具。
- 操作**非网页的本机 GUI 应用** → 用运行时 `cua_run_code`，并先按内置 `computer-use` 技能；`browser_*` 不是 cua 工具，不需要为它加载 `computer-use`。网页/前端调试留在本工具集：CDP 的 DOM 快照、console、network、页面上下文 JS、多标签、headless 与四种连接方案是桌面 GUI 自动化拿不到的。

## 1. 连上浏览器：四种方案怎么选

四种方案共用同一套工具，差异只在**连接怎么建立**；`browser_status` 会列出四个方案的
可用性与当前方案，`browser_connect({ scheme })` 可临时覆盖。

| 方案 id | 语义 | 什么时候用 | 登录态 |
|---|---|---|---|
| `launch` | 插件自己启动一个全新 Chrome（独立 profile） | CI、干净环境、不想碰用户浏览器 | 否（新 profile） |
| `auto-connect` | 复用**用户正在用的** Chrome（读它的 `DevToolsActivePort`） | 日常调试；需要用户的 Cookie/登录态 | 是 |
| `browser-url` | 连到已用 `--remote-debugging-port` 启动的 Chrome | 老版本 Chrome，或要精确指定调试端口 | 取决于那个 profile |
| `ws-endpoint` | 直连给定的 `webSocketDebuggerUrl` | 远端/容器、已有调试端点 | 取决于目标 |

- **默认 `auto-connect`**：需要 Chrome 144+ 且在 `chrome://inspect/#remote-debugging`
  里允许过远程调试；不可用时 `browser_status` 会说明，改用 `launch` 或 `browser-url`。
- **`isolated` 只影响 `launch`**：`true`（默认）用临时 profile，断开即删，**没有用户登录态**；
  `false` 复用 `userDataDir`，需要登录态的自动化才这样配。
- 方案 B/C/D **从不关闭**用户的浏览器；只有 `launch` 启动的实例会被 `browser_disconnect`
  （`closeBrowser: true`）或插件卸载时关掉。
- 方案 D 的 `wsHeaders` 必须留空：Node 内置 `WebSocket` 不支持自定义头，插件会明确报
  `INVALID_ARGUMENT` 而不是静默失败；需要鉴权就先做本地端口转发，再用 `browser-url`。

## 2. 主流程：snapshot → selector → 动作 → 确认

```
browser_status                # 连得上吗？当前是哪个方案？
browser_connect({ scheme })   # 需要时才显式连（多数操作会自动借当前连接）
browser_navigate({ url })     # 打开页面，返回 pageId/url/title
browser_snapshot              # 拿「可交互元素清单 + 稳定 CSS selector」
browser_click({ selector })   # 或 fill / type / press_key / hover / drag
browser_screenshot            # 看实际渲染结果（视觉确认）
browser_console / network     # 出问题再看这两样
```

要点：

- **不要凭猜写 selector**。先 `browser_snapshot`，它给出的 selector 才能稳定命中；
  `browser_evaluate` 只用来读状态/做别的手段做不到的事，不要拿它代替点击（合成事件
  与真实鼠标事件在受控组件上行为不同）。
- **多标签页**：`browser_list_pages` 拿所有 page id，`browser_select_page({ pageId })`
  切换；工具参数里的 `pageId` 省略 = 当前激活页。
- **导航**默认等 `load`；SPA 渲染慢时用 `waitUntil: 'networkidle0'`，或改用
  `browser_wait_for({ selector | text })` 等具体元素出现。
- 填表用 `browser_fill`（对 React/Vue 受控组件也生效，内部走原生 setter + 冒泡事件）；
  逐字符输入用 `browser_type`；按键用 `browser_press_key`（`Enter`/`Tab`/`Escape`/
  `Control+A` 这类组合都支持）。
- 页面弹出 `alert/confirm/prompt` 会**卡住后续操作**，用 `browser_handle_dialog({ accept })`
  处理；`browser_upload_file({ selector, files })` 是驱动文件选择框的唯一可靠方式
  （文件必须是运行 dsh 那台机器上的绝对路径）。
- 截图落盘并返回路径（不是 base64），用 `read_image` 打开看。

## 3. 截图与排障：console / network

- **`browser_screenshot`**：`fullPage: true` 截整页；`format: 'jpeg'` 更小。
  截图是布局/样式问题最直接的证据——"看起来对不对"不要靠读 DOM 猜。
- **`browser_console`**：读日志与**未捕获异常**，`types: ['error']` 只看错误，
  `limit` 控制条数。前端报错先看这里，拿到消息、URL、行号。
- **`browser_network`**：读请求的方法/状态码/类型/失败原因。接口 4xx/5xx、资源被挡、
  CORS 失败都在这里；配合 `browser_console` 能看到浏览器为什么拒绝。
- 复现前端 bug 的顺序：导航到页面 → 操作到出错点 → `browser_console({types:['error']})`
  + `browser_network()` → 需要时 `browser_screenshot`。
- **`browser_ping`**：最便宜的连通性自检。工具报错时先 ping：能通说明是 selector/参数问题，
  不通说明连接没了（浏览器关了 / 调试端口断了）。

## 4. 常见坑

- **`unknown tool "browser_..."`**：工具是按需的，加载本技能后从下一步出现——不是插件坏了。
- **`browser_status` 显示 `CONNECT_FAILED` / `NO_DEBUG_ENDPOINT`**：方案 B 需要 Chrome 144+
  且允许远程调试；否则换 `launch` 或 `browser-url`。
- **点到了但没效果**：先用 `browser_screenshot` 看是否真的点中；不要因为"没观察到变化"
  就重复点（某些操作重复执行有副作用）。
- **页面内容在 iframe 里**：本工具集操作主框架；iframe 内的元素需要先
  `browser_evaluate` 定位/操作，或确认目标页有没有独立顶层入口。
- **HTML5 原生拖放（dataTransfer）**可能不触发：`browser_drag` 发的是真实鼠标事件序列，
  对基于 `dragstart/drop` 的组件不一定生效，必要时用 `browser_evaluate` 派发事件。
- **`toolset: "slim"`** 只注册 5 个核心工具（status/connect/navigate/screenshot/ping），
  切换后需要重启应用。

## 5. 安全边界

- 方案 B/C/D 复用真实浏览器会话，agent 因此能读到当前页面内容、执行 JS —— 只在可信
  的开发环境使用；不需要时在插件管理里禁用本插件，或切到 `launch`。
- `browser_evaluate` 会在页面上下文执行任意 JS；不要用它读取与该任务无关的敏感数据。
- 内置 `computer-use` 技能只约束 `cua` 工具（本机桌面），不是 `browser_*` 的前置；两个技能按任务对象选择（网页/前端调试用本技能，非网页本机 GUI 用 cua）。
