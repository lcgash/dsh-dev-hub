/**
 * 独立版 macOS 风格侧边栏（NavigationSplitView 左栏）。
 *
 * 只负责导航与项目选择；流程/会话/设置内容仍由现有面板渲染。
 * 项目列表直接来自 /state，切项目走同一 /switch-repo，不新增第二套状态。
 */
import { useState } from 'react'
import { h } from './i18n.mjs'
import { API } from '../shared/api.mjs'
import { T, api, errorText, statusText, styles } from './common.mjs'
import { askConfirm } from './confirm.mjs'

const S = {
  width: 'var(--devhub-sidebar-width, 248px)',
  bg: 'var(--devhub-sidebar, rgba(246,246,248,.78))',
  border: 'var(--devhub-sidebar-border, rgba(60,60,67,.10))',
  text: T.text2,
  muted: T.text4,
  active: 'var(--devhub-sidebar-active, rgba(10,132,255,.14))',
  activeSoft: 'rgba(10, 132, 255, .06)',
  activeText: T.brand,
  font: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif',
}

// 按工作顺序排序：需求是创建新工作的起点；工作流是日常落点；
// 会话只在需要接管运行中会话时打开；设置是低频配置，放最后。
const NAV = [
  { id: 'clarify', label: '需求', icon: 'spark' },
  { id: 'flows', label: '工作流', icon: 'list' },
  { id: 'sessions', label: '会话', icon: 'bubble' },
  { id: 'settings', label: '设置', icon: 'gear' },
]

function NavIcon({ kind }) {
  const p = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
  if (kind === 'list') return h('svg', p, h('path', { d: 'M8 6h12M8 12h12M8 18h12' }), h('path', { d: 'M4 6h.01M4 12h.01M4 18h.01' }))
  if (kind === 'bubble') return h('svg', p, h('path', { d: 'M20 11.5a7.5 7.5 0 0 1-8 7.5H7l-3 3v-4.2A7.5 7.5 0 1 1 20 11.5Z' }))
  if (kind === 'spark') return h('svg', p, h('path', { d: 'm12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z' }))
  return h('svg', p,
    h('path', { d: 'M4 7h8M17 7h3M4 17h3M12 17h8' }),
    h('circle', { cx: 14.5, cy: 7, r: 2 }),
    h('circle', { cx: 9, cy: 17, r: 2 }))
}

function NavRow({ item, active, badge, onClick }) {
  return h('button', {
    type: 'button',
    onClick,
    style: {
      width: '100%', height: 34, padding: '0 10px', border: 'none', borderRadius: 9,
      background: active ? S.active : 'transparent', color: active ? S.activeText : S.text,
      display: 'flex', alignItems: 'center', gap: 9, font: `${active ? 600 : 500} 13px ${S.font}`,
      cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit',
    },
  },
    h('span', { style: { display: 'inline-flex', width: 18, color: active ? S.activeText : S.muted } }, h(NavIcon, { kind: item.icon })),
    h('span', { style: { flex: '1 1 auto' } }, item.label),
    badge ? h('span', { style: { minWidth: 18, height: 18, padding: '0 5px', borderRadius: 9, background: active ? 'rgba(10,132,255,.22)' : 'rgba(60,60,67,.10)', color: active ? S.activeText : S.muted, font: `600 10px ${S.font}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' } }, String(badge)) : null,
  )
}

function ChildRow({ item, active, badge, badgeTitle, onClick }) {
  return h('button', {
    type: 'button', onClick,
    'aria-current': active ? 'page' : undefined,
    ...(badge && badgeTitle ? { title: badgeTitle } : {}),
    style: {
      width: '100%', height: 32, padding: '0 10px', border: 'none', borderRadius: 8,
      background: active ? S.active : 'transparent', color: active ? S.activeText : S.text,
      display: 'flex', alignItems: 'center', gap: 8, font: `${active ? 600 : 500} 12px ${S.font}`,
      cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit',
    },
  },
    h('span', { style: { display: 'inline-flex', width: 16, color: active ? S.activeText : S.muted } }, h(NavIcon, { kind: item.icon })),
    h('span', { style: { flex: '1 1 auto' } }, item.label),
    badge ? h('span', { style: { minWidth: 18, height: 17, padding: '0 5px', borderRadius: 8, background: active ? 'rgba(10,132,255,.22)' : 'rgba(60,60,67,.10)', color: active ? S.activeText : S.muted, font: `600 10px ${S.font}`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' } }, String(badge)) : null,
  )
}

function FlowNavRow({ flow, active, onClick }) {
  const status = String(flow?.status ?? '')
  const dot = status === 'done' ? T.ok
    : status === 'blocked' ? T.danger
      : ['developing', 'reviewing', 'verifying'].includes(status) ? T.brand
        : T.warnText
  const title = String(flow?.title ?? flow?.id ?? '未命名流程')
  return h('button', {
    type: 'button', onClick,
    'aria-current': active ? 'page' : undefined,
    title: `${title}${status ? ` · ${statusText(status)}` : ''}`,
    style: {
      width: '100%', minHeight: 26, padding: '3px 8px', border: 'none', borderRadius: 6,
      background: active ? S.active : 'transparent', color: active ? S.activeText : T.text2,
      display: 'flex', alignItems: 'center', gap: 7, textAlign: 'left',
      font: `${active ? 500 : 400} 11.5px ${S.font}`, cursor: 'pointer', fontFamily: 'inherit',
    },
  },
    h('span', { style: { width: 6, height: 6, flex: '0 0 6px', borderRadius: 999, background: dot } }),
    h('span', { style: { minWidth: 0, flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, title),
  )
}

function projectRows(state) {
  const rows = []
  for (const workspace of state?.workspaces ?? []) {
    rows.push({
      kind: 'workspace', id: workspace.id, name: workspace.name, sub: `${(workspace.repos ?? []).length} 个成员库`,
      active: Boolean(state?.workspace && workspace.id === state.workspace.id),
    })
  }
  const cards = state?.profile?.repoCards ?? (state?.profile?.repos ?? []).map((path) => ({ path }))
  for (const card of cards) {
    const path = String(card?.path ?? card ?? '')
    if (!path) continue
    const name = card?.name || path.split(/[\\/]/).filter(Boolean).pop() || path
    rows.push({ kind: 'repo', id: path, name, sub: card?.branch ? `${card.branch}${card.head ? `@${String(card.head).slice(0, 7)}` : ''}` : '本机项目', active: path === state?.repo?.path })
  }
  return rows
}

export function StandaloneSidebar({ state, tab, onTab, onSelectTarget, onNewProject, onManageProjects, switching = false, counts = {}, activeFlowId = null, onOpenFlow = null }) {
  const [flowsExpanded, setFlowsExpanded] = useState(false)
  const rows = projectRows(state)
  return h('aside', {
    className: 'devhub-sidebar',
    style: {
      width: S.width, flex: `0 0 ${S.width}`, height: '100%', boxSizing: 'border-box',
      display: 'flex', flexDirection: 'column', gap: 6, padding: '14px 10px',
      background: S.bg, borderRight: `1px solid ${S.border}`,
      backdropFilter: 'blur(30px) saturate(180%)', WebkitBackdropFilter: 'blur(30px) saturate(180%)',
      fontFamily: S.font, overflow: 'hidden',
    },
  },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 9, padding: '0 8px 10px' } },
      h('span', { style: { width: 28, height: 28, borderRadius: 8, background: 'linear-gradient(145deg, #0a84ff, #5e5ce6)', display: 'grid', placeItems: 'center', color: '#fff' } },
        h('svg', { width: 20, height: 20, viewBox: '0 0 40 40', fill: 'none', stroke: '#fff', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
          h('path', { d: 'M10 12l8 8-8 8M19 12l8 8-8 8' }))),
      h('div', { style: { display: 'flex', flexDirection: 'column' } },
        h('span', { style: { font: `650 13px ${S.font}`, color: T.text } }, 'DevHub'),
        h('span', { style: { font: `400 10px ${S.font}`, color: S.muted } }, '开发工作站'),
      ),
    ),
    h('div', { style: { padding: '10px 10px 5px', font: `600 10px ${S.font}`, color: S.muted, letterSpacing: '.06em', textTransform: 'uppercase' } }, '项目'),
    h('div', { style: { flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 2 } },
      rows.length ? rows.map((row) => h('div', { key: `${row.kind}:${row.id}` },
        h('button', {
          type: 'button',
          disabled: switching,
          onClick: () => onSelectTarget(row),
          style: {
            width: '100%', minHeight: 38, padding: '5px 9px', border: 'none', borderRadius: 9,
            background: row.active ? S.activeSoft : 'transparent', color: T.text,
            display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left', cursor: switching ? 'wait' : 'pointer', fontFamily: 'inherit',
          },
        },
          h('span', { style: { width: 18, height: 18, borderRadius: 5, background: row.active ? 'rgba(10,132,255,.18)' : 'rgba(60,60,67,.08)', display: 'grid', placeItems: 'center', fontSize: 10, color: row.active ? S.activeText : S.muted } }, row.kind === 'workspace' ? '▣' : '◈'),
          h('span', { style: { minWidth: 0, flex: '1 1 auto', display: 'flex', flexDirection: 'column' } },
            h('span', { style: { font: `${row.active ? 600 : 500} 12px ${S.font}`, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.name),
            h('span', { style: { font: `400 10px ${S.font}`, color: row.active ? 'rgba(10,132,255,.8)' : S.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.sub),
          ),
          row.active ? h('span', { style: { color: S.activeText, fontSize: 12 } }, '✓') : h('span', { style: { color: S.muted, fontSize: 11 } }, '›'),
        ),
        row.active ? h('div', { style: { margin: '2px 0 6px 20px', paddingLeft: 10, borderLeft: `2px solid rgba(10,132,255,.16)`, display: 'flex', flexDirection: 'column', gap: 2 } },
          NAV.map((item) => {
            const badge = item.id === 'flows' ? counts.flows : item.id === 'sessions' ? counts.sessions : null
            const badgeTitle = badge
              ? (item.id === 'flows'
                ? `${badge} 个进行中/待处理的工作流`
                : `${badge} 个运行中的会话`)
              : null
            const flows = item.id === 'flows' ? (state?.items ?? []).filter((flow) => flow?.id) : []
            const shownFlows = flowsExpanded ? flows : flows.slice(0, 8)
            const childActive = tab === item.id && !(item.id === 'flows' && activeFlowId)
            return h('div', { key: item.id },
              h(ChildRow, {
                item, active: childActive,
                badge, badgeTitle,
                onClick: () => onTab(item.id),
              }),
              shownFlows.length
                ? h('div', {
                  style: {
                    margin: '1px 0 4px 20px',
                    paddingLeft: 9,
                    borderLeft: `1px solid ${S.border}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 1,
                  },
                },
                  shownFlows.map((flow) => h(FlowNavRow, {
                    key: flow.id,
                    flow,
                    active: tab === 'flows' && activeFlowId === flow.id,
                    onClick: () => onOpenFlow?.(flow.id),
                  })),
                  flows.length > 8
                    ? h('button', {
                      type: 'button',
                      title: flowsExpanded ? '收起' : `展开剩余 ${flows.length - 8} 个工作流`,
                      onClick: () => setFlowsExpanded((value) => !value),
                      style: { height: 24, padding: '2px 8px', border: 'none', borderRadius: 6, background: 'transparent', color: S.muted, font: `400 11px ${S.font}`, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' },
                    }, flowsExpanded ? '收起' : `+${flows.length - 8}`)
                    : null,
                )
                : null,
            )
          })) : null,
      )) : h('div', { style: { padding: '8px 10px', font: `400 11px ${S.font}`, color: S.muted } }, '还没有项目'),
    ),
    h('div', { style: { display: 'flex', gap: 6, margin: '4px 6px 0' } },
      h('button', {
        type: 'button', onClick: onManageProjects,
        style: { flex: '1 1 0', height: 32, border: `1px solid ${T.borderSoft}`, borderRadius: 9, background: T.surface, color: T.text2, font: `500 12px ${S.font}`, cursor: 'pointer', fontFamily: 'inherit' },
      }, '管理项目'),
      h('button', {
        type: 'button', onClick: onNewProject,
        style: { flex: '1 1 0', height: 32, border: `1px solid ${T.brandBorder}`, borderRadius: 9, background: T.brandSoft, color: T.brand, font: `500 12px ${S.font}`, cursor: 'pointer', fontFamily: 'inherit' },
      }, '+ 添加项目'),
    ),
  )
}

export function StandaloneProjectModal({ state, onDone, onClose }) {
  const [mode, setMode] = useState('repo')
  const [repoPath, setRepoPath] = useState('')
  const [name, setName] = useState('')
  const [workspaceName, setWorkspaceName] = useState('')
  const [workspacePaths, setWorkspacePaths] = useState('')
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState('')
  const cards = (state?.profile?.repoCards ?? (state?.profile?.repos ?? []).map((path) => ({ path })))
    .filter((card) => card?.path && card.exists !== false)

  async function pickFolder() {
    setPicking(true); setError('')
    try {
      const body = await api(API.pickDirectory, { method: 'POST', body: '{}' })
      if (body?.canceled || !body?.path) return
      if (mode === 'repo') setRepoPath(body.path)
      else setWorkspacePaths((current) => [...splitPaths(current), body.path].filter((path, index, all) => all.indexOf(path) === index).join('\n'))
    } catch (err) { setError(errorText(err)) } finally { setPicking(false) }
  }

  function splitPaths(value = workspacePaths) {
    return String(value).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  }
  function toggleCard(path) {
    const current = splitPaths()
    const next = current.includes(path) ? current.filter((entry) => entry !== path) : [...current, path]
    setWorkspacePaths(next.join('\n'))
  }

  async function submit(event) {
    event.preventDefault()
    if (mode === 'repo') {
      if (!repoPath.trim()) { setError('请填写项目路径'); return }
      if (!name.trim()) { setError('请填写你的名字/成员标识'); return }
    } else {
      if (!workspaceName.trim()) { setError('请填写多库项目名称'); return }
      if (splitPaths().length < 2) { setError('多库项目至少需要 2 个不同的代码库'); return }
    }
    setBusy(true); setError('')
    try {
      const next = mode === 'repo'
        ? await api(API.setup, { method: 'POST', body: JSON.stringify({ repoPath: repoPath.trim(), name: name.trim() }) })
        : (await api(API.workspaces, { method: 'POST', body: JSON.stringify({ name: workspaceName.trim(), repos: splitPaths() }) })?.state
          ?? await api(API.state))
      onDone(next)
    } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }

  const inputStyle = { ...styles.input, height: 40, borderRadius: 11, background: 'var(--devhub-sidebar-input, rgba(255,255,255,.8))' }
  return h('div', { role: 'dialog', 'aria-modal': 'true', style: { position: 'fixed', inset: 0, zIndex: 5000, display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,.28)', backdropFilter: 'blur(8px)' } },
    h('div', { style: { width: 'min(600px, 94vw)', borderRadius: 20, background: T.surface, boxShadow: T.shadowModal, padding: 24, fontFamily: S.font } },
      h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
        h('div', { style: { font: `650 20px ${S.font}`, color: T.text, letterSpacing: '-.02em' } }, '添加项目'),
        h('div', { style: { display: 'flex', gap: 4, padding: 3, borderRadius: 10, background: T.surface2 } },
          [['repo', '单库项目'], ['workspace', '多库项目']].map(([id, label]) => h('button', {
            key: id, type: 'button', onClick: () => { setMode(id); setError('') },
            style: { height: 28, padding: '0 12px', border: 'none', borderRadius: 8, background: mode === id ? T.brand : 'transparent', color: mode === id ? '#fff' : T.text2, font: `500 12px ${S.font}`, cursor: 'pointer', fontFamily: 'inherit' },
          }, label)),
        ),
      ),
      h('div', { style: { marginTop: 6, font: `400 12px ${S.font}`, color: S.muted } }, mode === 'repo'
        ? '添加一个本机 Git 仓库；DevHub 会探测环境并写 .dev-hub。'
        : '把 2 个以上代码库组合成一个多库项目；成员库平权，台账写本机独立目录。'),
      h('form', { onSubmit: submit, style: { marginTop: 18, display: 'flex', flexDirection: 'column', gap: 10 } },
        mode === 'repo'
          ? h('div', { style: { display: 'flex', gap: 8 } },
            h('input', { autoFocus: true, value: repoPath, placeholder: '/Users/you/Projects/repo', onChange: (e) => setRepoPath(e.target.value), style: { ...inputStyle, flex: '1 1 auto' } }),
            h('button', { type: 'button', disabled: picking, onClick: pickFolder, style: { flex: '0 0 auto', height: 40, minWidth: 96, padding: '0 14px', border: `1px solid ${T.border}`, borderRadius: 10, background: T.surface, color: T.text2, cursor: picking ? 'wait' : 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' } }, picking ? '选择中…' : '选择文件夹'),
          )
          : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
            h('input', { autoFocus: true, value: workspaceName, placeholder: '多库项目名称，例如：go-admin', onChange: (e) => setWorkspaceName(e.target.value), style: inputStyle }),
            h('textarea', { value: workspacePaths, placeholder: '一行一个代码库绝对路径；至少 2 个', onChange: (e) => setWorkspacePaths(e.target.value), style: { ...styles.textarea, minHeight: 96, borderRadius: 11, fontFamily: 'inherit' } }),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('button', { type: 'button', disabled: picking, onClick: pickFolder, style: { flex: '0 0 auto', height: 32, minWidth: 104, padding: '0 12px', border: `1px solid ${T.border}`, borderRadius: 9, background: T.surface, color: T.text2, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' } }, picking ? '选择中…' : '+ 选择文件夹'),
              cards.length ? h('span', { style: { font: `400 11px ${S.font}`, color: S.muted } }, '或从已登记项目添加：') : null,
              cards.slice(0, 8).map((card) => h('button', {
                key: card.path, type: 'button', title: card.path,
                onClick: () => toggleCard(card.path),
                style: { height: 28, padding: '0 9px', border: `1px solid ${splitPaths().includes(card.path) ? T.brandBorder : T.border}`, borderRadius: 999, background: splitPaths().includes(card.path) ? T.brandSoft : T.surface, color: splitPaths().includes(card.path) ? T.brand : T.text2, fontSize: 11, cursor: 'pointer', fontFamily: 'inherit' },
              }, card.name || card.path.split(/[\\/]/).filter(Boolean).pop() || card.path)),
            ),
          ),
        mode === 'repo'
          ? h('input', { value: name, placeholder: '你的名字 / 成员标识', onChange: (e) => setName(e.target.value), style: { ...inputStyle, height: 38 } })
          : h('div', { style: { font: `400 11px ${S.font}`, color: S.muted } }, '成员标识沿用当前本机 profile，不再为每个成员单独填写。'),
        error ? h('div', { style: { color: T.danger, fontSize: 12 } }, error) : null,
        h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 } },
          h('button', { type: 'button', onClick: onClose, style: { height: 34, padding: '0 14px', border: `1px solid ${T.border}`, borderRadius: 9, background: T.surface, color: T.text2, cursor: 'pointer', fontFamily: 'inherit' } }, '取消'),
          h('button', { type: 'submit', disabled: busy, style: { height: 34, padding: '0 16px', border: 'none', borderRadius: 9, background: T.brand, color: '#fff', fontWeight: 600, cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit' } }, busy ? '添加中…' : (mode === 'repo' ? '添加项目' : '创建多库项目')),
        ),
      ),
    ),
  )
}

/** 统一的项目管理菜单：编辑/移除多库项目、移除单库登记；只改本机 profile，不动磁盘。 */
export function StandaloneProjectManager({ state, onDone, onClose }) {
  const [editing, setEditing] = useState(null)
  const [name, setName] = useState('')
  const [paths, setPaths] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const workspaces = state?.workspaces ?? []
  const cards = state?.profile?.repoCards ?? (state?.profile?.repos ?? []).map((path) => ({ path }))
  const activeWorkspace = state?.workspace?.id ?? null

  function startEdit(workspace) {
    setEditing(workspace)
    setName(workspace.name ?? '')
    setPaths((workspace.repos ?? []).join('\n'))
    setError('')
  }
  async function saveEdit(event) {
    event.preventDefault()
    if (!name.trim()) { setError('请填写多库项目名称'); return }
    const repos = paths.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    if (repos.length < 2) { setError('多库项目至少需要 2 个不同的代码库'); return }
    setBusy(true); setError('')
    try {
      const body = await api(API.workspaces, { method: 'POST', body: JSON.stringify({ action: 'update', id: editing.id, name: name.trim(), repos }) })
      onDone(body?.state ?? await api(API.state))
    } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  async function removeWorkspace(workspace) {
    if (!(await askConfirm({ title: '移除多库项目', tone: 'danger', message: `从本机移除「${workspace.name}」？只删分组登记，不动成员库代码与流程台账。` }))) return
    setBusy(true); setError('')
    try {
      const body = await api(API.workspaces, { method: 'POST', body: JSON.stringify({ action: 'remove', id: workspace.id }) })
      onDone(body?.state ?? await api(API.state))
    } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  async function removeRepo(card) {
    const title = card.name || String(card.path ?? '').split(/[\\/]/).filter(Boolean).pop() || card.path
    if (!(await askConfirm({ title: '移除项目', tone: 'danger', message: `从本机列表移除「${title}」？只删登记，不动磁盘与流程台账。` }))) return
    setBusy(true); setError('')
    try {
      const body = await api(API.removeRepo, { method: 'POST', body: JSON.stringify({ repoPath: card.path }) })
      onDone(body?.state ?? await api(API.state))
    } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }

  const inputStyle = { ...styles.input, height: 38, borderRadius: 10 }
  return h('div', { role: 'dialog', 'aria-modal': 'true', style: { position: 'fixed', inset: 0, zIndex: 5000, display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,.28)', backdropFilter: 'blur(8px)' } },
    h('div', { style: { width: 'min(620px, 94vw)', maxHeight: '82vh', overflow: 'auto', borderRadius: 20, background: T.surface, boxShadow: T.shadowModal, padding: 24, fontFamily: S.font } },
      h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
        h('div', { style: { font: `650 20px ${S.font}`, color: T.text, letterSpacing: '-.02em' } }, editing ? '编辑多库项目' : '项目管理'),
        h('button', { type: 'button', onClick: onClose, style: { height: 30, padding: '0 12px', border: `1px solid ${T.border}`, borderRadius: 8, background: T.surface, color: T.text2, cursor: 'pointer', fontFamily: 'inherit' } }, editing ? '返回列表' : '关闭'),
      ),
      editing
        ? h('form', { onSubmit: saveEdit, style: { marginTop: 16, display: 'flex', flexDirection: 'column', gap: 10 } },
          h('input', { autoFocus: true, value: name, placeholder: '多库项目名称', onChange: (e) => setName(e.target.value), style: inputStyle }),
          h('textarea', { value: paths, onChange: (e) => setPaths(e.target.value), placeholder: '一行一个成员库绝对路径；至少 2 个', style: { ...styles.textarea, minHeight: 130, borderRadius: 10, fontFamily: 'inherit' } }),
          error ? h('div', { style: { color: T.danger, fontSize: 12 } }, error) : null,
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 } },
            h('button', { type: 'button', onClick: () => setEditing(null), style: { height: 32, padding: '0 12px', border: `1px solid ${T.border}`, borderRadius: 8, background: T.surface, color: T.text2, cursor: 'pointer', fontFamily: 'inherit' } }, '取消'),
            h('button', { type: 'submit', disabled: busy, style: { height: 32, padding: '0 14px', border: 'none', borderRadius: 8, background: T.brand, color: '#fff', fontWeight: 600, cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit' } }, busy ? '保存中…' : '保存成员'),
          ),
        )
        : h('div', { style: { marginTop: 14, display: 'flex', flexDirection: 'column', gap: 14 } },
          h('div', { style: { font: `600 11px ${S.font}`, color: S.muted, textTransform: 'uppercase', letterSpacing: '.06em' } }, '多库项目'),
          workspaces.length ? workspaces.map((workspace) => h('div', { key: workspace.id, style: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 12, background: T.surface2 } },
            h('span', { style: { width: 22, height: 22, borderRadius: 6, background: T.brandSoft, color: T.brand, display: 'grid', placeItems: 'center', fontSize: 11 } }, '▣'),
            h('div', { style: { minWidth: 0, flex: '1 1 auto' } },
              h('div', { style: { font: `600 13px ${S.font}`, color: T.text } }, workspace.name),
              h('div', { style: { font: `400 11px ${S.font}`, color: S.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, `${(workspace.repos ?? []).length} 个成员库 · ${workspace.id === activeWorkspace ? '当前项目' : '点击切换'}`),
            ),
            h('button', { type: 'button', onClick: () => startEdit(workspace), style: { height: 28, padding: '0 10px', border: `1px solid ${T.border}`, borderRadius: 7, background: T.surface, color: T.text2, cursor: 'pointer', fontFamily: 'inherit', fontSize: 11 } }, '编辑'),
            h('button', { type: 'button', disabled: busy, onClick: () => removeWorkspace(workspace), style: { height: 28, padding: '0 10px', border: `1px solid ${T.danger}`, borderRadius: 7, background: T.surface, color: T.danger, cursor: 'pointer', fontFamily: 'inherit', fontSize: 11 } }, '移除'),
          )) : h('div', { style: { font: `400 12px ${S.font}`, color: S.muted } }, '还没有多库项目'),
          h('div', { style: { font: `600 11px ${S.font}`, color: S.muted, textTransform: 'uppercase', letterSpacing: '.06em', marginTop: 4 } }, '单库项目'),
          cards.length ? cards.map((card) => h('div', { key: card.path, style: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 10, background: T.surface2 } },
            h('span', { style: { color: S.muted, fontSize: 12 } }, '◈'),
            h('div', { style: { minWidth: 0, flex: '1 1 auto' } },
              h('div', { style: { font: `500 12px ${S.font}`, color: T.text } }, card.name || card.path.split(/[\\/]/).filter(Boolean).pop() || card.path),
              h('div', { style: { font: `400 10px ${S.font}`, color: S.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, card.path),
            ),
            h('button', { type: 'button', disabled: busy, onClick: () => removeRepo(card), style: { height: 26, padding: '0 9px', border: `1px solid ${T.danger}`, borderRadius: 7, background: T.surface, color: T.danger, cursor: 'pointer', fontFamily: 'inherit', fontSize: 11 } }, '移除'),
          )) : h('div', { style: { font: `400 12px ${S.font}`, color: S.muted } }, '还没有单库项目'),
          error ? h('div', { style: { color: T.danger, fontSize: 12 } }, error) : null,
        ),
    ),
  )
}
