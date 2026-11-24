/**
 * 按需门控的离线测试（0.2.0）。
 *
 * 覆盖九件事（对应施工说明 §2.4 的验收项）：
 *  1. 默认 `onDemand: true` → 22 个工具注册都带 `when`；
 *  2. 模型用 `skill` 工具加载本插件技能后，该 agent 的工具变为可用；
 *  3. 加载别的 skill 不放行；失败的 `skill` 调用不放行；
 *  4. 用户 `/browser-automation` 斜杠调用（session/event 的 skill-invocation）同样放行；
 *  5. resume / fork 兜底：请求头里已声明过本插件工具 → 放行；
 *  6. fail-open（该模式看不到 `skill` 工具）→ 保持常驻；
 *  7. `onDemand: false` → 注册不带 `when`（老行为常驻）；
 *  8. `slim` 工具集：只注册 5 个，且同样带门控；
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
  const handlers = new Map();
  const effects = [];
  const skills = [];
  const skillVisible = options.skillVisible !== false;

  /** scoped（inject 回调里那个）与本体共享状态；这里先建本体再建 scoped。 */
  const base = {
    logger: { info: () => undefined, warn: () => undefined, debug: () => undefined },
    tools: {
      register(tool, registrationOptions = {}) {
        registrations.push({ tool, options: registrationOptions });
        return () => {
          const index = registrations.findIndex((entry) => entry.tool === tool);
          if (index >= 0) registrations.splice(index, 1);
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
    /** `agents` 给斜杠调用那条路用。 */
    get(name) {
      if (name === 'agents') {
        return {
          get: (id) => base.__agents?.get(id),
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

  return { registrations, emit, base, effects, skills, when: registrations[0]?.options.when };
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

test('0.2.0：skill 名是 browser-automation，定义字段齐全且正文写了「按需」', () => {
  assert.equal(SKILL_NAME, 'browser-automation');
  assert.equal(SKILL_DEFINITION.name, SKILL_NAME);
  assert.equal(SKILL_DEFINITION.source, 'runtime');
  assert.equal(SKILL_DEFINITION.invocation.modelInvocable, true);
  assert.equal(SKILL_DEFINITION.invocation.userInvocable, true);
  assert.ok(SKILL_DEFINITION.description.length > 20, 'description 要能让模型判断是否加载');
  assert.match(SKILL_DEFINITION.description, /点击|截图|console|network/u, 'description 要能强触发');
  assert.ok(SKILL_DEFINITION.whenToUse.length > 20, 'whenToUse 要写清触发条件');
  assert.match(SKILL_DEFINITION.whenToUse, /web_fetch/u, 'whenToUse 要写清什么时候别用');
  // 施工说明要求正文里必须有这句话（模型据它理解"下一步才出现"）。
  assert.match(SKILL_CONTENT, /工具是按需的/u);
  // 正文超过 8192 会被工具结果修剪器截断（头 4096 + 尾 1024），必须留出余量。
  assert.ok(SKILL_CONTENT.length <= 8192, `正文 ${SKILL_CONTENT.length} 字符，超过 8192 会被截断`);
  // 四种连接方案与主流程都要在正文里。
  for (const word of ['launch', 'auto-connect', 'browser-url', 'ws-endpoint', 'browser_snapshot', 'browser_click', 'isolated']) {
    assert.match(SKILL_CONTENT, new RegExp(word, 'u'), `正文缺 ${word}`);
  }
});

test('0.2.0：apply() 会通过 skills 服务注册 skill 定义', () => {
  const { skills } = mount();
  assert.equal(skills.length, 1, '应注册 1 份 skill');
  assert.equal(skills[0].name, SKILL_NAME);
});

// ─── 门控行为 ──────────────────────────────────────────────

test('0.2.0：默认 onDemand 开，22 个工具都带 when', () => {
  const { registrations } = mount();
  assert.deepEqual(
    registrations.map((entry) => entry.tool.name),
    [...TOOL_NAMES],
    '注册工具名与 lib/tools.mjs 的构建结果一致',
  );
  assert.equal(registrations.length, 22, '应注册 22 个工具');
  for (const entry of registrations) {
    assert.equal(typeof entry.options.when, 'function', `${entry.tool.name} 应带 when`);
  }
});

test('0.2.0：未加载 skill 时工具不可见；加载后该 agent 放行', () => {
  const { when, emit } = mount();
  assert.equal(typeof when, 'function');
  const agent = createAgent();
  assert.equal(when({ agent }), false, '刚开的会话不该看见工具');

  // 模拟模型调用 skill 工具成功。
  emit('tools/result', { name: 'skill', agent, arguments: { name: SKILL_NAME } }, { isError: false });
  assert.equal(when({ agent }), true, '加载 skill 后应放行');

  // 没有 agent 的判定（非 agent 场景）不门控。
  assert.equal(when({}), true, 'agent 缺省时应放行');
});

test('0.2.0：加载别的 skill 不放行；失败的 skill 调用不放行', () => {
  const { when, emit } = mount();
  const other = createAgent();
  emit('tools/result', { name: 'skill', agent: other, arguments: { name: 'some-other-skill' } }, { isError: false });
  assert.equal(when({ agent: other }), false, '别的 skill 不该放行');

  const failed = createAgent();
  emit('tools/result', { name: 'skill', agent: failed, arguments: { name: SKILL_NAME } }, { isError: true });
  assert.equal(when({ agent: failed }), false, '失败的 skill 调用不该放行');

  // 非 skill 工具的成功调用也不该放行。
  const unrelated = createAgent();
  emit('tools/result', { name: 'browser_status', agent: unrelated, arguments: {} }, { isError: false });
  assert.equal(when({ agent: unrelated }), false, '别的工具调用不该放行');
});

test('0.2.0：用户 /browser-automation 斜杠调用也放行（session/event 路径）', () => {
  const { when, emit, base } = mount();
  const agent = createAgent();
  const session = { id: 'session-slash' };
  base.__agents.set(session.id, { ...agent, session });

  emit('session/event', session, {
    type: 'user/message',
    data: { source: { kind: 'skill-invocation', name: SKILL_NAME } },
  });
  assert.equal(when({ agent: base.__agents.get(session.id) }), true, '斜杠调用后应放行');

  // 别的 skill 的斜杠调用不放行。
  const otherSession = { id: 'session-slash-other' };
  const otherAgent = { ...createAgent(), session: otherSession };
  base.__agents.set(otherSession.id, otherAgent);
  emit('session/event', otherSession, {
    type: 'user/message',
    data: { source: { kind: 'skill-invocation', name: 'someone-else' } },
  });
  assert.equal(when({ agent: otherAgent }), false, '别的 skill 的斜杠调用不该放行');
});

test('0.2.0：resume/fork 兜底 —— 请求头里已声明本插件工具则放行', () => {
  const { when } = mount();
  const resumed = createAgent([{ name: 'browser_snapshot', description: '', parameters: {} }]);
  assert.equal(when({ agent: resumed }), true, '历史请求头已有声明时应放行');

  const unrelated = createAgent([{ name: 'read_file', description: '', parameters: {} }]);
  assert.equal(when({ agent: unrelated }), false, '无关工具的声明不该放行');

  // requestHeader 抛错（会话已 dispose）按"未激活"处理，不能抛出去。
  const broken = {
    session: {
      id: 'session-broken',
      requestHeader: () => {
        throw new Error('会话已释放');
      },
    },
  };
  assert.equal(when({ agent: broken }), false, 'requestHeader 抛错时应按未激活处理');
});

test('0.2.0：fail-open —— 该模式没有 skill 工具时不门控', () => {
  const { when } = mount({ skillVisible: false });
  assert.equal(typeof when, 'function', 'onDemand 开时仍会创建判定函数');
  assert.equal(when({ agent: createAgent() }), true, '没有 skill 工具的模式应保持常驻');
});

test('0.2.0：onDemand:false 时注册不带 when（老行为）', () => {
  const { registrations } = mount({ onDemand: false });
  assert.equal(registrations.length, 22);
  for (const entry of registrations) {
    assert.equal(entry.options.when, undefined, `${entry.tool.name} 不该带 when`);
  }
});

test('0.2.0：slim 工具集只注册 5 个，且同样受门控', () => {
  const { registrations, emit } = mount({ config: { toolset: 'slim' } });
  assert.deepEqual(
    registrations.map((entry) => entry.tool.name),
    ['browser_status', 'browser_connect', 'browser_navigate', 'browser_screenshot', 'browser_ping'],
  );
  const agent = createAgent();
  const when = registrations[0].options.when;
  assert.equal(when({ agent }), false, 'slim 下也要门控');
  emit('tools/result', { name: 'skill', agent, arguments: { name: SKILL_NAME } }, { isError: false });
  assert.equal(when({ agent }), true, 'slim 下加载 skill 后同样放行');
});

// ─── Config / resolveOptions ───────────────────────────────

test('0.2.0：Config 声明了 onDemand 布尔字段，默认 true', () => {
  assert.equal(Config.dict.onDemand.type, 'boolean');
  assert.equal(Config.dict.onDemand.meta.default, true);
  assert.equal(Config.dict.onDemand.meta.volatile, true, '与其它可配字段同形：可被配置层覆盖');
});

test('0.2.0：resolveOptions 的 onDemand 默认 true、显式 false 才关、垃圾值按默认开', () => {
  assert.equal(resolveOptions({}).onDemand, true);
  assert.equal(resolveOptions({ onDemand: true }).onDemand, true);
  assert.equal(resolveOptions({ onDemand: false }).onDemand, false);
  // 非布尔的垃圾值不生效，仍按默认开。
  assert.equal(resolveOptions({ onDemand: 'no' }).onDemand, true);
  assert.equal(resolveOptions({ onDemand: 0 }).onDemand, true);
  // volatile 引用形态（设置页保存后）也要读得到。
  assert.equal(resolveOptions({ onDemand: { get: () => false } }).onDemand, false);
});
