/**
 * `dsh-chrome-devtools` —— 随插件注册的 skill（浏览器自动化说明书）。
 *
 * ## 为什么要有它
 *
 * 22 个 `browser_*` 工具摆在那里，模型并不知道**什么时候该用哪一组**：先用
 * `browser_status` 确认连得上？还是 `browser_snapshot` 再点？还是这活儿根本不该开浏览器
 * （纯 HTTP 抓取用 `web_fetch` 就够了）？这些判断放进每个工具的 description 会重复且太长，
 * 所以按 DSH 的技能机制单独注册一份，模型需要时用 `skill` 工具加载（不加载只占一行
 * description，不占上下文）。
 *
 * 注册途径是 `ctx.skills.register(...)`（运行时 skill，随插件装卸自动生效），不需要往
 * 文件系统里塞目录，也不需要用户手动安装。
 *
 * ## 与按需工具层的关系
 *
 * `lib/on-demand.mjs` 以本文件的 `SKILL_NAME` 为激活标记：22 个工具平时
 * **不进模型工具表**，模型加载本技能后从下一步出现。所以本文件的 `name` 是**承重结构**
 * ——改了它，放行就永远发生不了（工具会一直不可见）。`test/on-demand.test.mjs` 钉住
 * 两边一致。
 *
 * ## 正文为什么放在单独的 .md 文件里
 *
 * 正文里大量使用 markdown 的行内代码反引号。若把它写成 JS 模板字符串，每个反引号都必须
 * 转义——漏一个就把模板字符串提前终止、整个插件加载失败。改成读文件：正文可以像普通
 * 文档一样写，代码侧零转义。
 */

import { readFileSync } from 'node:fs';

/** skill 名（kebab-case；同时也是门控的激活标记，改名前先看 `index.js` 的注释）。 */
export const SKILL_NAME = 'browser-automation';

/** 一行摘要：进技能目录，模型靠它决定要不要加载。 */
export const SKILL_DESCRIPTION =
  '用 Chrome DevTools Protocol 操作真实浏览器：打开网页、快照可交互元素、点击/填表/按键/拖拽、'
  + '截图、看 console 与 network、执行 JS；也用于排查前端报错与几乎无法用 HTTP 复现的页面问题。';

/** 何时该加载（比 description 更具体的使用触发条件）。 */
export const SKILL_WHEN_TO_USE =
  '当任务需要「真的打开一个网页并操作它」——导航、点元素、填表单、截图看渲染、读 console 报错、'
  + '查失败请求、模拟用户交互、或在页面上下文执行 JS 验证前端行为时加载。'
  + '**什么时候别用**：只是取一个 URL 的正文/接口 JSON → 用 `web_fetch`/`web_search` 更快更省；'
  + '只是读写本地文件或跑命令 → 用文件与 shell 工具；操作非网页的本机 GUI 应用 → 用运行时 `cua_run_code`，并先按内置 `computer-use` 技能。'
  + '`browser_*` 不是 cua 工具，不需要为它加载 `computer-use`（该技能只约束 cua 工具）。'
  + '纯静态页面抓取、已知 API 端点、需要登录但页面无交互的数据，也都优先考虑非浏览器方案。';

/**
 * skill 正文（markdown，模型加载后才看到）。
 *
 * 读不到文件时回落到一段最小说明——宁可少说，也不能让插件加载失败。
 */
function loadContent() {
  try {
    return readFileSync(new URL('./skill-content.md', import.meta.url), 'utf8');
  } catch (error) {
    return [
      '# 浏览器自动化（Chrome DevTools Protocol）',
      '',
      '用 `browser_*` 工具操作真实 Chrome：`browser_status` 看连接 → `browser_connect` 连上 →',
      '`browser_navigate` 打开页面 → `browser_snapshot` 拿可交互元素与 CSS selector →',
      '`browser_click` / `browser_fill` 操作 → `browser_screenshot` 确认。',
      '',
      '**工具是按需的**：加载本技能后从下一步出现；这轮调不到不要当成没这个能力。',
      '',
      `（完整说明书读取失败：${error instanceof Error ? error.message : String(error)}）`,
    ].join('\n');
  }
}

export const SKILL_CONTENT = loadContent();

/** 交给 `ctx.skills.register()` 的定义（`source` 必须显式给，DSH 会校验它是字符串）。 */
export const SKILL_DEFINITION = {
  name: SKILL_NAME,
  description: SKILL_DESCRIPTION,
  whenToUse: SKILL_WHEN_TO_USE,
  content: SKILL_CONTENT,
  source: 'runtime',
  invocation: { modelInvocable: true, userInvocable: true },
};
