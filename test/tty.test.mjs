/**
 * 站内 PTY：Node 的 stdin 是管道，老的 `script` 方案会 tcgetattr 失败。
 * 现在用 Python pty.fork 分配真正的 master/slave，再用 winpty 覆盖 Windows。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('PTY 实现：不再用 script，Unix 用 Python pty.fork，Windows 用 winpty', async () => {
  const host = await readFile(new URL('../src/index.mjs', import.meta.url), 'utf8')
  const block = host.slice(host.indexOf('async function createClaudeTty('), host.indexOf('const RUNTIME_PATH'))
  assert.match(host, /PTY_BRIDGE_SCRIPT/)
  assert.match(host, /const attachId = String\(found\.id \?\? found\.sessionId \?\? id\)/)
  assert.match(host, /'attach', attachId/)
  assert.doesNotMatch(host, /'attach', fullId/)
  assert.match(host, /pty\.fork/)
  assert.match(host, /select\.select/)
  assert.doesNotMatch(block, /spawn\(script|which\('script'\)/, '不能再 spawn script（管道 stdin 会 tcgetattr 失败）')
  assert.match(block, /which\('python3'\)/)
  assert.match(block, /which\('winpty'\)/)
  assert.match(host, /failed: session\.failed === true/)
  assert.match(host, /pty bridge: cannot allocate PTY/)
})

test('PTY 桥脚本语法可执行（有 python3 的机器）', async (t) => {
  const host = await readFile(new URL('../src/index.mjs', import.meta.url), 'utf8')
  const start = host.indexOf('const PTY_BRIDGE_SCRIPT = String.raw`')
  if (start < 0) return t.skip('未找到 PTY_BRIDGE_SCRIPT')
  const bodyStart = start + 'const PTY_BRIDGE_SCRIPT = String.raw`'.length
  const end = host.indexOf('`\n\n', bodyStart)
  const script = host.slice(bodyStart, end)
  const path = join(tmpdir(), `devhub-pty-bridge-${Date.now()}.py`)
  try {
    await writeFile(path, script, 'utf8')
    execFileSync('python3', ['-c', 'import sys; compile(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1], "exec")', path], { stdio: 'ignore' })
  } catch (error) {
    if (error?.code === 'ENOENT' || /python3.*(not found|no such)/i.test(String(error?.message))) {
      t.skip('本机没有 python3，跳过语法校验')
    } else {
      throw error
    }
  } finally {
    await rm(path, { force: true })
    await rm(path.replace(/\.py$/, '.pyc'), { force: true }).catch(() => {})
  }
})

test('PTY 失败降级：UI 暴露「改用会话记录」，不只剩一句会话已结束', async () => {
  const ui = await readFile(new URL('../src/client/claude-terminal.mjs', import.meta.url), 'utf8')
  assert.match(ui, /body\.failed/)
  assert.match(ui, /改用会话记录/)
  assert.match(ui, /onSwitchConsole/)
  const index = await readFile(new URL('../src/client/index.mjs', import.meta.url), 'utf8')
  assert.match(index, /onSwitchConsole: \(\) => setClaudeView\('console'\)/)
})
