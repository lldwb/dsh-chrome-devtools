/**
 * `dsh-chrome-devtools` —— Host 半（接线层）。
 *
 * 让 agent 直接操作 Chrome。参考 chrome-devtools-mcp 的四方案设计，但用 dsh Host 插件
 * 原生重写：Node 内置 `fetch` + 全局 `WebSocket` 直连 CDP，不 `npx`、不引入 playwright/puppeteer。
 *
 * ## 四方案（可在设置页或 `browser_connect` 工具里切换）
 *
 * | id | 语义 |
 * |---|---|
 * | `launch` | 启动一个全新的 Chrome（`--remote-debugging-port=0` + 独立 profile） |
 * | `auto-connect` | 复用**用户正在用的** Chrome：读它的 `DevToolsActivePort` 直连，保留登录态 |
 * | `browser-url` | 连到已带 `--remote-debugging-port` 启动的 Chrome（`/json/version`） |
 * | `ws-endpoint` | 直连给定 WebSocket 端点 |
 *
 * 四个方案共用同一套工具（`browser_*`），差异只体现在连接建立方式上——所以「切换方案」
 * 就是断开旧连接、按新方案建连，工具层完全无感。
 *
 * ## 装配
 *
 * - 工具：`lib/tools.mjs` 的 `buildTools()`，按 `toolset` 过滤后注册到 `ctx.tools`。
 *   行是全局插入的，所以**任何模式的 agent 都能用浏览器工具**。
 * - **按需门控（0.2.0 起）**：22 个工具默认**不进**模型工具表，模型加载本插件自带的
 *   `browser-automation` skill 后从下一步出现（`tools.register(def, { when })`）。
 *   理由：22 个工具的 schema 约 1.5 万字符，浏览器自动化是「任务需要才用」的情境型能力，
 *   不该出现在每次请求里。`onDemand: false` 回到常驻；没有 `skill` 工具的模式
 *   （`minimal` 等）fail-open，保持常驻。
 * - 配置：`lib/config.mjs` 的 schemastery `Config`，字段全部 `.volatile()`（设置页可改）。
 * - 设置页：`client.js`（浏览器半）自己画，Host 半用 `settings.configure({auto:false})` 关掉自动页，
 *   并提供 `lib/settings.mjs` 的 RPC 通道。
 * - 生命周期：插件卸载时 `BrowserManager.dispose()` 只关闭**本插件自己启动**的 Chrome；
 *   别人的浏览器（auto-connect / browser-url / ws-endpoint）永不 kill。
 *
 * @module dsh-chrome-devtools
 */

import { Config, resolveOptions } from './lib/config.mjs';
import { BrowserManager } from './lib/connection.mjs';
import { installRpcChannel } from './lib/settings.mjs';
import { SKILL_DEFINITION, SKILL_NAME } from './lib/skill.mjs';
import { buildTools } from './lib/tools.mjs';

/** Cordis 插件名（Loader 诊断用）。 */
export const name = 'chrome-devtools';

/**
 * 该行声明的 Config schema。
 *
 * 导出是必须的：Loader 用它把 `cordis.patch.yml` 里的 `config` 校验并投影成设置页的
 * 命名空间；没有它就没有「设置 → 插件 → Chrome 浏览器」这一页。
 */
export { Config };

/**
 * `tools` 是硬依赖：没有工具注册表，这个插件没有存在意义。
 *
 * 其余服务（`settings` / `connection` / `webServer`）一律**可选**：headless profile
 * 里没有设置页，缺少它们时插件仍应能注册工具并工作（那是回归测试的主要形态）。
 */
export const inject = ['tools'];

/** `toolset: "slim"` 时保留的工具（对应 chrome-devtools-mcp 的 `--slim`）。 */
const SLIM_TOOLS = new Set([
  'browser_status',
  'browser_connect',
  'browser_navigate',
  'browser_screenshot',
  'browser_ping',
]);

/**
 * 按需门控：工具默认不进模型工具表，加载本插件自带 skill 后从下一步出现。
 *
 * 三个来源都算已激活：
 *  1. 模型用 `skill` 工具加载了 `SKILL_NAME`（观察 `tools/result`）；
 *  2. 用户 `/browser-automation` 斜杠调用（`session/event` 的 `skill-invocation`）；
 *  3. 会话历史里已经声明过本插件工具 —— resume / fork 后内存标记会丢，靠请求头兜底。
 *
 * **fail-open**：该 agent 看不到 `skill` 工具时（例如 minimal 模式）不门控 ——
 * 那些模式没有加载技能的入口，门控等于把工具永久藏起来。判据用
 * `ctx.tools.get('skill', agent)`（该 agent 自己 scope 的可见集），而不是
 * `ctx.get('skills')`（宿主平面看不到 preset 内注册的服务）。
 *
 * 注意：`when` 每步都会执行，只能读状态，不能做异步/注册/工具调用。
 *
 * @param {object} ctx Cordis 上下文。
 * @param {string[]} toolNames 本插件的工具名（历史声明兜底 + 全部工具）。
 * @param {boolean} enabled 配置开关；false 时返回 undefined 表示常驻。
 * @returns {((context: { agent?: object }) => boolean) | undefined} `when` 判定。
 */
function createToolGate(ctx, toolNames, enabled) {
  if (!enabled) return undefined;

  /** 已加载过本插件 skill 的 agent。 */
  const marked = new WeakSet();

  ctx.on?.('tools/result', (exec, result) => {
    if (exec?.agent === undefined || exec.name !== 'skill' || result?.isError === true) return;
    const args = exec.arguments;
    if (args !== null && typeof args === 'object' && args.name === SKILL_NAME) marked.add(exec.agent);
  });

  ctx.on?.('session/event', (session, event) => {
    if (event?.type !== 'user/message') return;
    const source = event.data?.source;
    if (source?.kind !== 'skill-invocation' || source.name !== SKILL_NAME) return;
    const agent = ctx.get?.('agents')?.get?.(session?.id);
    if (agent?.session === session) marked.add(agent);
  });

  ctx.on?.('agent/disposed', ({ agent }) => marked.delete(agent));

  return ({ agent }) => {
    if (agent === undefined) return true;
    // 没有 skill 加载器的模式：不门控（保持常驻）。
    if (ctx.tools?.get?.('skill', agent) === undefined) return true;
    if (marked.has(agent)) return true;
    try {
      return agent.session?.requestHeader?.()?.tools?.some((tool) => toolNames.includes(tool.name)) === true;
    } catch {
      return false;
    }
  };
}

/**
 * 安装插件。
 *
 * @param {object} ctx - Cordis 插件上下文。
 * @param {object} config - 该行的 Config（schemastery 实例，可含 volatile 引用）。
 */
export function apply(ctx, config) {
  const logger = ctx.logger;
  const manager = new BrowserManager(() => resolveOptions(config), logger);

  // 工具定义只依赖注入进来的 deps，不读全局状态，便于单测。
  // toolset 在注册时读取一次：切换到 slim 需要重启应用（README 里写明）。
  const options = resolveOptions(config);
  const definitions = buildTools({
    manager,
    getConfig: () => resolveOptions(config),
    logger,
  });
  const selected =
    options.toolset === 'slim' ? definitions.filter((definition) => SLIM_TOOLS.has(definition.name)) : definitions;

  // 按需门控：22 个工具默认不进模型工具表（每请求省的 schema 约 1.5 万字符），
  // 加载本插件自带的 `browser-automation` skill 后从下一步出现。
  // `onDemand: false` 或该模式没有 `skill` 工具时，判定恒真 = 老行为（常驻）。
  const gate = createToolGate(
    ctx,
    selected.map((definition) => definition.name),
    options.onDemand,
  );

  // 1) 工具注册（带 `when` = 按需；不带 = 常驻）。
  ctx.effect(() => {
    const disposers = selected.map((definition) =>
      ctx.tools.register(definition, gate === undefined ? {} : { when: gate }),
    );
    logger?.debug?.(
      `[chrome-devtools] 已注册 ${selected.length} 个工具（toolset=${options.toolset}，`
        + `${gate === undefined ? '常驻' : '按需：加载 skill 后出现'}）`,
    );
    return () => {
      for (const dispose of disposers.splice(0)) {
        try {
          dispose();
        } catch {
          // 工具注销失败不该让插件卸载失败。
        }
      }
    };
  }, 'chrome-devtools: tools');

  // 2) 随插件的 skill：让模型知道「何时该用、怎么用、什么时候别用」。
  //    skills 服务是可选的——没有它的 profile 里工具照常能用，只是少了这份说明书。
  //    注册在任何模式都可做；本插件没有 skill 服务的部署里这次 inject 不会回调。
  ctx.inject?.(['skills'], (skillsCtx) => {
    skillsCtx.effect(
      () => skillsCtx.skills.register(SKILL_DEFINITION),
      'chrome-devtools: skill',
    );
  });

  // 3) 设置页策略：关掉自动生成页，改由 client.js 自己画（见 lib/settings.mjs 的 RPC）。
  ctx.inject?.(['settings'], (settingsCtx) => {
    settingsCtx.effect(
      () => settingsCtx.settings.configure({ auto: false }, ctx.fiber),
      'chrome-devtools: settings presentation policy',
    );
  });

  // 4) 浏览器半使用的 RPC 通道（status / probe / connect / disconnect）。
  installRpcChannel(ctx, config, manager);

  // 5) 生命周期：插件卸载时释放连接、关掉本插件启动的 Chrome。
  ctx.effect(
    () => () => {
      void manager.dispose();
    },
    'chrome-devtools: lifecycle',
  );

  logger?.info?.(
    `[chrome-devtools] 已加载：${selected.length} 个浏览器工具`
      + `（${gate === undefined ? '常驻' : `按需：加载 skill "${SKILL_NAME}" 后出现`}；scheme 见设置页或 browser_status）`,
  );
}
