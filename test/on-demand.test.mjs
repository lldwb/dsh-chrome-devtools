/**
 * 按需工具层的离线测试（0.3.0-rc.1 起改用 AgentToolRegistry 语义）。
 *
 * 0.3.0 移除了 `ctx.tools.register(def, { when })`（见 dsh 升级指南
 * `tool-registry-roots`），按需工具改为「把工具放进一层，按 Agent 重算可见集」。
 * 覆盖九件事（对应施工说明 §2.4 的验收项）：
 *  1. 默认 `onDemand: true` → 不逐个注册，而是 `ctx.tools.include(view)` 一层（22 个工具）；
 *  2. 模型用 `skill` 工具加载本插件技能后，该 Agent 的工具变为可用；
 *  3. 加载别的 skill 不放行；失败的 `skill` 调用不放行；非 skill 工具调用不放行；
 *  4. 用户 `/browser-automation` 斜杠调用（session/event 的 skill-invocation）同样放行；
 *  5. resume / fork 兜底：请求头里已声明过本插件工具 → 放行；
 *  6. fail-open（该模式看不到 `skill` 工具）→ 保持常驻；
 *  7. `onDemand: false` → 逐个常驻注册；
 *  8. `slim` 工具集：只 5 个，且同样受门控；
 *  9. Config / resolveOptions 的默认值：默认 true、显式 false 才关、垃圾值按默认开。
 *
 * 绝不启动真实 Chrome：`apply()` 里的 BrowserManager 是懒连接的，这里只挂载、不调用工具。
 * `lib/skill.mjs` 的正文随 `readFileSync` 读入，所以这里一起钉住「按需」那句话存在。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Config, resolveOptions } from '../lib/config.mjs';
import { SKILL_CONTENT, SKILL_DEFINITION, SKILL_NAME } from '../lib/skill.mjs';
import { TOOL_NAMES } from '../lib/tools.mjs';
import { apply } from '../index.js';

/**
 * 造一个够 `apply()` 用的 mock ctx。
 *
 * @param {{ skillVisible?: boolean, onDemand?: boolean, config?: object }} [options]
 *   skillVisible=false 模拟 minimal 这类没有 `skill` 工具的模式（fail-open）。
 *   onDemand / config 会合并成该行的 config 传给 apply。
 */
function mount(options = {}) {
  const registrations = [];
  const includes = [];
  const handlers = new Map();
  const effects = [];
  const skills = [];
  const skillVisible = options.skillVisible !== false;

  /** scoped（inject 回调里那个）与本体共享状态；这里先建本体再建 scoped。 */
  const base = {
    logger: { info: () => undefined, warn: () => undefined, debug: () => undefined },
    tools: {
      /** 0.3.0 起签名只有一个参数（注册选项 `{ when }` 已移除）。 */
      register(tool) {
        registrations.push({ tool });
        return () => {
          const index = registrations.findIndex((entry) => entry.tool === tool);
          if (index >= 0) registrations.splice(index, 1);
        };
      },
      /** 0.3.0 的按需机制：把一层视图挂进本 scope。 */
      include(view) {
        includes.push(view);
        return () => {
          const index = includes.indexOf(view);
          if (index >= 0) includes.splice(index, 1);
        };
      },
      get(name) {
        if (name !== 'skill') return undefined;
        return skillVisible ? { name: 'skill' } : undefined;
      },
    },
    effect(callback, label) {
      const cleanup = callback();
      effects.push({ label, cleanup });
      return () => {
        if (typeof cleanup === 'function') cleanup();
      };
    },
    on(event, handler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {
        const index = list.indexOf(handler);
        if (index >= 0) list.splice(index, 1);
      };
    },
    /** `agents` 给斜杠调用 / 切模式 / 已有 Agent 初始化用。 */
    get(name) {
      if (name === 'agents') {
        return {
          get: (id) => base.__agents?.get(id),
          list: () => [...(base.__agents?.values() ?? [])],
        };
      }
      return undefined;
    },
    inject(names, callback) {
      // 只模拟本测试需要的几个服务；connection / webServer 故意不给（headless 形态），
      // installRpcChannel 会走「服务不可用，跳过」的分支。
      const scoped = {
        ...base,
        skills: {
          register(definition) {
            skills.push(definition);
            return () => {};
          },
        },
        settings: { configure: () => undefined },
      };
      assert.ok(Array.isArray(names) && names.length > 0, 'inject 必须带服务名数组');
      const cleanup = callback(scoped);
      effects.push({ label: 'inject', cleanup: typeof cleanup === 'function' ? cleanup : undefined });
    },
    __agents: new Map(),
  };

  apply(base, { ...options.config, ...(options.onDemand === undefined ? {} : { onDemand: options.onDemand }) });

  /** 触发某个事件的全部监听器。 */
  const emit = (event, ...args) => {
    for (const handler of handlers.get(event) ?? []) handler(...args);
  };

  return { registrations, includes, emit, base, effects, skills, view: includes[0] };
}

/** 一个够用的假 agent（带可配置的 requestHeader）。 */
function createAgent(headerTools = []) {
  return {
    session: {
      id: 'session-test',
      requestHeader: () => ({ tools: headerTools }),
    },
  };
}

// ─── skill 定义 ────────────────────────────────────────────

test('0.3：skill 名是 browser-automation，定义字段齐全且正文写了「按需」', () => {
  assert.equal(SKILL_NAME, 'browser-automation');
  assert.equal(SKILL_DEFINITION.name, SKILL_NAME);
  assert.equal(SKILL_DEFINITION.source, 'runtime');
  assert.equal(SKILL_DEFINITION.invocation.modelInvocable, true);
  assert.equal(SKILL_DEFINITION.invocation.userInvocable, true);
  assert.ok(SKILL_DEFINITION.description.length > 20, 'description 要能让模型判断是否加载');
  assert.match(SKILL_DEFINITION.description, /点击|截图|console|network/u, 'description 要能强触发');
  assert.ok(SKILL_DEFINITION.whenToUse.length > 20, 'whenToUse 要写清触发条件');
  assert.match(SKILL_DEFINITION.whenToUse, /web_fetch/u, 'whenToUse 要写清什么时候别用');
  assert.match(SKILL_DEFINITION.whenToUse, /cua_run_code/u, 'whenToUse 要写明非网页 GUI 用 cua_run_code');
  assert.match(SKILL_DEFINITION.whenToUse, /computer-use/u, 'whenToUse 要写明内置 computer-use 技能的边界');
  assert.match(SKILL_DEFINITION.whenToUse, /不是 cua 工具/u, 'whenToUse 要说明 browser_* 不是 cua 工具');
  // 施工说明要求正文里必须有这句话（模型据它理解"下一步才出现"）。
  assert.match(SKILL_CONTENT, /工具是按需的/u);
  assert.match(SKILL_CONTENT, /chat 预设/u);
  assert.match(SKILL_CONTENT, /UNKNOWN_TOOL/u);
  assert.match(SKILL_CONTENT, /computer-use/u);
  // 正文超过 8192 会被工具结果修剪器截断（头 4096 + 尾 1024），必须留出余量。
  assert.ok(SKILL_CONTENT.length <= 8192, `正文 ${SKILL_CONTENT.length} 字符，超过 8192 会被截断`);
  // 四种连接方案与主流程都要在正文里。
  for (const word of ['launch', 'auto-connect', 'browser-url', 'ws-endpoint', 'browser_snapshot', 'browser_click', 'isolated']) {
    assert.match(SKILL_CONTENT, new RegExp(word, 'u'), `正文缺 ${word}`);
  }
});

test('0.3：apply() 会通过 skills 服务注册 skill 定义', () => {
  const { skills } = mount();
  assert.equal(skills.length, 1, '应注册 1 份 skill');
  assert.equal(skills[0].name, SKILL_NAME);
});

// ─── 按需行为 ──────────────────────────────────────────────

test('0.3：默认 onDemand 开 → include 一层视图，不逐个注册', () => {
  const { registrations, includes, view } = mount();
  assert.equal(includes.length, 1, '应 include 恰好一层');
  assert.equal(registrations.length, 0, '不应再逐个 ctx.tools.register');
  assert.deepEqual(
    view.getAll().map((tool) => tool.name),
    [...TOOL_NAMES],
    'unscoped 视图列出全部工具（catalog/restriction 可见），顺序与构建结果一致',
  );
  assert.equal(view.getAll().length, 22, '应有 22 个工具');
});

test('0.3：未加载 skill 时工具不可见；加载后该 agent 放行', () => {
  const { view, emit } = mount();
  const agent = createAgent();
  assert.deepEqual(view.getAll(agent), [], '刚开的会话不该看见工具');

  // 模拟模型调用 skill 工具成功。
  emit('tools/result', { name: 'skill', agent, arguments: { name: SKILL_NAME } }, { isError: false });
  assert.equal(view.getAll(agent).length, 22, '加载 skill 后应放行');

  // 没有 agent 的查询（catalog / 非会话调用）给全量。
  assert.equal(view.getAll().length, 22, 'agent 缺省时应给全量');
  // 另一个 agent 不受影响。
  assert.deepEqual(view.getAll(createAgent()), [], '别的 agent 不该跟着放行');
});

test('0.3：加载别的 skill 不放行；失败的 skill 调用不放行', () => {
  const { view, emit } = mount();
  const other = createAgent();
  emit('tools/result', { name: 'skill', agent: other, arguments: { name: 'some-other-skill' } }, { isError: false });
  assert.deepEqual(view.getAll(other), [], '别的 skill 不该放行');

  const failed = createAgent();
  emit('tools/result', { name: 'skill', agent: failed, arguments: { name: SKILL_NAME } }, { isError: true });
  assert.deepEqual(view.getAll(failed), [], '失败的 skill 调用不该放行');

  // 非 skill 工具的成功调用也不该放行。
  const unrelated = createAgent();
  emit('tools/result', { name: 'browser_status', agent: unrelated, arguments: {} }, { isError: false });
  assert.deepEqual(view.getAll(unrelated), [], '别的工具调用不该放行');
});

test('0.3：用户 /browser-automation 斜杠调用也放行（session/event 路径）', () => {
  const { view, emit, base } = mount();
  const session = { id: 'session-slash' };
  const agent = { ...createAgent(), session };
  base.__agents.set(session.id, agent);

  emit('session/event', session, {
    type: 'user/message',
    data: { source: { kind: 'skill-invocation', name: SKILL_NAME } },
  });
  assert.equal(view.getAll(agent).length, 22, '斜杠调用后应放行');

  // 别的 skill 的斜杠调用不放行。
  const otherSession = { id: 'session-slash-other' };
  const otherAgent = { ...createAgent(), session: otherSession };
  base.__agents.set(otherSession.id, otherAgent);
  emit('session/event', otherSession, {
    type: 'user/message',
    data: { source: { kind: 'skill-invocation', name: 'someone-else' } },
  });
  assert.deepEqual(view.getAll(otherAgent), [], '别的 skill 的斜杠调用不该放行');
});

test('0.3：resume/fork 兜底 —— 请求头里已声明本插件工具则放行', () => {
  const { view, emit } = mount();
  const resumed = createAgent([{ name: 'browser_snapshot', description: '', parameters: {} }]);
  emit('agent/created', { agent: resumed });
  assert.equal(view.getAll(resumed).length, 22, '历史请求头已有声明时应放行');

  const unrelated = createAgent([{ name: 'read_file', description: '', parameters: {} }]);
  emit('agent/created', { agent: unrelated });
  assert.deepEqual(view.getAll(unrelated), [], '无关工具的声明不该放行');

  // requestHeader 抛错（会话已 dispose）按"未激活"处理，不能抛出去。
  const broken = {
    session: {
      id: 'session-broken',
      requestHeader: () => {
        throw new Error('会话已释放');
      },
    },
  };
  emit('agent/created', { agent: broken });
  assert.deepEqual(view.getAll(broken), [], 'requestHeader 抛错时应按未激活处理');
});

test('0.3：fail-open —— 该模式没有 skill 工具时不门控', () => {
  const { view, emit } = mount({ skillVisible: false });
  const agent = createAgent();
  assert.deepEqual(view.getAll(agent), [], '未走过初始化的 agent 默认不可见');
  emit('agent/created', { agent });
  assert.equal(view.getAll(agent).length, 22, '没有 skill 工具的模式应保持常驻');
});

test('0.3：onDemand:false 时逐个常驻注册', () => {
  const { registrations, includes } = mount({ onDemand: false });
  assert.equal(includes.length, 0, 'onDemand:false 不应 include 视图层');
  assert.equal(registrations.length, 22);
});

test('0.3：slim 工具集只挂 5 个，且同样受门控', () => {
  const { view, emit } = mount({ config: { toolset: 'slim' } });
  assert.deepEqual(
    view.getAll().map((tool) => tool.name),
    ['browser_status', 'browser_connect', 'browser_navigate', 'browser_screenshot', 'browser_ping'],
  );
  const agent = createAgent();
  assert.deepEqual(view.getAll(agent), [], 'slim 下也要门控');
  emit('tools/result', { name: 'skill', agent, arguments: { name: SKILL_NAME } }, { isError: false });
  assert.equal(view.getAll(agent).length, 5, 'slim 下加载 skill 后同样放行');
});

test('0.3：切换 preset 后重算（session/event 的 agent-preset/selected）', () => {
  const minimal = mount({ skillVisible: false });
  const session = { id: 'session-switch' };
  const agent = { ...createAgent(), session };
  minimal.base.__agents.set(session.id, agent);
  minimal.emit('session/event', session, { type: 'agent-preset/selected', data: { agentPreset: 'minimal' } });
  assert.equal(minimal.view.getAll(agent).length, 22, '切模式后应重算为 fail-open 全量');
});

// ─── Config / resolveOptions ───────────────────────────────

test('0.3：Config 声明了 onDemand 布尔字段，默认 true', () => {
  assert.equal(Config.dict.onDemand.type, 'boolean');
  assert.equal(Config.dict.onDemand.meta.default, true);
  assert.equal(Config.dict.onDemand.meta.volatile, true, '与其它可配字段同形：可被配置层覆盖');
});

test('0.3：resolveOptions 的 onDemand 默认 true、显式 false 才关、垃圾值按默认开', () => {
  assert.equal(resolveOptions({}).onDemand, true);
  assert.equal(resolveOptions({ onDemand: true }).onDemand, true);
  assert.equal(resolveOptions({ onDemand: false }).onDemand, false);
  // 非布尔的垃圾值不生效，仍按默认开。
  assert.equal(resolveOptions({ onDemand: 'no' }).onDemand, true);
  assert.equal(resolveOptions({ onDemand: 0 }).onDemand, true);
  // volatile 引用形态（设置页保存后）也要读得到。
  assert.equal(resolveOptions({ onDemand: { get: () => false } }).onDemand, false);
});
