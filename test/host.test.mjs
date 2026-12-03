import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

const home = await mkdtemp(join(tmpdir(), 'devhub-home-'))
process.env.DEVHUB_HOME = home
const { apply } = await import('../src/index.mjs')
const { API } = await import('../src/shared/api.mjs')

async function tempRepo() {
  const dir = await mkdtemp(join(tmpdir(), 'devhub-repo-'))
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
  await writeFile(join(dir, 'README.md'), '# demo\n', 'utf8')
  execFileSync('git', ['add', '.'], { cwd: dir })
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir })
  return dir
}

function fakeContext(repo, { withReviewAgents = false, reviewerOutput = null } = {}) {
  const routes = new Map()
  const tools = new Map()
  // 独立评审用：模拟 dsh 的 agents/subagents，让派发走真实的 runAgentJson 装配路径
  const reviewLabels = []
  const reviewerResult = (spec) => {
    if (typeof reviewerOutput === 'function') return reviewerOutput(spec)
    return {
      verdict: 'pass',
      summary: '通过：验收标准都有对应实现与测试',
      findings: [],
      direction: '',
      evidence: ['README.md'],
      confidence: 'high',
    }
  }
  const ctx = {
    webServer: {
      register(route) { routes.set(route.path, route); return () => {} },
    },
    sessions: {
      get(id) { return { header: { cwd: repo, id } } },
    },
    get(name) {
      if (name === 'tools') return { register(tool) { tools.set(tool.name, tool); return () => {} } }
      if (name === 'systemPrompt') return null
      if (!withReviewAgents) return undefined
      if (name === 'agents') {
        return {
          async create({ sessionId }) {
            return { agent: { id: sessionId }, async dispose() {} }
          },
        }
      }
      if (name === 'subagents') {
        return {
          list: () => ['spawn'],
          getProvider: () => ({ capabilities: { agentPreset: false } }),
          async startActivation(spec) {
            reviewLabels.push(spec.label)
            const output = reviewerResult(spec)
            if (output instanceof Error) throw output
            return { async dispose() {}, result: Promise.resolve({ stopReason: 'completed', structured: output }) }
          },
        }
      }
      return undefined
    },
    effect(fn) { fn(); return () => {} },
  }
  return { ctx, routes, tools, reviewLabels }
}

function fakeResponse() {
  const res = {
    status: 0,
    headers: {},
    body: '',
    writeHead(status, headers) { this.status = status; this.headers = headers ?? {} },
    end(body) { this.body = String(body ?? '') },
  }
  return res
}

async function call(routes, path, { method = 'GET', body, sessionId, queryParams } = {}) {
  const params = new URLSearchParams()
  if (sessionId) params.set('sessionId', sessionId)
  for (const [key, value] of Object.entries(queryParams ?? {})) params.set(key, String(value))
  const suffix = params.size ? '?' + params.toString() : ''
  const url = path + suffix
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.url = url
  req.socket = { remoteAddress: '127.0.0.1' }
  const res = fakeResponse()
  const route = routes.get(path)
  assert.ok(route, `route missing: ${path}`)
  await route.handler(req, res)
  return { status: res.status, body: JSON.parse(res.body) }
}

test('前端仓库初始化：按 package scripts 与 pnpm 生成命令，不写死 npm/mvn', async () => {
  const repo = await tempRepo()
  await writeFile(join(repo, 'package.json'), JSON.stringify({
    name: 'web',
    packageManager: 'pnpm@9.0.0',
    scripts: {
      dev: 'vite',
      build: 'vite build',
      test: 'vitest run',
      lint: 'eslint .',
      typecheck: 'tsc --noEmit',
      'test:e2e': 'playwright test',
    },
    dependencies: { react: '^18.2.0', 'react-dom': '^18.2.0' },
  }, null, 2), 'utf8')
  await writeFile(join(repo, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n', 'utf8')
  const { ctx, routes } = fakeContext(repo)
  try {
    apply(ctx)
    const setup = await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    assert.equal(setup.status, 200, JSON.stringify(setup.body))
    const commands = setup.body.project?.context?.commands ?? {}
    assert.equal(commands.install, 'pnpm install')
    assert.equal(commands.build, 'pnpm run build')
    assert.equal(commands.localTest, 'pnpm test', '本地测试走仓库 test script，而不是硬编码 npm test')
    assert.equal(commands.compile, 'pnpm run typecheck')
    assert.equal(commands.gate, 'pnpm run lint && pnpm run typecheck')
    assert.equal(commands.environmentTest, 'pnpm run test:e2e', '前端 e2e 脚本自动成为环境验证命令')
    assert.equal(setup.body.conventions?.frontend, true)
    assert.equal(setup.body.conventions?.language, 'node')
    assert.equal(setup.body.conventions?.build, 'pnpm')
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('Java 根 + web/ 前端子项目：初始化命令同时覆盖根与前端，不静默漏掉 web', async () => {
  const repo = await tempRepo()
  await writeFile(join(repo, 'pom.xml'), '<project/>\n', 'utf8')
  await mkdir(join(repo, 'scripts'), { recursive: true })
  await writeFile(join(repo, 'scripts/check.sh'), '#!/bin/sh\nexit 0\n', 'utf8')
  await mkdir(join(repo, 'web'), { recursive: true })
  await writeFile(join(repo, 'web/package.json'), JSON.stringify({
    name: 'web',
    scripts: { build: 'vite build', test: 'vitest run', lint: 'eslint .', typecheck: 'tsc --noEmit', 'test:e2e': 'playwright test' },
    dependencies: { react: '^18.2.0' },
  }, null, 2), 'utf8')
  await writeFile(join(repo, 'web/pnpm-lock.yaml'), 'lockfileVersion: 9\n', 'utf8')
  const { ctx, routes } = fakeContext(repo)
  try {
    apply(ctx)
    const setup = await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    assert.equal(setup.status, 200, JSON.stringify(setup.body))
    const commands = setup.body.project?.context?.commands ?? {}
    assert.match(commands.localTest, /mvn -o clean test/)
    assert.match(commands.localTest, /pnpm --dir web run test/)
    assert.match(commands.gate, /sh scripts\/check\.sh --full/)
    assert.match(commands.gate, /pnpm --dir web run lint/)
    assert.match(commands.gate, /pnpm --dir web run typecheck/)
    assert.equal(commands.environmentTest, 'pnpm --dir web run test:e2e')
    assert.equal(setup.body.conventions?.frontend, true)
    assert.ok(setup.body.conventions?.frontendProjects?.some((entry) => entry.path === 'web'), '画像里要能看到前端子项目')
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('host setup, item ledger, context and start route', async () => {
  const repo = await tempRepo()
  const { ctx, routes, tools, reviewLabels } = fakeContext(repo, { withReviewAgents: true })
  try {
    apply(ctx)
    const before = await call(routes, API.state, { sessionId: 's1' })
    assert.equal(before.body.needsSetup, true)
    assert.equal(before.body.suggestedRepoPath, repo)

    const setup = await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    assert.equal(setup.status, 200)
    assert.equal(setup.body.needsSetup, false)
    assert.equal(setup.body.profile.member, '张三')
    assert.ok(setup.body.env.os)

    const created = await call(routes, API.items, {
      method: 'POST',
      body: { title: 'Gerrit source', goal: 'support gerrit', acceptance: ['gate passes'], tasks: [{ text: 'provider', done: true }], workflow: {
        rootProblem: 'legacy source cannot be reused',
        questions: [
          { id: 'q1', question: 'root?', answer: 'legacy' },
          { id: 'q2', question: 'who?', answer: 'pipeline team' },
          { id: 'q3', question: 'scope?', answer: 'gerrit only' },
        ],
        techDoc: { decision: 'none' },
        plan: { summary: 'write provider', steps: ['provider', 'tests'], estimate: { size: 'M', days: 2, confidence: 'medium' } },
      } },
    })
    assert.equal(created.body.item.id, 'gerrit-source')

    const start = await call(routes, API.start, { method: 'POST', body: { id: 'gerrit-source' } })
    assert.equal(start.status, 200)
    assert.match(start.body.context.prompt, /Gerrit source/)
    assert.match(start.body.context.prompt, /张三/)
    assert.ok(start.body.context.contextHash)
    assert.ok(start.body.item.baseline.commit)

    const raw = JSON.parse(await readFile(join(repo, '.dev-hub/items/gerrit-source.json'), 'utf8'))
    assert.equal(raw.status, 'developing')

    // 防御性回归：只传 id 的部分 POST 不能把已有台账覆盖成「未命名/planned」
    const partial = await call(routes, API.items, { method: 'POST', body: { id: 'gerrit-source' } })
    assert.equal(partial.status, 400)
    assert.match(partial.body.error, /完整 item/)
    const unchanged = await call(routes, API.item, { queryParams: { id: 'gerrit-source' } })
    assert.equal(unchanged.body.item.title, 'Gerrit source')
    assert.equal(unchanged.body.item.tasks.length, 1)

    const contextTool = tools.get('devhub_context')
    assert.ok(contextTool)
    const toolResult = await contextTool.execute({ id: 'gerrit-source' }, { agent: { session: { header: { cwd: repo } } } })
    assert.match(toolResult.prompt, /support gerrit/)

    const doc = await call(routes, API.techdoc, { method: 'POST', body: { action: 'local', id: 'gerrit-source' } })
    assert.equal(doc.status, 200)
    assert.match(doc.body.item.workflow.techDoc.localPath, /^docs\/design\/gerrit-source\.md$/)
    assert.equal(doc.body.item.workflow.techDoc.provider, 'local')

    const localTest = await call(routes, API.test, {
      method: 'POST', body: { id: 'gerrit-source', phase: 'local', command: 'node -e "process.exit(0)"' },
    })
    assert.equal(localTest.body.item.workflow.tests.local.status, 'passed')
    // 自测通过只进入独立评审：评审是测试验证的门禁
    assert.equal(localTest.body.item.workflow.stage, 'review')

    // 没有评审结论时环境测试被挡住，并说明原因（不静默放行）
    const blockedEnv = await call(routes, API.test, {
      method: 'POST', body: { id: 'gerrit-source', phase: 'environment', command: 'node -e "process.exit(0)"' },
    })
    assert.equal(blockedEnv.status, 400)
    assert.match(blockedEnv.body.error, /独立评审/)

    // 派发 2 位审核员（模拟 dsh 会话）：各有独立 id 与会话，全部通过后进入测试验证
    const review = await call(routes, API.review, { method: 'POST', body: { id: 'gerrit-source', action: 'dispatch', count: 2 } })
    assert.equal(review.status, 200)
    assert.equal(review.body.review.status, 'passed')
    assert.equal(review.body.review.total, 2)
    assert.deepEqual(review.body.review.reviewers.map((entry) => entry.id), ['reviewer-1', 'reviewer-2'])
    assert.ok(review.body.review.reviewers.every((entry) => entry.sessionId), '每位审核员都要留审核会话 id')
    assert.equal(reviewLabels.length, 2)
    assert.equal(review.body.item.workflow.stage, 'verify')

    // 台账可读回评审结论（不是只存在内存里）
    const reread = await call(routes, API.item, { queryParams: { id: 'gerrit-source' } })
    assert.equal(reread.body.item.workflow.review.status, 'passed')
    assert.equal(reread.body.item.workflow.review.reviewers.length, 2)
    const reviewTool = tools.get('devhub_review')
    assert.ok(reviewTool, '应提供 devhub_review 工具')
    const toolReview = await reviewTool.execute({ id: 'gerrit-source', action: 'status' }, { agent: { session: { header: { cwd: repo } } } })
    assert.equal(toolReview.review.status, 'passed')

    const envTest = await call(routes, API.test, {
      method: 'POST', body: { id: 'gerrit-source', phase: 'environment', command: 'node -e "process.exit(0)"' },
    })
    assert.equal(envTest.body.item.workflow.tests.environment.status, 'passed')

    // 开发流程在独立 worktree：改动必须写在工作区里，主工作区的未提交改动不算
    const workRoot = start.body.workRoot
    assert.ok(workRoot && workRoot !== repo, 'git 开发流程应有独立工作区')
    await writeFile(join(workRoot, 'README.md'), '# demo changed\n', 'utf8')
    const changes = await call(routes, API.changes, { queryParams: { id: 'gerrit-source' } })
    assert.ok(changes.body.changes.some((change) => change.path === 'README.md'))

    // 没有 remote 时不能假装完成：明确报错
    const noRemote = await call(routes, API.submit, {
      method: 'POST', body: { id: 'gerrit-source', paths: ['README.md'], message: 'x' },
    })
    assert.equal(noRemote.status, 400)
    assert.match(noRemote.body.error, /没有配置 git remote/)

    // 配置一个真实的 bare 远端，走"新建分支 + push"
    const remote = await mkdtemp(join(tmpdir(), 'devhub-remote-'))
    execFileSync('git', ['init', '--bare', '-q'], { cwd: remote })
    execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: repo })
    const submit = await call(routes, API.submit, {
      method: 'POST',
      body: {
        // 台账在主工作区，独立工作区只提交代码；台账跨人交接走仓库自己的流程
        id: 'gerrit-source', paths: ['README.md'],
        message: 'test: submit gerrit source', branchMode: 'new', branchName: 'feature/gerrit-source',
      },
    })
    assert.equal(submit.status, 200, JSON.stringify(submit.body).slice(0, 300))
    assert.equal(submit.body.pushed, true)
    assert.equal(submit.body.branch, 'feature/gerrit-source')
    assert.equal(submit.body.item.workflow.stage, 'done')
    assert.ok(submit.body.commit)
    // 远端真的收到了这个分支（含 .dev-hub 台账）
    const lsRemote = execFileSync('git', ['ls-remote', '--heads', remote, 'feature/gerrit-source'], { cwd: repo }).toString()
    assert.match(lsRemote, /feature\/gerrit-source/)
    const remoteShow = execFileSync('git', ['--git-dir', remote, 'show', 'feature/gerrit-source:README.md'], { cwd: repo }).toString()
    assert.match(remoteShow, /demo changed/)
    await rm(remote, { recursive: true, force: true })
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('风险勾选：riskAcks 通过 API.items 落盘，删掉风险后孤儿勾选自动清掉', async () => {
  const repo = await tempRepo()
  const { ctx, routes } = fakeContext(repo)
  try {
    apply(ctx)
    await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    const created = await call(routes, API.items, {
      method: 'POST',
      body: {
        title: '风险勾选流程',
        goal: '勾选即已知晓',
        acceptance: ['可保存'],
        risks: ['依赖外部系统', '缺少回滚方案'],
        riskAcks: ['依赖外部系统'],
        workflow: {
          rootProblem: '风险没人确认',
          techDoc: { decision: 'none' },
          plan: { summary: '计划', steps: ['一步'], estimate: { size: 'S', days: 1 } },
        },
      },
    })
    const id = created.body.item.id

    const plain = await call(routes, API.item, { queryParams: { id } })
    assert.deepEqual(plain.body.item.riskAcks, ['依赖外部系统'])
    const raw = JSON.parse(await readFile(join(repo, `.dev-hub/items/${id}.json`), 'utf8'))
    assert.deepEqual(raw.riskAcks, ['依赖外部系统'], 'riskAcks 必须写进仓库台账')

    // 删掉一条风险再保存：对应勾选自动清掉，不留下孤儿状态
    const saved = await call(routes, API.items, {
      method: 'POST',
      body: { ...plain.body.item, risks: ['缺少回滚方案'] },
    })
    assert.deepEqual(saved.body.item.risks, ['缺少回滚方案'])
    assert.deepEqual(saved.body.item.riskAcks, [])
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('本机命令：只写本机 profile、不碰 project.json；测试优先用本机覆盖', async () => {
  const repo = await tempRepo()
  const { ctx, routes } = fakeContext(repo)
  try {
    apply(ctx)
    await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    const created = await call(routes, API.items, {
      method: 'POST',
      body: {
        title: '本机命令流程',
        goal: '本机部署方式复用',
        acceptance: ['能跑'],
        workflow: {
          rootProblem: '每人本机环境不同',
          techDoc: { decision: 'none' },
          plan: { summary: '计划', steps: ['一步'], estimate: { size: 'S', days: 1 } },
        },
      },
    })
    const id = created.body.item.id

    // 项目命令（共享）先落 project.json
    await call(routes, API.project, { method: 'POST', body: { commands: { localTest: 'false', environmentTest: 'false' } } })
    // 本机命令（只在本机）覆盖 localTest
    const saved = await call(routes, API.project, { method: 'POST', body: { localCommands: { localTest: 'true' } } })
    assert.deepEqual(saved.body.localCommands, { localTest: 'true' })
    assert.equal(saved.body.project.context.commands.localTest, 'false', '本机命令不能改写项目命令')

    const projectRaw = JSON.parse(await readFile(join(repo, '.dev-hub/project.json'), 'utf8'))
    assert.equal(projectRaw.context.commands.localTest, 'false')
    assert.equal(projectRaw.context.commands.localCommands, undefined, 'project.json 不得出现本机命令')

    const profileRaw = JSON.parse(await readFile(join(home, 'profile.json'), 'utf8'))
    const entry = Object.values(profileRaw.repos ?? {}).find((row) => row.localCommands)
    assert.deepEqual(entry?.localCommands, { localTest: 'true' }, '本机命令要写进本机 profile')

    const st = await call(routes, API.state)
    assert.deepEqual(st.body.localCommands, { localTest: 'true' })

    // 跑本机自测：应该用本机覆盖的 true，而不是项目命令 false
    const run = await call(routes, API.test, { method: 'POST', body: { id, phase: 'local' } })
    assert.equal(run.status, 200, JSON.stringify(run.body).slice(0, 300))
    assert.equal(run.body.item.workflow.tests.local.command, '（本机命令，见本机 profile）')
    assert.equal(run.body.commandSource, 'local')
    assert.equal(run.body.result.status, 'passed')
    assert.equal(run.body.item.workflow.tests.local.commandSource, 'local')
    // 台账（会提交）里不能出现本机命令原文
    const itemRaw = JSON.parse(await readFile(join(repo, `.dev-hub/items/${id}.json`), 'utf8'))
    assert.equal(itemRaw.workflow.tests.local.command, '（本机命令，见本机 profile）')
    assert.equal(itemRaw.workflow.tests.local.commandSource, 'local')
    assert.doesNotMatch(JSON.stringify(itemRaw.workflow.tests), /\"command\":\"true\"/)

    // 清空本机命令：回到项目命令
    const cleared = await call(routes, API.project, { method: 'POST', body: { localCommands: {} } })
    assert.deepEqual(cleared.body.localCommands, {})
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('devhub_update 自动绑定调用它的会话，避免「有进展但显示未开会话」', async () => {
  const repo = await tempRepo()
  const { ctx, routes, tools } = fakeContext(repo)
  try {
    apply(ctx)
    await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    const created = await call(routes, API.items, {
      method: 'POST',
      body: {
        title: '自动绑定流程',
        goal: '有进展就要有会话',
        acceptance: ['能更新'],
        workflow: {
          rootProblem: '台账被直接写入',
          techDoc: { decision: 'none' },
          plan: { summary: '计划', steps: ['一步'], estimate: { size: 'S', days: 1 } },
        },
      },
    })
    const id = created.body.item.id
    const update = tools.get('devhub_update')
    assert.ok(update, '应注册 devhub_update 工具')

    await update.execute(
      { id, taskText: '写测试', taskDone: true },
      { agent: { session: { header: { cwd: repo, id: 'session-auto-bind' } } } },
    )
    const plain = await call(routes, API.item, { queryParams: { id } })
    assert.equal(plain.body.item.session.id, 'session-auto-bind')
    assert.match(JSON.stringify(plain.body.item.history), /自动绑定更新流程的开发会话/)

    // 已绑定时不被后续更新的其他会话改绑
    await update.execute(
      { id, taskText: '写测试', taskDone: true },
      { agent: { session: { header: { cwd: repo, id: 'session-other' } } } },
    )
    const again = await call(routes, API.item, { queryParams: { id } })
    assert.equal(again.body.item.session.id, 'session-auto-bind')
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('项目记忆：devhub_memory 只写本机记忆，并注入 Context Pack', async () => {
  const repo = await tempRepo()
  const { ctx, routes, tools } = fakeContext(repo)
  try {
    apply(ctx)
    await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    const created = await call(routes, API.items, {
      method: 'POST',
      body: {
        title: '记忆注入流程',
        goal: '验证记忆进入上下文',
        acceptance: ['上下文包含记忆'],
        scope: ['src'],
        workflow: {
          rootProblem: '跨流程经验没地方放',
          entry: 'chat',
          techDoc: { decision: 'none' },
          plan: { summary: '计划', steps: ['一步'], estimate: { size: 'S', days: 1 } },
        },
      },
    })
    const id = created.body.item.id
    const memory = tools.get('devhub_memory')
    assert.ok(memory, '应注册 devhub_memory 工具')
    const exec = { agent: { session: { header: { cwd: repo, id: 'session-memory' } } } }

    const wrote = await memory.execute({
      action: 'write',
      text: 'Dockerfile 下载统一走 HttpFetcher，不新写 HTTP 客户端',
      kind: 'convention',
      tags: ['image-build'],
      pinned: true,
    }, exec)
    assert.equal(wrote.ok, true)
    assert.equal(wrote.duplicate, false)

    const searched = await memory.execute({ action: 'search', query: 'Dockerfile 下载' }, exec)
    assert.ok(searched.entries.some((entry) => entry.text.includes('HttpFetcher')))

    const started = await call(routes, API.start, { method: 'POST', body: { id } })
    assert.equal(started.status, 200, JSON.stringify(started.body).slice(0, 300))
    assert.match(started.body.context.prompt, /【项目记忆】/)
    assert.match(started.body.context.prompt, /HttpFetcher/)

    const forgot = await memory.execute({ action: 'forget', id: wrote.entry.id }, exec)
    assert.equal(forgot.removed, 1)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('host rejects non-loopback requests', async () => {
  const repo = await tempRepo()
  const { ctx, routes } = fakeContext(repo)
  try {
    apply(ctx)
    const req = Readable.from([])
    req.method = 'GET'
    req.url = API.state
    req.socket = { remoteAddress: '10.0.0.8' }
    const res = fakeResponse()
    await routes.get(API.state).handler(req, res)
    assert.equal(res.status, 403)
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('recon 显式 repoPath：切库后旧聊天不会拿 activeRepo 去扫错库', async () => {
  const repoA = await tempRepo()
  const repoB = await tempRepo()
  const { ctx, routes } = fakeContext(repoA)
  try {
    apply(ctx)
    await call(routes, API.setup, { method: 'POST', body: { repoPath: repoA, name: '张三' } })
    // 登记 B 后切回 A：模拟用户在开发站切换项目
    await call(routes, API.switchRepo, { method: 'POST', body: { repoPath: repoB, name: '张三', detect: false } })
    await call(routes, API.switchRepo, { method: 'POST', body: { repoPath: repoA, name: '张三', detect: false } })
    await mkdir(join(repoB, 'src'), { recursive: true })
    await writeFile(join(repoB, 'src/needle-report.mjs'), 'export const needleReport = true\n', 'utf8')

    const pinned = await call(routes, API.recon, {
      method: 'POST',
      body: { description: 'needle report 需要改一下', repoPath: repoB, engine: 'local' },
    })
    assert.equal(pinned.status, 200)
    assert.equal(await realpath(pinned.body.repoPath), await realpath(repoB))
    assert.ok((pinned.body.files ?? []).some((file) => file.path === 'src/needle-report.mjs'))
    // activeRepo 仍是 A；证明扫描用了请求里显式指定的 B
    const state = await call(routes, API.state)
    assert.ok(state.body.repo.path.endsWith(repoA.split('/').pop()))

    const denied = await call(routes, API.recon, {
      method: 'POST',
      body: { description: 'needle report 需要改一下', repoPath: join(repoB, 'not-registered'), engine: 'local' },
    })
    assert.equal(denied.status, 400)
    assert.match(denied.body.error, /未登记/)
  } finally {
    await rm(repoA, { recursive: true, force: true })
    await rm(repoB, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

async function createFlowForReview(repo, routes) {
  await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
  await call(routes, API.wizard, { method: 'POST', body: { action: 'bootstrap' } })
  await call(routes, API.wizard, {
    method: 'POST',
    body: { action: 'create', entry: 'chat', description: '给流程加独立评审', id: 'review-gate', scope: ['src'] },
  })
  await call(routes, API.session, { method: 'POST', body: { action: 'bind', id: 'review-gate', sessionId: 's-review' } })
  const local = await call(routes, API.test, {
    method: 'POST', body: { id: 'review-gate', phase: 'local', command: 'node -e "process.exit(0)"' },
  })
  assert.equal(local.body.item.workflow.stage, 'review')
}

test('独立评审：不通过退回开发并附纠偏意见；异常显式待处理；人工结论可追溯', async () => {
  // 场景 A：一位审核员不通过 → 流程回到开发，纠偏意见可追溯
  const repoA = await tempRepo()
  const a = fakeContext(repoA, {
    withReviewAgents: true,
    reviewerOutput: (spec) => (String(spec.label).includes('reviewer-1')
      ? {
          verdict: 'fail',
          summary: '方向偏了：只处理了 happy path',
          findings: [{ severity: 'major', summary: '少了回滚路径', detail: '提交失败时没有补偿动作', file: 'README.md' }],
          confidence: 'high',
        }
      : { verdict: 'pass', summary: '实现正确', findings: [], confidence: 'high' }),
  })
  try {
    apply(a.ctx)
    await createFlowForReview(repoA, a.routes)

    const failed = await call(a.routes, API.review, { method: 'POST', body: { id: 'review-gate', action: 'dispatch', count: 2 } })
    assert.equal(failed.status, 200)
    assert.equal(failed.body.ok, false, '评审不通过不是路由错误，但也不能返回 ok=true')
    assert.equal(failed.body.review.status, 'failed')
    assert.equal(failed.body.item.workflow.stage, 'develop', '评审不通过必须退回开发')
    const corrections = failed.body.review.corrections
    assert.equal(corrections.length, 1)
    assert.match(corrections[0].findings[0], /少了回滚路径/)
    const reread = await call(a.routes, API.item, { queryParams: { id: 'review-gate' } })
    assert.equal(reread.body.item.workflow.review.status, 'failed')
    assert.equal(reread.body.item.workflow.review.reviewers[0].verdict, 'fail')

    // 人工记录（审核员会话不可用时的兜底）：显式标 source=manual，不伪装成自动评审
    // 评审是软门禁：显式 override 才能忽略拒绝并继续交付，原 findings 必须保留
    const overridden = await call(a.routes, API.review, {
      method: 'POST',
      body: { id: 'review-gate', action: 'override', summary: '确认忽略本轮拒绝' },
    })
    assert.equal(overridden.status, 200)
    assert.equal(overridden.body.review.status, 'passed')
    assert.equal(overridden.body.item.workflow.stage, 'verify')
    const overriddenReviewer = overridden.body.review.reviewers.find((entry) => entry.id === 'reviewer-1')
    assert.equal(overriddenReviewer.source, 'manual')
    assert.ok(overriddenReviewer.findings.some((finding) => /少了回滚路径/.test(finding.summary)), '人工通过不能抹掉原始审核意见')

    // 清空本轮：回到等待评审，历史轮次仍可追溯
    const reset = await call(a.routes, API.review, { method: 'POST', body: { id: 'review-gate', action: 'reset' } })
    assert.equal(reset.body.review.status, 'idle')
    assert.equal(reset.body.item.workflow.stage, 'review')
    assert.ok(reset.body.review.history.length >= 1)
  } finally {
    await rm(repoA, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('独立评审：审核会话异常结束且无输出时，轮询即标异常，不再永远停在待返回', async () => {
  const repo = await tempRepo()
  const a = fakeContext(repo, { withReviewAgents: true })
  try {
    apply(a.ctx)
    await createFlowForReview(repo, a.routes)
    const read = await call(a.routes, API.item, { queryParams: { id: 'review-gate' } })
    const item = read.body.item
    const at = new Date(Date.now() - 60_000).toISOString()
    item.workflow.review = {
      status: 'pending',
      round: 2,
      dispatchedAt: at,
      history: item.workflow.review?.history ?? [],
      reviewers: [
        { id: 'reviewer-1', label: '审核员 1（方向）', role: 'direction', status: 'pending', sessionId: 'dead-reviewer-1', dispatchedAt: at },
        { id: 'reviewer-2', label: '审核员 2（正确性）', role: 'correctness', status: 'pending', sessionId: 'dead-reviewer-2', dispatchedAt: at },
      ],
    }
    await call(a.routes, API.items, { method: 'POST', body: item })

    // 不点「继续推进」：列表轮询 state 时就要发现两个审核会话都已不在进程内
    const state = await call(a.routes, API.state)
    assert.equal(state.status, 200)
    const row = state.body.items.find((entry) => entry.id === 'review-gate')
    assert.equal(row.reviewState, 'error', '轮询 state 即应把死掉的审核会话标成异常')
    assert.equal(row.stage, 'review', ' abnormality 不能伪装成通过或进入测试')

    const review = await call(a.routes, API.review, { queryParams: { id: 'review-gate' } })
    assert.equal(review.status, 200)
    assert.equal(review.body.review.status, 'error')
    for (const reviewerId of ['reviewer-1', 'reviewer-2']) {
      const reviewer = review.body.review.reviewers.find((entry) => entry.id === reviewerId)
      assert.equal(reviewer.status, 'error')
      assert.match(reviewer.error, /异常结束且没有返回可用结论/)
    }

    // 重试入口：error 且没有 pending 审核员时，继续推进应允许重试评审
    const { reviewAdvancePlan } = await import('../src/core/review.mjs')
    const plan = reviewAdvancePlan(review.body.item)
    assert.equal(plan.action, 'retry')
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('独立评审：已有 pending 评审时再派发保持幂等，不重复起审核员、不开启新轮次', async () => {
  const repo = await tempRepo()
  const a = fakeContext(repo, { withReviewAgents: true })
  try {
    apply(a.ctx)
    await createFlowForReview(repo, a.routes)
    // 先跑一轮（审核员立即返回）：确认审核员会话只起过一次的基线
    const first = await call(a.routes, API.review, { method: 'POST', body: { id: 'review-gate', action: 'dispatch' } })
    assert.equal(first.status, 200)
    assert.equal(first.body.review.status, 'passed')
    assert.equal(first.body.review.total, 1, '未指定数量时按 R1 自动派 1 位审核员')
    const callsAfterFirst = a.reviewLabels.length

    // 把台账置为「评审中」（模拟另一处已派发 / 页面刷新前的 pending 状态）
    const read = await call(a.routes, API.item, { queryParams: { id: 'review-gate' } })
    const pendingItem = read.body.item
    pendingItem.workflow.review = {
      status: 'pending',
      round: 2,
      reviewers: [
        { id: 'reviewer-1', label: '审核员 1（方向）', role: 'direction', status: 'pending' },
        { id: 'reviewer-2', label: '审核员 2（正确性）', role: 'correctness', status: 'pending' },
      ],
      history: pendingItem.workflow.review.history ?? [],
    }
    await call(a.routes, API.items, { method: 'POST', body: pendingItem })

    // 再派发：幂等返回 pending，不再起审核员
    const again = await call(a.routes, API.review, { method: 'POST', body: { id: 'review-gate', action: 'dispatch' } })
    assert.equal(again.status, 200)
    assert.equal(again.body.review.status, 'pending')
    assert.equal(again.body.item.workflow.review.round, 2, 'pending 时不应开启新轮次')
    assert.equal(a.reviewLabels.length, callsAfterFirst, 'pending 时不应再起审核员会话')
    assert.equal(again.body.review.reviewers.filter((entry) => entry.status === 'pending').length, 2)
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('独立评审：审核员会话异常时标记待处理，绝不当成通过', async () => {
  const repo = await tempRepo()
  const { ctx, routes } = fakeContext(repo, {
    withReviewAgents: true,
    reviewerOutput: (spec) => (String(spec.label).includes('reviewer-2')
      ? new Error('provider down')
      : { verdict: 'pass', summary: '通过', findings: [] }),
  })
  try {
    apply(ctx)
    await createFlowForReview(repo, routes)
    const dispatched = await call(routes, API.review, { method: 'POST', body: { id: 'review-gate', action: 'dispatch', count: 2 } })
    assert.equal(dispatched.status, 200)
    assert.equal(dispatched.body.ok, false)
    assert.equal(dispatched.body.review.status, 'error')
    assert.equal(dispatched.body.item.workflow.stage, 'review')
    const errored = dispatched.body.review.reviewers.find((entry) => entry.id === 'reviewer-2')
    assert.match(errored.error, /provider down/)
    // 环境测试仍被挡住：异常不是通过
    const env = await call(routes, API.test, {
      method: 'POST', body: { id: 'review-gate', phase: 'environment', command: 'node -e "process.exit(0)"' },
    })
    assert.equal(env.status, 400)
    assert.match(env.body.error, /待处理/)
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('自动化设置：默认完全自动化，可切换人工触发并持久化', async () => {
  const repo = await tempRepo()
  const { ctx, routes } = fakeContext(repo)
  try {
    apply(ctx)
    await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    const defaults = await call(routes, API.settings)
    assert.equal(defaults.status, 200, JSON.stringify(defaults.body))
    assert.equal(defaults.body.automation.mode, 'full')
    assert.equal(defaults.body.automation.reviewEnabled, true)

    const manual = await call(routes, API.settings, { method: 'POST', body: { automation: { mode: 'manual', reviewEnabled: false } } })
    assert.equal(manual.status, 200)
    assert.equal(manual.body.automation.mode, 'manual', JSON.stringify(manual.body))
    const reread = await call(routes, API.settings)
    assert.equal(reread.body.automation.mode, 'manual')
    assert.equal(reread.body.automation.reviewEnabled, false)

    const invalid = await call(routes, API.settings, { method: 'POST', body: { automation: { mode: 'whatever' } } })
    assert.equal(invalid.status, 200)
    assert.equal(invalid.body.automation.mode, 'full')
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('评审进行中/异常：人工通过会停止本轮并标记 manualOverride，晚到结果不能覆盖', async () => {
  const repo = await tempRepo()
  const { ctx, routes } = fakeContext(repo)
  try {
    apply(ctx)
    await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    const created = await call(routes, API.items, {
      method: 'POST',
      body: {
        id: 'review-pending-override',
        title: '评审中人工通过',
        goal: '验证人工通过',
        workflow: {
          stage: 'review',
          review: {
            status: 'pending',
            round: 1,
            dispatchedAt: new Date().toISOString(),
            reviewers: [
              { id: 'reviewer-1', label: '审核员 1', role: 'direction', status: 'pending', verdict: null, findings: [] },
              { id: 'reviewer-2', label: '审核员 2', role: 'correctness', status: 'pending', verdict: null, findings: [] },
            ],
          },
        },
        tasks: [],
      },
    })
    assert.equal(created.status, 200, JSON.stringify(created.body))
    const overridden = await call(routes, API.review, {
      method: 'POST',
      body: { id: 'review-pending-override', action: 'override', summary: '确认放行' },
    })
    assert.equal(overridden.status, 200, JSON.stringify(overridden.body))
    assert.equal(overridden.body.review.status, 'passed')
    assert.ok(overridden.body.review.manualOverrideAt)
    assert.ok(overridden.body.review.reviewers.every((reviewer) => reviewer.status === 'passed' && reviewer.source === 'manual'))
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('自动化设置按项目隔离：不同项目的模式/评审开关互不影响', async () => {
  const repoA = await tempRepo()
  const repoB = await tempRepo()
  const { ctx, routes } = fakeContext(repoA)
  try {
    apply(ctx)
    await call(routes, API.setup, { method: 'POST', body: { repoPath: repoA, name: '张三' } })
    await call(routes, API.settings, { method: 'POST', body: { automation: { mode: 'manual', reviewEnabled: false } } })
    assert.equal((await call(routes, API.settings)).body.automation.mode, 'manual')

    const switched = await call(routes, API.switchRepo, { method: 'POST', body: { repoPath: repoB, name: '张三', detect: false } })
    assert.equal(switched.status, 200, JSON.stringify(switched.body).slice(0, 200))
    const bDefault = await call(routes, API.settings)
    assert.equal(bDefault.body.automation.mode, 'full', '新项目默认完全自动化')
    assert.equal(bDefault.body.automation.reviewEnabled, true)
    await call(routes, API.settings, { method: 'POST', body: { automation: { mode: 'full', reviewEnabled: true } } })

    await call(routes, API.switchRepo, { method: 'POST', body: { repoPath: repoA, name: '张三', detect: false } })
    const aAgain = await call(routes, API.settings)
    assert.equal(aAgain.body.automation.mode, 'manual', '切回项目 A 应保留它自己的设置')
    assert.equal(aAgain.body.automation.reviewEnabled, false)
  } finally {
    await rm(repoA, { recursive: true, force: true })
    await rm(repoB, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('IDE 打开路由：只接受当前流程 id，未知流程明确报错', async () => {
  const repo = await tempRepo()
  const { ctx, routes } = fakeContext(repo)
  try {
    apply(ctx)
    await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    assert.ok(routes.has(API.openIde), '应注册 open-ide 路由')
    assert.ok(routes.has(API.claude), '应注册 Claude 引擎路由')
    assert.ok(routes.has(API.cli), '应注册 DevHub 联动 CLI 路由')
    assert.ok(routes.has(API.external), '应注册 Codex/Pi 终端路由')
    const detected = await call(routes, API.openIde, { method: 'GET' })
    assert.equal(detected.status, 200)
    assert.ok(Array.isArray(detected.body.editors), 'GET 应返回本机 IDE 列表')
    const missing = await call(routes, API.openIde, { method: 'POST', body: { id: 'nope' } })
    assert.equal(missing.status, 400)
    assert.match(missing.body.error, /开发项不存在/)
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('实施方案：agent 不可用时返回规则兜底，建流程冻结 design 与 provenance', async () => {
  const repo = await tempRepo()
  const { ctx, routes } = fakeContext(repo)
  try {
    apply(ctx)
    await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    await call(routes, API.wizard, { method: 'POST', body: { action: 'bootstrap' } })

    const plan = {
      summary: '给 webhook 加重试',
      steps: ['读 WebhookService', '加重试策略', '补测试'],
      acceptance: ['最多重试 3 次', '本机自测通过'],
      estimate: { size: 'M', days: 2, confidence: 'medium' },
      modules: ['source'],
      files: ['src/main/java/com/x/source/WebhookService.java'],
      intent: 'feature',
    }
    const designResponse = await call(routes, API.design, {
      method: 'POST',
      body: {
        description: '给 webhook 加重试',
        spec: { problem: '失败后通知丢失', acceptance: ['最多重试 3 次'] },
        recon: { files: [{ path: 'src/main/java/com/x/source/WebhookService.java', why: '命中 retry' }] },
        scope: ['src/main/java/com/x/source'],
        plan,
      },
    })
    assert.equal(designResponse.status, 200, JSON.stringify(designResponse.body))
    assert.equal(designResponse.body.degraded, true, '没有 agents 服务时必须走规则兜底')
    assert.equal(designResponse.body.policy.mode, 'required')
    assert.equal(designResponse.body.design.required, true)
    assert.match(designResponse.body.warning, /agent|子代理|不支持/i)
    assert.ok(designResponse.body.design.changes.some((change) => change.path.endsWith('WebhookService.java')))

    const approvedDesign = {
      ...designResponse.body.design,
      status: 'approved',
      approvedAt: '2026-11-30T00:00:00.000Z',
      approvedBy: 'local-user',
      approvalNote: '先只做同企业重试',
    }
    const created = await call(routes, API.wizard, {
      method: 'POST',
      body: {
        action: 'create',
        entry: 'chat',
        description: '给 webhook 加重试',
        id: 'design-flow',
        scope: ['src/main/java/com/x/source'],
        plan,
        design: approvedDesign,
      },
    })
    assert.equal(created.status, 200, JSON.stringify(created.body))
    const read = await call(routes, API.item, { queryParams: { id: 'design-flow' } })
    assert.equal(read.status, 200)
    assert.equal(read.body.item.workflow.design.status, 'approved')
    assert.equal(read.body.item.workflow.design.required, true)
    assert.equal(read.body.item.workflow.design.approvalNote, '先只做同企业重试')
    assert.ok(read.body.item.provenance.design.hash, 'provenance 要记录方案指纹')
    assert.ok(read.body.item.provenance.design.promptVersion)

    // 方案变更：revision+1，写历史；即使还没开始评审也不报错
    const revised = await call(routes, API.designChange, {
      method: 'POST',
      body: { id: 'design-flow', reason: '补充兼容旧字段', note: '先加可空列' },
    })
    assert.equal(revised.status, 200, JSON.stringify(revised.body))
    assert.equal(revised.body.item.workflow.design.revision, 2)
    assert.equal(revised.body.item.workflow.design.approvedBy, 'local-user')
    assert.ok(revised.body.item.workflow.design.revisions.some((entry) => /兼容旧字段/.test(entry.reason)))
    assert.ok(revised.body.item.history.some((entry) => entry.type === 'design' && /登记方案变更/.test(entry.message)))

    // required 但没确认：服务端不能建流程
    const denied = await call(routes, API.wizard, {
      method: 'POST',
      body: {
        action: 'create',
        entry: 'chat',
        description: '给 webhook 加重试（未确认）',
        id: 'design-unconfirmed',
        scope: ['src/main/java/com/x/source'],
        plan,
        design: { ...approvedDesign, status: 'pending' },
      },
    })
    assert.equal(denied.status, 400)
    assert.match(denied.body.error, /实施方案还没有确认/)
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test('实施方案生成：外部 CLI 收窄工具集、给足超时，失败原因回传界面', async () => {
  const { readFile } = await import('node:fs/promises')
  const index = await readFile(new URL('../src/index.mjs', import.meta.url), 'utf8')
  const chat = await readFile(new URL('../src/client/chat.mjs', import.meta.url), 'utf8')
  // 方案 agent 不允许派生 Agent 子代理，否则 3 分钟预算会被调研吃掉（真实事故）
  assert.match(index, /tools: ''/)
  assert.match(index, /noTools: designEngine !== 'dsh'/)
  assert.match(index, /DEVHUB_EXTERNAL_DESIGN_TIMEOUT_MS/)
  assert.match(index, /方案生成超时（约 \$\{timeoutSeconds\} 秒），已先用规则兜底/)
  // 规则兜底要带真实原因，不能只显示一句泛泛的“生成失败”
  assert.match(chat, /designWarning/)
  assert.match(chat, /原因：\$\{warning\}/)
})

test('流程产出：.dev-hub 内的分析报告单独列出，不混进代码变更，可按名预览', async () => {
  const repo = await tempRepo()
  const { ctx, routes } = fakeContext(repo)
  try {
    apply(ctx)
    await call(routes, API.setup, { method: 'POST', body: { repoPath: repo, name: '张三' } })
    await call(routes, API.wizard, { method: 'POST', body: { action: 'bootstrap' } })
    const created = await call(routes, API.wizard, {
      method: 'POST',
      body: { action: 'create', entry: 'chat', description: '分析超时根因', id: 'artifact-flow', scope: ['src'] },
    })
    assert.equal(created.status, 200, JSON.stringify(created.body))
    const dir = join(repo, '.dev-hub', 'context', 'artifact-flow')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, '60-REPORT.md'), '# 分析结论\n\nGC 不是唯一因素。\n', 'utf8')

    const files = await call(routes, API.files, { queryParams: { itemId: 'artifact-flow' } })
    assert.equal(files.status, 200, JSON.stringify(files.body))
    assert.ok(Array.isArray(files.body.artifacts))
    const report = files.body.artifacts.find((entry) => entry.label === '60-REPORT.md')
    assert.ok(report, '60-REPORT.md 必须出现在流程产出里')
    assert.equal(report.report, true)
    assert.match(report.name, /\.dev-hub\/context\/artifact-flow\/60-REPORT\.md/)
    assert.equal(files.body.files.length, 0, '台账产出不能混进代码变更文件')

    const preview = await call(routes, API.artifact, { queryParams: { id: 'artifact-flow', name: report.name } })
    assert.equal(preview.status, 200, JSON.stringify(preview.body))
    assert.match(preview.body.artifact.content, /GC 不是唯一因素/)
    assert.equal(preview.body.artifact.name, report.name)
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})
