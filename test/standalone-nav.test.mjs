import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { h } from '../src/client/i18n.mjs'
import { StandaloneSidebar } from '../src/client/standalone-sidebar.mjs'

test('独立版侧栏：需求 → 工作流 → 会话 → 设置，标签不再用“需求澄清/流程”', () => {
  const html = renderToStaticMarkup(h(StandaloneSidebar, {
    state: {
      profile: { repoCards: [{ path: '/tmp/a', name: 'a' }] },
      repo: { path: '/tmp/a' },
      items: [{ id: 'flow-1', title: '定位超时根因', status: 'done' }],
    },
    tab: 'clarify',
    onTab() {}, onSelectTarget() {}, onNewProject() {}, onManageProjects() {},
    counts: { flows: 1, sessions: 0 },
  }))
  assert.match(html, />需求</)
  assert.match(html, />工作流</)
  assert.match(html, />会话</)
  assert.match(html, />设置</)
  assert.doesNotMatch(html, />需求澄清</)
  const order = ['需求', '工作流', '会话', '设置'].map((label) => html.indexOf(`>${label}<`))
  assert.ok(order.every((index) => index > 0))
  assert.deepEqual([...order].sort((a, b) => a - b), order, '导航顺序必须是 需求 → 工作流 → 会话 → 设置')
  assert.match(html, /title="1 个进行中\/待处理的工作流"/, '工作流徽标要说明含义，不能只留一个裸数字')
  // 三级菜单：项目 → 工作流 → 具体流程条目
  assert.match(html, />定位超时根因</)
  assert.match(html, /title="定位超时根因 · 已完成"/)

  const empty = renderToStaticMarkup(h(StandaloneSidebar, {
    state: { profile: { repoCards: [{ path: '/tmp/a', name: 'a' }] }, repo: { path: '/tmp/a' } },
    tab: 'flows',
    onTab() {}, onSelectTarget() {}, onNewProject() {}, onManageProjects() {},
    counts: { flows: 0, sessions: 0 },
  }))
  assert.doesNotMatch(empty, /个进行中\/待处理的工作流/, '没有进行中工作流时不显示徽标')
})

test('插件页签与独立版一致：需求 → 工作流 → 会话 → 设置', async () => {
  const { readFile } = await import('node:fs/promises')
  const index = await readFile(new URL('../src/client/index.mjs', import.meta.url), 'utf8')
  assert.match(index, /value: 'clarify', label: '需求'/)
  assert.match(index, /value: 'flows', label: '工作流'/)
  const start = index.lastIndexOf('options: [')
  const options = index.slice(start, index.indexOf(']),', start))
  const order = ['clarify', 'flows', 'sessions', 'settings'].map((id) => options.indexOf(`value: '${id}'`))
  assert.ok(order.every((position) => position > 0))
  assert.deepEqual([...order].sort((a, b) => a - b), order, '页签顺序必须是 需求 → 工作流 → 会话 → 设置')
})


test('侧栏工作流徽标只统计未完成流程，不含已完成', async () => {
  const { readFile } = await import('node:fs/promises')
  const index = await readFile(new URL('../src/client/index.mjs', import.meta.url), 'utf8')
  assert.match(index, /String\(item\?\.status \?\? ''\) !== 'done'/)
})

test('侧栏三级工作流：点条目打开详情，点工作流回列表', async () => {
  const { readFile } = await import('node:fs/promises')
  const index = await readFile(new URL('../src/client/index.mjs', import.meta.url), 'utf8')
  assert.ok(index.includes('activeFlowId: activeFlowId ?? openFlow?.id ?? null'))
  assert.match(index, /onOpenFlow: \(id\) => \{/)
  assert.match(index, /if \(next === 'flows'\) \{[\s\S]{0,120}setOpenFlow\(null\)[\s\S]{0,120}setHomeNonce/)
  assert.match(index, /setOpenFlow\(\{ id, nonce: Date\.now\(\) \}\)/)
})

test('侧栏选中互斥：打开工作流条目时不再同时选中「工作流」分组', () => {
  const state = {
    profile: { repoCards: [{ path: '/tmp/a', name: 'a' }] },
    repo: { path: '/tmp/a' },
    items: [{ id: 'flow-1', title: '定位超时根因', status: 'developing' }],
  }
  const base = { state, onTab() {}, onSelectTarget() {}, onNewProject() {}, onManageProjects() {}, counts: {} }

  const detail = renderToStaticMarkup(h(StandaloneSidebar, { ...base, tab: 'flows', activeFlowId: 'flow-1' }))
  assert.equal((detail.match(/aria-current="page"/g) ?? []).length, 1, '同一时刻只允许一个选中项')
  assert.match(detail, /aria-current="page"[^>]*>[\s\S]{0,320}定位超时根因/)
  assert.doesNotMatch(detail, /aria-current="page"[^>]*>[\s\S]{0,40}>工作流</)

  const list = renderToStaticMarkup(h(StandaloneSidebar, { ...base, tab: 'flows', activeFlowId: null }))
  assert.equal((list.match(/aria-current="page"/g) ?? []).length, 1)
  assert.match(list, /aria-current="page"[^>]*>[\s\S]{0,500}>工作流<\/span>/)

  const clarify = renderToStaticMarkup(h(StandaloneSidebar, { ...base, tab: 'clarify', activeFlowId: 'flow-1' }))
  assert.equal((clarify.match(/aria-current="page"/g) ?? []).length, 1)
  assert.match(clarify, /aria-current="page"[^>]*>[\s\S]{0,500}>需求<\/span>/)
})

test('侧栏选中跟随 Panel 实际流程：切项目/恢复上次流程后仍能高亮', async () => {
  const { readFile } = await import('node:fs/promises')
  const index = await readFile(new URL('../src/client/index.mjs', import.meta.url), 'utf8')
  assert.ok(index.includes('onFlowSelected?.(selected ?? null)'))
  assert.ok(index.includes('onFlowSelected: (id) => setActiveFlowId(id ?? null)'))
  assert.ok(index.includes('activeFlowId: activeFlowId ?? openFlow?.id ?? null'))
  assert.ok(index.includes('setActiveFlowId(null)'), '切项目/回列表必须清掉侧栏选中')
})

test('侧栏工作流超过 8 条：+N 是展开开关，不再只是跳回列表', async () => {
  const items = Array.from({ length: 12 }, (_, index) => ({ id: `flow-${index}`, title: `流程 ${index}`, status: 'done' }))
  const html = renderToStaticMarkup(h(StandaloneSidebar, {
    state: { profile: { repoCards: [{ path: '/tmp/a', name: 'a' }] }, repo: { path: '/tmp/a' }, items },
    tab: 'flows',
    onTab() {}, onSelectTarget() {}, onNewProject() {}, onManageProjects() {}, counts: {},
    activeFlowId: null,
  }))
  assert.match(html, />\+4</, '12 条时折叠显示 +4')
  assert.match(html, /流程 7/)
  assert.doesNotMatch(html, /流程 8/)
  const { readFile } = await import('node:fs/promises')
  const source = await readFile(new URL('../src/client/standalone-sidebar.mjs', import.meta.url), 'utf8')
  assert.match(source, /setFlowsExpanded\(\(value\) => !value\)/)
  assert.doesNotMatch(source, /onClick: \(\) => onTab\('flows'\)/, '+N 不能再只是回列表')
})
