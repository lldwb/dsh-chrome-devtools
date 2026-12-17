# 更新日志

本文件记录 `dsh-chrome-devtools` 的所有重要变更。

## 0.1.5 — 2026-12-17

### 适配 DSH 0.3.0-rc.3：chat 白名单、cua/computer-use 分工与兼容声明更新

- **chat 预设工具边界**：DSH 0.3.0-rc.3 的 chat 预设用根注册表 `tool-registry-native.allow: [web_search, web_fetch]` 限制工具，`browser_*` 在 chat 中不可见、调用返回 `UNKNOWN_TOOL`。更新 `README.md`、`index.js`、`cordis.patch.yml`、`lib/on-demand.mjs`、`lib/skill-content.md`：区分插件视图层 fail-open（minimal 等）与 chat 的根注册表过滤，补 chat 需切标准等模式的说明。
- **与运行时 cua / 内置 `computer-use` 技能分工**：rc.3 起 `ui-cua` 默认开启并由原生提供方默认提供 `computer-use` 技能（只约束 cua 工具、操作运行 DSH 的本机）。更新 `README.md`、`lib/skill.mjs` 的 whenToUse、`lib/skill-content.md`：网页/前端调试用 `browser_*`（CDP DOM/console/network/evaluate/多标签/headless/四连接方案）；非网页本机 GUI 用 `cua_run_code` 并先按 `computer-use`；`browser_*` 不是 cua 工具、不需要加载 `computer-use`。同时去掉技能正文中的旧版本号标注，并补测试断言。
- **过期兼容声明**：README 的“兼容要求：DSH 0.2.2 系列”更新为当前 DSH 0.3.0-rc.3（保留 Node/Chrome 约束），不写历史叙述。
- **验证**：`node --test` 326 pass；技能正文长度 4442 字符（< 8192）；`devkit_lint`、`check-plugin-locale`、`check-tool-names`、`check-plugin-release` 见提交与发版记录；本轮未安装/未重启宿主（已装仍为 rc.2）。

### 经验教训

- **现象**：插件在 minimal 等无 `skill` 工具的模式下 fail-open，README/注释因此写成“任何模式都能用”；rc.3 chat 同样没有 skill 工具，却被 chat 自己的根注册表 allow 过滤，模型工具表里没有 `browser_*`。**根因**：把插件 `include` 视图层的可见性当成最终模型工具表。**正确做法**：文档用“视图层 fail-open”与“根注册表 allow 过滤”两层表述，并在真实 Loader 分别验证 minimal 与 chat。**反例**：只测插件视图 `view.getAll()` 就断言浏览器工具在所有模式可用。
- **现象**：`computer-use` 技能默认进入技能目录后，其“任何 cua 工具前先读”与“不要用脚本/Shell 操作界面”容易被误认为 `browser_*` 的前置或远程桌面规则。**根因**：技能文案原先只写“桌面操作类工具”，没有点名 `cua_run_code` 与 `computer-use`，也没有说明 browser_* 不在 cua 工具的约束范围内。**正确做法**：在技能目录 whenToUse 与正文同时写清任务对象分流（网页 CDP vs 非网页本机 GUI）和“不是 cua 工具”。**反例**：为了迎合默认开启的 computer-use 而删除或弱化 browser_* 的独立 CDP 能力说明。

## 0.1.4 — 2026-12-13

### 修复：设置页 RPC 通道 HTTP 500 `admission failed`（0.3.0-rc.1 路由鉴权迁移漏改）

同 `dsh-ssh` 0.9.1 的同一处缺陷：0.3.0-rc.1 把鉴权前移到 `WebRoute.auth`（缺省 `required`），
由 webServer 在**调用 handler 之前**执行，准入的 `Peer` 作为第三个参数传入；而 handler 里那句
`connection.admit(req)` 会去读**调用方上下文**的 `connection.authentication`，本插件没 inject 它，
Cordis 抛 `cannot get property "connection.authentication" without inject`，旧代码把它写成
HTTP 500 `admission failed: ...`——设置页的浏览器半因此拿不到任何 RPC 结果。

- `lib/settings.mjs`：删除 handler 内的 `connection.admit(req)` 与 401/403 分支（准入已由 webServer
  前置完成）；路由**显式**声明 `auth: 'required'`；handler 改为 `(req, res, peer)`，非 owner Peer
  一律 403（这条通道能改浏览器状态，属于管理操作；依据升级指南
  `v0.2.2-rc.2/connection-page-peer`）；传给业务 handler 的 Peer 改用第三个参数。
- `test/settings.test.mjs`：mock 的 `connection.admit` 改成一调就抛真实运行时那句话，成功路径断言
  `admitCalls === 0`；路由断言由「不带 auth」改为 `auth === 'required'`；「未认证 401」用例改为
  「缺 Peer / 非 owner → 403」两条。326 pass。
- README 未提及该认证细节，无需改动。

**用户动作**：升级后重启 DSH（Host 半改动）。

## 0.1.3 — 2026-12-13

### 适配 DSH 0.3.0-rc.1：按需门控改用 AgentToolRegistry 语义

- DSH 0.3.0 的 `tool-registry-roots` 升级移除了 `ctx.tools.register(def, { when })`
  （以及 `resolve()` / `executable()` / `definitions()` / `schemas()`）：
  - 新增 `lib/on-demand.mjs`：鸭子类型实现 `get()` / `getAll(scope)` 的「按 Agent 可见」层
    （`ctx.tools.include(view)` 挂一层），在 `agent/created`、`tools/result`（skill 加载）、
    `session/event`（斜杠调用 / 切换 preset）上重算并写回该 Agent 的可见集；
    不 import `@deepseek-ai/*`（第三方插件解析不到）。
  - 判定只在**事件回调**里求值：运行时 `ToolsService.callRoot()` 禁止根注册表（及其 include 的
    注册表）在读期间回调 `ctx.tools`，所以 fail-open 判据必须提前算好缓存。
  - 语义与旧 `when` 一致：skill 加载 / 斜杠调用 / resume 请求头兜底 → 放行；
    看不到 `skill` 工具的模式 fail-open 常驻；`onDemand: false` 逐个常驻注册；`slim` 同样受控。
- 测试同步改写（旧 `when` 断言改为视图可见性断言，不删用例）：326 pass。
- README 与 `lib/config.mjs` 注释改为新机制，不留旧 API 描述。
- 真实 Loader 验证（0.3.0-rc.1 headless 沙箱，读会话日志的 `request/header.data.header.tools`）：
  加载 skill 前那一步的工具表 24 个、`browser_*` 0 个；加载 `browser-automation` 后那一步 46 个、
  `browser_*` 22 个，且 `browser_status` 真实执行返回四方案可用性与当前 scheme。

## 0.1.2 — 2026-11-26

### 文档：README 整理为只描述当前版本

纯文档改动，无行为变化：README 去掉「验证记录」与按版本分节的历史叙述，改为陈述当前版本的能力、
安装、四种连接方案、配置、已知限制与安全边界；补清单仓库字段（`repository` / `homepage` / `bugs`，
本包此前已具备，本次复核）与发版 tag。变更历史见本文件。

## 0.1.1 — 2026-11-25

### 文档：README 补「加载方式」标记（devkit 约定 §10.0）

纯文档改动，无行为变化：README 顶部新增「加载方式」一节，写明 按需（skill 门控）；
并补上 skill 入口与 `onDemand: false` 退路（或常驻理由）。标记行原文：

```text
加载方式：按需（skill: `browser-automation`；入口：`skill` 工具 / `/browser-automation`；关闭：该行 config 设 `onDemand: false`）
```


## 0.1.0 — 2026-11-24

### 工具改为「按需加载」（skill 门控）

22 个 `browser_*` 工具**平时不进模型工具表**，模型加载本插件自带的 `browser-automation`
skill 后，从**下一个模型步**出现。动机：22 个工具的 `name + description + parameters`
合计约 **1.55 万字符**（参数 schema 约 7 千，描述约 8 千），每请求都带；浏览器自动化是
"任务需要才用"的情境型能力。DSH 没有插件级常驻/按需开关，官方支持的做法是工具级 skill
门控（`ctx.tools.register(def, { when })`，随附 `dsh-tool-office` 同款）。

- **新增 skill**：`lib/skill.mjs`（`ctx.skills.register` 注册 `browser-automation`）+
  `lib/skill-content.md`（正文：四种连接方案的取舍、`snapshot → selector → 动作 → 截图`
  主流程、`isolated`/登录态边界、console/network 排障、常见坑、安全边界）。正文 4 千余字符，
  低于 8192 的修剪阈值。
- **激活判据三条**：模型用 `skill` 工具加载本技能 / 用户 `/browser-automation` 斜杠调用 /
  resume·fork 后请求头里已声明过本插件工具（内存标记丢失时的兜底）。
- **fail-open**：该 agent 看不到 `skill` 工具时（如 `minimal` 模式）不门控，工具照旧常驻。
  判据用 `ctx.tools.get('skill', agent)`（agent 自己 scope 的可见集）；
  **不能**用 `ctx.get('skills')`——skill 服务在 web 组合里是 preset scope，宿主平面看不到。
- **新增配置 `onDemand`**（默认 `true`）：设 `false` 恢复常驻（老行为）。这个字段只在
  **插件加载时**读一次（工具 `when` 判定在注册时确定），所以改完需要重载插件（重启 dsh）。
  `cordis.patch.yml` 的 config 已写全并加注释。
- **`toolset: "slim"` 同样受门控**：slim 下只注册 5 个核心工具，加载 skill 后出现。
- **`package.json` 的 `files` 补 `lib/*.md`**——skill 正文是 `lib/skill-content.md`，
  原 files 只收录 `lib/*.mjs`，发布形态下会漏掉正文。
- 设置页（`client.js`）与 RPC 通道**未改动**：门控只在 Host 侧的工具注册上。

### 不兼容点

- 默认行为变化：以前任何会话一开就能看到 `browser_*` 工具；现在需要先加载
  `browser-automation` skill（或把 `onDemand` 设为 `false`）。

### 验证

- 单测：`node --test "test/**/*.test.mjs"` → **325 pass / 0 fail**（原 313 + 新增 12）。
  新增 `test/on-demand.test.mjs` 覆盖：默认门控 / 加载后放行 / 别的 skill 不放行 /
  失败的 skill 调用不放行 / 斜杠调用 / resume 兜底（含 requestHeader 抛错）/
  fail-open / `onDemand:false` / slim / Config 默认值。
- devkit headless 沙箱真实 Loader 三步回归（`ondemand-chrome-devtools`）：
  ① 加载技能前直接调 `browser_status` → `Error: unknown tool "browser_status"`；
  ② `skill({name:"browser-automation"})` → 返回 `<skill_content name="browser-automation">`；
  ③ 下一步再调 `browser_status` → **真实执行成功**，返回未连接 + 四方案探测结果。
- `node test/lead-release-check.mjs`：交付前自检全绿（工具数 22、版本与 CHANGELOG 一致）。

## 0.0.11 — 2026-11-19

适配 DSH `0.1.2-rc.5`：删除设置页 RPC 路由上 master-only 的 `auth: 'required'` 死配置。

- **变更**：`lib/settings.mjs` 的 `/dsh-chrome-devtools` prefix 路由不再写路由级 `auth`。
  rc.5 的 `WebRoute`（`packages/host/webserver/src/index.ts`）没有 `auth` 字段，
  `register()` 会对未知键静默忽略——写了就是死配置；「rc.3 起默认 required」的说法
  只对 master 基线成立，已一并修正注释。
- **认证语义不变**：handler 内继续 `connection.admit(req)`，它是 rc.5 上唯一的准入判断
  （`PeerAdmission` = `{peer}` | `{rejection: 401|403}`，保留 401/403 处理）。
- **验证**：`test/settings.test.mjs` 断言改为锁住「路由上不携带 auth 键」；
  单测 `node --test "test/**/*.test.mjs"` → **313/313 通过**（桌面 Node v24.21.0）。

## 0.0.10 — 2026-11-14

适配 DSH `0.1.2-rc.3`：设置页 RPC 路由显式声明 `auth: 'required'`（向后兼容 rc.2）。

- **变更**：`lib/settings.mjs` 的 `/dsh-chrome-devtools` prefix 路由在 `webServer.register()`
  里显式声明 `auth: 'required'`。目标版本 WebServer 新增
  `auth: 'anonymous' | 'required' | 'deny'`（`packages/host/webserver/src/index.ts` 的
  `authPolicy()` 默认 `required`），官方 `client-connection` 的 `/api` 路由也显式写 `'required'`。
  这条通道只给已登录的设置页用，显式写出来让「必须认证」进入注册契约，不再依赖默认值。
- **认证语义不变**：handler 内继续 `connection.admit(req)`。rc.2 的 WebServer 完全不做路由
  准入（`handle()` 直接 `responder.handler(req, res)`），`admit()` 是 rc.2 上唯一的认证；
  目标版本 `admit()` 仍在且 `PeerAdmission` 形状不变（`{peer}` | `{rejection:401|403|503}`），
  保留为双保险。
- **向后兼容 rc.2**：rc.2 的 `register()` 只做 `(kind, path)` 去重后 `table.set()`，多出的
  `auth` 键被静默忽略（已从本机 `app.asar` 的 rc.2 `dsh-host-webserver/lib/index.js` 核实）。
- **MCP 相关 API 核对**：本插件**不使用** `ctx.mcp` 或任何 MCP 客户端 API——它是用 Node 内置
  `fetch` + 全局 `WebSocket` 自建 CDP 客户端（`lib/cdp.mjs` / `lib/connection.mjs`），
  因此目标版本的 MCP 变更与它无关（全仓 grep `mcp` 只命中文档/描述文字）。
- **核对无其它破坏点**：`ctx.tools.register()`、`ctx.effect`、`settings.configure({auto:false}, fiber)`、
  `configForms.get/whileServed`、`plugins.item` 槽位、`ctx.connection.rpc.call`、
  `window.__ModuleLoader__.load({id, factory})` 均未变；未使用 `ctx.root`、`Service.config`、
  `rankByName`、已删除包子路径等破坏点。
- **验证**：`test/settings.test.mjs` 新增断言 `registered.auth === 'required'`（锁住这条安全
  声明）；单测 `node --test "test/**/*.test.mjs"` → **313 pass / 0 fail**（断言数增加，用例数不变）。

## 0.0.9 — 2026-11-12

适配 DSH `0.1.2-rc.2`：沙箱真实 Loader 回归通过，**无代码改动**。

- 破坏面核查：`Session.append` 单事件/数组重载、runtime-context `<system-reminder>` 提醒包装、
  `AttachmentError` 错误码、CUA / window-drag（macOS 专属）、web-search 计费、`BundleInfo.updatable`
  均未涉及（全仓 grep 确认）；用到的 `ctx.tools` / `ctx.effect` / `ctx.connection.rpc.handle` /
  `ctx.webServer` 契约与 `@deepseek-ai/dsh-client-ui-primitives` 导出在 rc.2 未变。
- 真实 Loader 沙箱回归（devkit headless `a-chrome-devtools-regress`）：`create`/`install` exit 0 →
  `compose` 合成树出现 `- id: chrome-devtools` / `name: dsh-chrome-devtools` → `devkit_sandbox_run`
  （「调用 browser_status（无参数）并逐字贴出原始输出」）**exit 0**，工具真实调用、返回值过运行时
  校验，无 `tool returned invalid output`。
- 单测：`node --test "test/**/*.test.mjs"` → **313 pass / 0 fail**。

## 0.0.8 — 2026-11-12

修复「设置页选方案 A、点『应用并连接』却提示『复用已有浏览器』」的误导
（用户报告：明明选的是方案 A，看起来却像用了方案 B）。

- **根因**：`lib/connection.mjs` 的 `connect()` 在「已有连接且方案相同」时提前返回
  `reused: true` —— 它只表示「本次没有新建 CDP 连接」，与方案无关（方案 A 先点
  「测试连接」再点「应用并连接」必然走到这里）。`client.js` 的 `connectSummary()`
  把这个 `reused` 直接渲染成「复用已有浏览器」（方案 B 的措辞），而 RPC 已经返回的
  `schemeLabel` 完全没用上。于是方案 A 复用已建立的连接被显示成方案 B，用户自然
  以为插件偷偷换了方案（状态区的「当前方案」其实一直是对的）。
- **修复**：把两个语义拆开 —— `connectionReused`（复用已建立的连接，与方案无关）与
  `browserReused`（浏览器不是本插件启动的，即方案 B/C/D）。连接摘要固定显示**实际方案
  标签**，并按 `connectionReused → browserReused → launchedPid>0` 选择措辞：「复用已建立
  的连接（PID N）」/「复用你正在用的浏览器」（仅方案 B）/「已连接到外部 Chrome」（方案 C/D）/
  「启动新浏览器（PID N）」。
  「测试连接 / 应用并连接」现在把表单里选中的 `scheme` 显式放进 RPC payload，「应用」
  等于「所见即所连」，不再依赖保存与读取配置之间的时序。
  `browser_connect` 工具的 `note` 同步改为「复用已建立的连接（<方案标签>）」/
  「新建连接（已启动 Chrome，pid N）」/「新建连接（已连接到外部 Chrome）」。
- **兼容性**：`reused` 字段保留（= `connectionReused`），旧调用方不受影响；新增
  `connectionReused` / `browserReused` / `note`。
- **验证**：`npm test`（= `node --test "test/**/*.test.mjs"`）→ 312/312 通过；devkit web UI 沙箱真实界面回归：修复前逐字复现
  「已应用并连接：Chrome 版本 …, 复用已有浏览器」，修复后同一操作显示
  「已应用并连接：方案 A：启动全新浏览器，Chrome 版本 …, 复用已建立的连接（PID …）」，
  状态区「当前方案」始终是方案 A。

## 0.0.7 — 2026-11-11

图标重绘与卡片插画同步。

- 重绘 `icon.svg`：蓝渐变浏览器窗口 + **深色标题栏**（三个白点收进标题栏）+ 白色指针，
  标题栏与内容区分明，缩到 16×16 仍能读出「浏览器自动化」；36×36、透明底、无容器、
  官方色板与构图语言不变（规范见 devkit skill
  `dsh-plugin-development/references/icon-design-language.md`）。
- `client.js` 的 `ITEM_ARTWORK_URI` 用 `embed-plugin-artwork.mjs` 重新生成，与 `icon.svg`
  逐字节一致（`embed-plugin-artwork.mjs . --check` → 状态: 一致）。
- `node --test` → 301/301 通过。

## 0.0.6 — 2026-11-10

图标与「内置插件配置」卡片插画。

- 重绘 `icon.svg`：36×36 蓝渐变浏览器窗口 + 三个白点 + 白色指针，一眼读出「浏览器自动化」；
  与官方 artwork 同一套色板与构图语言（规范见 devkit skill
  `dsh-plugin-development/references/icon-design-language.md`）。
- client 半新增插画注册：`ITEM_ARTWORK_ID` / `ITEM_ARTWORK_URI` / `registerItemArtwork()`，
  在 `apply()` 里把 `icon.svg` 的 data URI 登记进
  `globalThis.__DSH_PLUGIN_ITEM_ARTWORK__['chrome-devtools']`。
- 新增 `test/client-artwork.test.mjs`（6 用例，含逐字节一致与注册/注销语义）；`node --test` → 301/301 通过。

## 0.0.5 — 2026-11-06

适配 **DSH 0.1.2-rc.1**。**无代码改动**——用到的 Host / Client 契约在 0.1.2 未发生破坏性变化，
本次只补回归证据与版本记录（`node --test` 295/295 通过）。

- 真实桌面版（0.1.2-rc.1，profile `desktop`）：`chrome-devtools` 行 `fiberPhase=active`；`browser_status` 正常
  （`launch` 可用、`auto-connect` 可用且为当前方案、`browser-url` 不可用、`ws-endpoint` 未配置）。
- devkit web 沙箱（`ui-chromedev`）UI 回归：client 半进入页面清单；点「插件 → Chrome 浏览器」进入设置页，
  四方案下拉 / 渠道 / Profile 目录 / 工具集 / 截图目录 / 两个超时全部渲染，「重新探测」RPC 返回四方案可用性，
  控制台 **0 错误**。

## 0.0.4 — 2026-10-27

插件图标改为手绘 SVG，对齐 dsh 官方插件图标的矢量语言（36×36、透明底、官方蓝色渐变、同一描边与留白）：
`icon.png` → `icon.svg`，`package.json` 的 `icon` 与 `files`、`test/lead-release-check.mjs` 的
`expectedFiles` 同步更新。纯资源与清单改动，不涉及代码逻辑。

## 0.0.3 — 2026-10-27

插件图标换成 gpt-image-2.5 生成的 PNG 图标（256×256，圆角透明）：`icon.svg` → `icon.png`，
`package.json` 的 `icon` 与 `files`、`test/lead-release-check.mjs` 的 `expectedFiles` 同步更新。
纯资源与清单改动，不涉及代码逻辑。

## 0.0.2 — 2026-10-24

修复 Windows 上「方案 A（启动全新浏览器）的 Chrome 窗口不可见」的 bug。

- **根因**：`launchChrome` 用 `spawn(..., { windowsHide: true })` 启动 Chrome。Windows 会让
  Chrome 继承「隐藏窗口」的启动信息：主窗口照常创建（hwnd 存在、标题
  `about:blank - Google Chrome`、尺寸也对），但 `IsWindowVisible` 为 `false`。结果是屏幕上
  只剩一块白色残影，用户会误以为插件启动了个坏窗口。
- **修复**：有头模式改用 `windowsHide: false`（`stdio: 'ignore'` 已足够，不需要靠它隐藏控制台）；
  headless 模式本身不建窗口，与该选项无关。
- **验证**：同一套启动参数只改这一个选项，实测 `windowsHide=true → visible=False`、
  `false → visible=True`；修复后用插件自己的 `launchChrome` 冷启动，窗口
  `visible=True 1281×801 title='about:blank - Google Chrome'`。`node --test` 295/295 通过。

## 0.0.1 — 2026-10-20

首个版本。

- 四方案连接管理器：`launch`（全新 Chrome）、`auto-connect`（复用当前浏览器，读 `DevToolsActivePort`）、
  `browser-url`（`/json/version`）、`ws-endpoint`（WebSocket 直连）；可在设置页或运行时切换。
- 零运行时外部依赖：只用 Node 内置 `fetch` 与全局 `WebSocket` 直连 CDP，不依赖 `chrome-devtools-mcp` / playwright / puppeteer。
- 22 个 `browser_*` 工具：状态与连接、页面导航与标签页、截图、DOM 快照、点击/填表/键入/按键/悬停/拖拽、
  等待、弹窗、文件上传、JS 执行、控制台与网络请求；`toolset: "slim"` 提供 5 个精简工具。
- 设置页：方案下拉、各方案参数、测试连接、状态与四方案可用性探测。
- 生命周期安全：只关闭本插件自己启动的 Chrome，绝不关闭用户的浏览器。
