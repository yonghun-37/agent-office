import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { OpenCodeClient } from '@agent-office/opencode-adapter'
import { openBridge } from '../dist/http.js'

const bin = fileURLToPath(
  new URL(
    '../../../poc/.tools/opencode-v2/node_modules/@opencode/cli-linux-x64/bin/opencode',
    import.meta.url,
  ),
)
const installed = await access(bin).then(
  () => true,
  () => false,
)
test(
  'real local server resolves project, keeps native ownership after rename, and deletes only its root',
  {
    skip: installed ? false : 'OpenCode fixture binary absent',
    timeout: 45000,
  },
  async (t) => {
    const root = await mkdtemp(
      join(process.env.AGENT_OFFICE_CONTRACT_STATE_DIR || tmpdir(), 'bridge-contract-'),
    )
    const project = join(root, 'project')
    for (const name of ['project', 'home', 'data', 'config', 'cache', 'state', 'runtime', 'tmp'])
      await mkdir(join(root, name))
    t.after(() => rm(root, { recursive: true, force: true }))
    await writeFile(join(project, 'opencode.json'), '{"update":"disable","share":"disabled"}')
    const env = {
      PATH: process.env.PATH,
      LANG: 'C.UTF-8',
      HOME: join(root, 'home'),
      TMPDIR: join(root, 'tmp'),
      XDG_CONFIG_HOME: join(root, 'config'),
      XDG_STATE_HOME: join(root, 'state'),
      XDG_DATA_HOME: join(root, 'data'),
      XDG_CACHE_HOME: join(root, 'cache'),
      XDG_CONFIG_DIRS: join(root, 'config'),
      XDG_DATA_DIRS: join(root, 'data'),
      XDG_RUNTIME_DIR: join(root, 'runtime'),
      OPENCODE_PASSWORD: 'test-upstream',
      OPENCODE_DISABLE_AUTOUPDATE: 'true',
      OPENCODE_DISABLE_MODELS_FETCH: 'true',
    }
    const proc = spawn(bin, ['serve', '--hostname', '127.0.0.1', '--port', '8967', '--log-level', 'error'], {
      cwd: project,
      env,
      stdio: 'ignore',
    })
    const closed = once(proc, 'close')
    t.after(async () => {
      proc.kill()
      const timer = setTimeout(() => proc.kill('SIGKILL'), 2000)
      try {
        await closed
      } finally {
        clearTimeout(timer)
      }
    })
    const url = 'http://127.0.0.1:8967',
      adminPassword = 'test-bridge',
      password = 'test-upstream'
    const client = new OpenCodeClient({ url, directory: project, password })
    let ready = false
    for (let i = 0; i < 160 && !ready; i++) {
      try {
        ready = (await client.location()).directory === project
      } catch {}
      if (!ready) await delay(100)
    }
    assert.ok(ready)
    const bridge = await openBridge({ url, project, adminPassword, password })
    t.after(() => bridge.close())
    bridge.server.listen(8969, '127.0.0.1')
    await once(bridge.server, 'listening')
    const call = (path, method = 'GET', data) =>
      fetch('http://127.0.0.1:8969/api/' + path, {
        method,
        headers: {
          authorization: 'Bearer ' + adminPassword,
          'content-type': 'application/json',
          connection: 'close',
        },
        body: data && JSON.stringify(data),
      })
    const snapshot = await (await call('snapshot')).json()
    assert.equal(snapshot.capabilities.version, '2.3.2')
    const create = await call('conversations', 'POST', { title: 'R1 contract' })
    assert.equal(create.status, 201, await create.clone().text())
    const s = await create.json(),
      route = 'conversations/' + s.id
    assert.equal((await call(route, 'PATCH', { title: 'renamed' })).status, 204)
    assert.equal((await (await call(route)).json()).title, 'renamed')
    assert.ok((await (await call('conversations')).json()).data.some((r) => r.id === s.id))
    assert.equal((await call(route, 'DELETE')).status, 204)
    assert.equal((await call(route)).status, 404)
    const readOnly = await openBridge({ url, adminPassword, password })
    await readOnly.close()
  },
)
