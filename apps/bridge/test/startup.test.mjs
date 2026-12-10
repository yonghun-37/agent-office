import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { demoCredentials, migrateOnFirstRun } from '../dist/startup.js'
import { migrateProject } from '../dist/migration.js'

test('existing demo migrates once, retains edited native files on restart, and keeps connection files private', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'office-demo-start-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const project = join(dir, 'project'),
    legacy = join(dir, 'demo'),
    state = join(project, '.agent-office')
  await mkdir(project)
  await mkdir(join(legacy, 'opencode'), { recursive: true })
  const team = join(legacy, 'team.demo.json')
  await copyFile(new URL('../../../opencode/demo/team.demo.json', import.meta.url), team)
  await writeFile(
    join(legacy, 'opencode/roster.json'),
    JSON.stringify({
      agents: [
        { model_alias: 'strong', model_id: 'llm/fixture-strong' },
        { model_alias: 'fast', model_id: 'llm/fixture-fast' },
      ],
    }),
  )
  await writeFile(join(legacy, 'opencode.url'), 'http://127.0.0.1:8967\n', { mode: 0o600 })
  const credential = join(legacy, 'opencode.password')
  await writeFile(credential, 'local-test-credential\n', { mode: 0o600 })
  if (process.platform === 'win32') {
    // CI temp folders have machine-dependent inherited ACLs. Own the two fixture files.
    for (const name of ['opencode.url', 'opencode.password']) {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `
        $ErrorActionPreference = 'Stop'
        $user = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $acl = New-Object Security.AccessControl.FileSecurity
        $acl.SetOwner($user)
        $acl.SetAccessRuleProtection($true, $false)
        $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'Allow'))
        Set-Acl -LiteralPath $env:TEST_CREDENTIAL_FILE -AclObject $acl
      `,
        ],
        { env: { ...process.env, TEST_CREDENTIAL_FILE: join(legacy, name) } },
      )
    }
  }
  assert.equal(demoCredentials(legacy).password, 'local-test-credential')
  if (process.platform !== 'win32') {
    await chmod(credential, 0o644)
  } else {
    execFileSync('icacls.exe', [credential, '/grant', '*S-1-1-0:R'])
  }
  assert.throws(() => demoCredentials(legacy), /Invalid demo state file/)
  const prior = Object.fromEntries(
    ['OFFICE_LLM_MODEL', 'OFFICE_LLM_MODEL_FAST'].map((k) => [k, process.env[k]]),
  )
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  for (const key of Object.keys(prior)) delete process.env[key]
  await migrateOnFirstRun(project, undefined, legacy)
  const report = await readFile(join(state, 'migration-complete.log'), 'utf8')
  assert.match(report, /Dry run\n\+ /)
  assert.match(report, /Backup \.agent-office\/backups\/migration-/)
  assert.doesNotMatch(report, /local-test-credential/)
  const [backup] = await readdir(join(state, 'backups'))
  assert.deepEqual(
    await readFile(join(state, 'backups', backup, '.agent-office/team.demo.json')),
    await readFile(team),
  )
  const config = join(project, 'opencode.json')
  assert.equal(JSON.parse(await readFile(config, 'utf8')).model, 'llm/fixture-strong')
  await writeFile(config, '{"model":"edited/native"}')
  await migrateOnFirstRun(project, undefined, legacy)
  assert.equal(await readFile(config, 'utf8'), '{"model":"edited/native"}')
  assert.deepEqual(await readdir(join(state, 'backups')), [backup])
})

test('a changed migration preview stops before publishing a backup or writing native destinations', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'office-migration-preview-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const state = join(root, '.agent-office')
  await mkdir(state)
  const source = join(state, 'office-config.json')
  await writeFile(source, '{}')
  const { diff } = await migrateProject(root)
  await writeFile(source, JSON.stringify({ display: { shareText: false } }))
  await assert.rejects(migrateProject(root, { apply: true, expectedDiff: diff }), /changed since dry run/)
  assert.deepEqual(await readdir(state), ['office-config.json'])
})

test('demo imports project-local stores and the bundled team used by the original launcher', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'office-demo-default-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const legacy = join(root, 'demo')
  const project = join(root, 'project')
  const state = join(project, '.agent-office')
  await mkdir(join(legacy, 'opencode'), { recursive: true })
  await mkdir(state, { recursive: true })
  await writeFile(join(state, 'office-config.json'), JSON.stringify({ display: { shareText: false } }))
  await writeFile(
    join(legacy, 'opencode/roster.json'),
    JSON.stringify({
      agents: [
        { model_alias: 'strong', model_id: 'llm/leader' },
        { model_alias: 'fast', model_id: 'llm/research' },
      ],
    }),
  )
  await migrateOnFirstRun(project, undefined, legacy)
  assert.equal(JSON.parse(await readFile(join(state, 'office.json'))).display.shareText, false)
  assert.equal(JSON.parse(await readFile(join(project, 'opencode.json'))).default_agent, 'office-analyst')
  const [backup] = await readdir(join(state, 'backups'))
  assert.deepEqual(
    await readFile(join(state, 'backups', backup, '.agent-office/team.demo.json')),
    await readFile(new URL('../../../opencode/demo/team.demo.json', import.meta.url)),
  )
})
