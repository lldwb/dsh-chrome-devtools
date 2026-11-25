# dsh-chrome-devtools

让 DeepSeek Harness（dsh）的 agent 直接操作你的 Chrome：导航、截图、DOM 快照、点击、填表、执行 JS、读控制台与网络请求。

它的设计参考了 [Chrome DevTools MCP × Claude Code 完整配置指南](https://www.cnblogs.com/max/p/19749818) 里的四种连接方案，
但**不是**对 `chrome-devtools-mcp` 的 MCP 包装：插件用 dsh Host 插件原生重写，直接用 Node 内置的 `fetch` 与
`WebSocket` 说 CDP（Chrome DevTools Protocol），**不 npx、不需要 Node 之外的运行时依赖**。

四种连接方案可以在**设置页**里选，也可以在运行时用 `browser_connect` 工具随时切换：

| 方案 | id | 适用场景 | 是否保留登录态 | Chrome 版本 |
|---|---|---|---|---|
| **A. 启动全新浏览器** | `launch` | CI / 自动化 / 干净环境 | 否（全新临时 profile） | 任意 |
| **B. 复用当前浏览器**（autoConnect） | `auto-connect` | 日常调试：直接用你正在用的 Chrome，保留 Cookie、登录态与已打开的标签页 | 是 | 144+ |
| **C. 连接调试端口**（browser-url） | `browser-url` | 老版本 Chrome，或想精确控制调试端口 | 取决于 profile | 任意 |
| **D. WebSocket 直连**（ws-endpoint） | `ws-endpoint` | 已有 `webSocketDebuggerUrl`、需要直连（如远端/容器） | 取决于目标 | 任意 |

> 默认方案是 **B（auto-connect）**：本机实测只要 Chrome 144+ 且在 `chrome://inspect/#remote-debugging` 里允许过远程调试，
> 插件就能读到用户 profile 下的 `DevToolsActivePort` 并直连——不用重启浏览器，也不用带任何调试参数。

## 加载方式

加载方式：按需（skill: `browser-automation`；入口：`skill` 工具 / `/browser-automation`；关闭：该行 config 设 `onDemand: false`）

> 加载方式是 DSH 插件开发的**必答项**（工作区约定 §10.0）：按需的必须有 skill 入口与
> `onDemand: false` 退路，常驻的必须写理由。这条标记行供人工审阅与将来做门禁。

## 安装

插件是标准的 dsh bundle（`dsh.bundle.patch`），Host 半注册工具，Client 半画设置页。

```powershell
# 1) 装进当前 profile（本地路径即可）
dsh plugin --profile desktop add <本插件目录>

# 2) 插件包自带依赖（@deepseek-ai/schemastery），装好后在插件目录跑一次
cd <本插件目录>
npm install

# 3) 重启 DeepSeek Harness（Loader 按 URL 缓存模块，改代码/新装插件都要重启）
```

装好后，「设置 → 插件 → Chrome 浏览器」里出现配置页，并且任意模式的 agent 都能用一组
`browser_*` 工具。**0.2.0 起这些工具默认是按需的**：模型先加载 `browser-automation`
skill，工具从下一步出现（见下方「工具改为按需加载」）。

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
`browser_screenshot` / `browser_ping` 五个，对应 `chrome-devtools-mcp --slim`。

## 0.2.0：工具改为「按需加载」（skill 门控）

**默认行为变了**：22 个 `browser_*` 工具**平时不在模型工具表里**，模型加载本插件自带的
`browser-automation` skill 后，工具从**下一个模型步**才出现。

- 为什么：这 22 个工具的 `name + description + parameters` 合计约 **1.55 万字符**
  （参数 schema 约 7 千、描述约 8 千），每请求都带；而浏览器自动化是"任务需要才用"的
  情境型能力。DSH 没有插件级"常驻/按需"开关，官方支持的做法就是工具级 skill 门控
  （`tools.register(def, { when })`，官方 `dsh-tool-office` 同款）。

**怎么触发**（三个来源任一即可，之后的会话内一直有效）：

1. 模型自己判断需要浏览器能力时调 `skill({ name: "browser-automation" })`；
2. 用户在输入框里 `/browser-automation` 斜杠调用；
3. resume / fork 之后：请求头里已经声明过本插件工具就会自动放行（内存标记会丢，靠这个兜底）；
   若工具仍不见，再加载一次 skill 即可。

**怎么关（恢复常驻）**：把该行 config 的 `onDemand` 设为 `false`（`cordis.patch.yml` 里改，
或在 profile 层覆盖该行配置），然后**重载插件（重启 dsh）**——工具的 `when` 判定在注册时确定，
这个开关不像其它配置那样保存即生效。

**边界 / fail-open**：`minimal` 这类**没有 `skill` 工具**的模式不门控，工具照旧常驻
（判据是 `ctx.tools.get('skill', agent)`：该 agent 自己 scope 的可见集）。否则门控等于把
工具永久藏起来。另外 `slim` 工具集同样受门控。

> 写脚本/调试时注意：加载 skill 之前调 `browser_*` 会得到 `Error: unknown tool "browser_status"`，
> 这不是插件坏了，是工具还没出现。

## 配置

设置页里每个字段都可改、保存即生效（`onDemand` 除外，见上一节）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `scheme` | `auto-connect` | 当前连接方案 |
| `browserUrl` | `http://127.0.0.1:9222` | 方案 C 的调试端点 |
| `wsEndpoint` | 空 | 方案 D 的 WebSocket 地址 |
| `wsHeaders` | 空 | 方案 D 的自定义 HTTP 头（JSON）。**必须留空**，见下方「方案 D 的限制」 |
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
| `onDemand` | `true` | 按需门控：`true` = 加载 `browser-automation` skill 后工具才出现；`false` = 常驻（改完需重载插件） |

## 复用当前浏览器（方案 B）怎么开

1. Chrome 版本 ≥ 144（`chrome://settings/help` 查看）；本机实测 155 可用。
2. 打开 `chrome://inspect/#remote-debugging`，在页面里**允许远程调试**。
3. 设置页把方案切到「方案 B：复用当前浏览器（autoConnect）」，点「测试连接」。
4. 首次连接 Chrome 可能弹一次确认框，点允许。

插件的工作方式是读 `<userDataDir>/DevToolsActivePort`（两行：端口 + `/devtools/browser/<id>`），
再用 Node 的全局 `WebSocket` 连 `ws://127.0.0.1:<port><path>`。
这个端口的 HTTP JSON 路由（`/json/version`）在当前 Chrome 上返回 404 是**正常现象**，不要用它判断可用性。

## 手动开调试端口（方案 C）

Chrome 136+ 禁止对默认 profile 开远程调试，必须指定独立 profile：

```powershell
& "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  --remote-debugging-port=9222 `
  --user-data-dir="$env:TEMP\chrome-debug-profile"
```

然后 `curl http://127.0.0.1:9222/json/version` 能看到 `webSocketDebuggerUrl` 就说明端点活着；
设置页把方案切到「方案 C」并填 `browserUrl`，或直接 `browser_connect`。

## 方案 D 的限制（重要）

Node 22/24 内置的全局 `WebSocket` 构造函数是 `new WebSocket(url, protocols)`：**既没有 headers 选项，
也会静默丢弃 URL 里内嵌的凭据**（实测：`ws://user:pass@host/x` 发出的 upgrade 请求不带 `Authorization`，
`new WebSocket(url, {headers})` 不报错但忽略）。所以本插件对方案 D 的处理是：

- `wsEndpoint` 指向**无需鉴权**的 CDP 端点时正常连接；
- `wsHeaders` 非空、或 `wsEndpoint` 里带凭据时，**明确报 `INVALID_ARGUMENT`** 而不是静默失败。

需要鉴权的场景请先在本地做端口转发（例如 `ssh -L 9222:127.0.0.1:9222 user@host`），再用方案 C
连 `http://127.0.0.1:9222`。

## 常见问题

**Q：`browser_status` 显示 `CONNECT_FAILED` / `NO_DEBUG_ENDPOINT`？**
方案 B 需要 Chrome 144+ 且已在 `chrome://inspect/#remote-debugging` 允许调试；否则改用方案 A（全新浏览器）或方案 C。

**Q：为什么调用 `browser_status` 报 `Error: unknown tool "browser_status"`？**
0.2.0 起工具默认按需：先加载 `browser-automation` skill（模型调 `skill` 工具，或用户
`/browser-automation`），工具从下一步出现。想让工具一直可见就把 `onDemand` 设为 `false`
并重载插件。详见上方「工具改为按需加载」。

**Q：为什么截图不直接返回图片？**
截图落盘并返回路径，用 dsh 的 `read_image` 打开即可。这样不会把 base64 塞进上下文。

**Q：agent 怎么知道该点哪个元素？**
先 `browser_snapshot`，它输出可交互元素清单与稳定 CSS selector，然后用 `browser_click` / `browser_fill`。

**Q：会不会控制、关闭我自己正在用的浏览器？**
方案 B/C/D 只建立连接，**从不关闭**别人的浏览器；只有方案 A 启动的 Chrome 会由插件在断开/卸载时关闭。
`browser_disconnect` 的 `closeBrowser` 参数也只会影响插件自己启动的那个实例。

**Q：改了 `toolset` 为什么不生效？**
工具的注册发生在插件加载时，`toolset` 改动需要重启应用；其余字段（方案、地址、超时等）保存即生效。

## 安全提示

方案 B 复用你的真实浏览器会话，agent 因此能读到当前页面内容、执行 JS。请只在可信的开发环境使用；
不需要浏览器能力时，可在插件管理里禁用本插件，或先把方案切到 A。

## 仓库

- 源代码与问题反馈：<https://github.com/lldwb/dsh-chrome-devtools>
- 许可证：MIT

## 验证记录

真机验证环境：Windows 11 + Chrome 155.0.8059.82 + dsh 自带 Node 24.21.0。

- **离线单测**：`node --test "test/**/*.test.mjs"` → **295 / 295 通过**。CDP 协议层用自建的 fake WebSocket 服务器测
  （不使用真实 Chrome 当单测依赖）；工具层镜像 dsh 的两道校验（schema 子集 + 返回值匹配 `output.schema`），并对 22 个工具逐个执行。
  另有两道独立审计：`test/tool-schema.test.mjs`（工具层自带）与 `test/lead-schema-audit.mjs`（独立实现，两套实现互相钉住）。
- **真机 E2E（方案 A）**：`node test/e2e-cdp.mjs` → 14 PASS / 0 FAIL。headless Chrome 自选端口启动 → 读 `DevToolsActivePort`
  → `Browser.getVersion` → `Target.getTargets` → 建 target → `Runtime.evaluate` → 截图（PNG 魔数校验）→ 清理进程与临时 profile。
- **真机 E2E（方案 B）**：读用户 profile 的 `DevToolsActivePort` → WebSocket 101 → 以**裸 `CdpConnection`**（不调
  `Target.setAutoAttach`）只读取 `Browser.getVersion` + `Target.getTargets` 后断开，未对用户浏览器做任何操作。
- **devkit 沙箱回归（真实 Loader，不是 mock）**：
  - 插件装进 headless 沙箱 → 合成树出现 `- id: chrome-devtools` → 22 个工具真实注册；
  - 方案 A 全链路真机：`browser_connect(launch)` → `browser_navigate(about:blank)` → `browser_evaluate` 注入表单
    → `browser_snapshot`（返回 `- input => #q`、`- button "Go" => #b`）→ `browser_fill('#q','hello')`
    → `browser_click('#b')` → `browser_evaluate` 读出 `clicked hello`（证明填值与点击真的生效）→ `browser_wait_for`
    → `browser_screenshot`（PNG 落盘）→ `browser_disconnect(closeBrowser:true)`；
  - 方案 B 真机：`browser_status` 显示 auto-connect 可用 → `browser_list_pages` 列出用户当前真实标签页
    → `browser_disconnect(closeBrowser:false)` 后用户浏览器保持运行。
- **设置页 UI 回归**：web 沙箱 + headless Chrome 打开「设置 → 插件 → Chrome 浏览器」，切换方案、点「测试连接」验证
  RPC 通道（非 405）与状态/探测区渲染。

### 0.2.0 按需门控回归（2026-11-24）

- **离线单测**：`node --test "test/**/*.test.mjs"` → **325 pass / 0 fail**（原 313 + 新增 12，
  见 `test/on-demand.test.mjs`）。
- **devkit headless 沙箱真实 Loader 三步回归**（`ondemand-chrome-devtools`：`create`/`install`
  exit 0 → `compose` 合成树出现 `- id: chrome-devtools` / `name: dsh-chrome-devtools` /
  `onDemand: true` → `run`）：
  - ① 加载技能前直接调用 `browser_status` → `Error: unknown tool "browser_status"`；
  - ② `skill({ name: "browser-automation" })` → 返回 `<skill_content name="browser-automation">`；
  - ③ 下一步再调 `browser_status` → **真实执行成功**，返回 `⚪ 未连接` + 四方案探测结果
    （launch ✅ / auto-connect ✅ 当前 / browser-url ❌ / ws-endpoint ❌）。
- **交付前自检**：`node test/lead-release-check.mjs` 全绿（工具数 22、版本与 CHANGELOG 一致）。

### DSH 0.2.2-rc.1 回归（2026-11-06）

适配目标：已安装的 **DSH 0.2.2-rc.1**。本插件在 0.2.2 下**无需改代码**——用到的 `ctx.tools` / `ctx.effect` /
`ctx.connection.rpc.handle` / `ctx.webServer` 契约与 `@deepseek-ai/dsh-client-ui-primitives` 的导出
（`SettingsForm` / `SettingsFormModel` / `SettingsValueField` / `Button` / `Modal` / `Toast`）在 0.2.2 均未破坏。
本次只补回归证据与版本记录。

- **Host 行**：真实桌面版（profile `desktop`，行 `chrome-devtools`）`fiberPhase=active`；
  `browser_status` 返回方案探测：`launch` 可用 / `auto-connect` 可用（当前，复用用户 Chrome）/ `browser-url` 不可用 /
  `ws-endpoint` 未配置 —— 与机器实际状态一致。
- **devkit web 沙箱**（`ui-chromedev`）：`dsh-chrome-devtools@0.1.3 is loaded: its client half is in the page's manifest`
  （引号内是沙箱当时的实际输出，当时 link 的版本是 0.1.3；本次只升版本号 + 写文档，未改代码）；
  真实点击流程（关「开始使用」→ 插件 → 查看 Chrome 浏览器）打开设置页：4 个方案下拉、渠道、Profile 目录、
  工具集、截图目录、连接超时 15000 / 动作超时 10000 全部渲染；点「重新探测」走 RPC 拿回四方案探测结果；
  全程**控制台 0 错误**。
- **离线单测**：`node --test "test/**/*.test.mjs"` → **295 / 295 通过**。

### DSH 0.2.2-rc.2 回归（2026-11-12）

适配目标：已安装的 **DSH 0.2.2-rc.2**。本插件在 rc.2 下**无需改代码**——用到的 `ctx.tools` /
`ctx.effect` / `ctx.connection.rpc.handle` / `ctx.webServer` 契约与
`@deepseek-ai/dsh-client-ui-primitives` 的导出在 rc.2 均未破坏；rc.2 破坏面
（`Session.append` 重载、runtime-context `<system-reminder>` 包装、`AttachmentError` 错误码、
CUA / window-drag（macOS）、web-search 计费、`BundleInfo.updatable`）本插件均未涉及（grep 确认）。

- **devkit headless 沙箱**（`a-chrome-devtools-regress`，真实 Loader）：`create`/`install` exit 0 →
  `compose` 合成树出现 `# == dsh-chrome-devtools` / `- id: chrome-devtools` /
  `name: dsh-chrome-devtools` → `devkit_sandbox_run`（「调用 browser_status（无参数），把原始输出
  逐字贴出来」）**exit 0**：工具真的被调用、返回值过运行时校验（`browser_status` 的 output 是文本
  而非 JSON，模型如实贴出：未连接；四方案探测 launch ✅ / auto-connect ✅（当前，复用用户 Chrome，
  调试端口 58295）/ browser-url ❌ / ws-endpoint ❌；`scheme=auto-connect · toolset=full ·
  channel=stable`）；**无 `did not activate`、无 `tool returned invalid output`**。
- **离线单测**：`node --test "test/**/*.test.mjs"` → **313 / 313 通过**。

## 图标

包根 `icon.svg` 按 dsh 官方插件的矢量语言手绘：36×36 透明底、官方 artwork 调色板、一个意象。

同一份图标在**三处界面**生效：

| 位置 | 来源 |
|---|---|
| 插件页卡片 / 详情页头图 / 「包含的组件」行 | `package.json` 的 `"icon": "./icon.svg"`（Host 读包清单，声明即可） |
| 「设置 → 插件 → 内置插件配置」卡片插画 | client 半把同一份字节以 data URI 登记进 `globalThis.__DSH_PLUGIN_ITEM_ARTWORK__['chrome-devtools']`；**需要** dsh-plugin-devkit 的 `scripts/patch-plugin-item-artwork.mjs --apply` 给随附的插件管理页补一次查询逻辑，否则回落官方默认插画 |

改图标的正确顺序：改 `icon.svg` → `node <devkit>/scripts/embed-plugin-artwork.mjs .`（同步 `client.js` 里的
`ITEM_ARTWORK_URI`）→ 跑本包测试。图标规范全文见 dsh-plugin-devkit 的 skill
`dsh-plugin-development/references/icon-design-language.md`。