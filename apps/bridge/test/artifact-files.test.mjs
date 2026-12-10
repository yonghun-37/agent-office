import test from 'node:test'
import assert from 'node:assert/strict'
import { chmod, link, mkdir, mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { join, basename, win32 } from 'node:path'
import { release, tmpdir } from 'node:os'
import { localLocation } from '@agent-office/opencode-adapter/files'
import { describeArtifact, readArtifact, projectPath } from '../dist/artifacts/files.js'
import { localViewer, openArtifact, openWithSystem } from '../dist/artifacts/opener.js'

async function workspace(t) {
  const base = await mkdtemp(join(tmpdir(), 'r14-files-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const root = join(base, 'project')
  await mkdir(root)
  return { base, root }
}
test('only inline verified native formats, preserve Korean filenames and force download on request', async () => {
  for (const [name, content, mime, display] of [
    ['report.pdf', '%PDF-1.4\n', 'application/pdf', 'inline'],
    ['plot.png', Buffer.from('89504e470d0a1a0a', 'hex'), 'image/png', 'inline'],
    ['summary.txt', '요약', 'text/plain', 'inline'],
    ['결과 보고.md', '# 결과', 'text/markdown', 'attachment'],
    ['report.html', '<html>Report</html>', 'text/html', 'attachment'],
    ['plot.svg', '<svg/>', 'image/svg+xml', 'attachment'],
    ['program.py', 'print(1)', 'text/x-python', 'attachment'],
    [
      'data.xlsx',
      Buffer.from('PK'),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'attachment',
    ],
    [
      'deck.pptx',
      Buffer.from('PK'),
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'attachment',
    ],
    ['pretend.png', '<html>', 'application/octet-stream', 'attachment'],
    ['opaque.txt', Buffer.from([65, 0, 66]), 'application/octet-stream', 'attachment'],
  ]) {
    for (const download of [false, true]) {
      const { bytes, headers } = await readArtifact(undefined, { name, content }, download)
      assert.deepEqual(bytes, Buffer.from(content), name)
      assert.equal(headers['content-type'].split(';')[0], mime, name)
      const [disposition] = headers['content-disposition'].split(';')
      assert.equal(disposition, download ? 'attachment' : display, name)
      assert.ok(headers['content-disposition'].endsWith("filename*=UTF-8''" + encodeURIComponent(name)), name)
      assert.equal(headers['x-content-type-options'], 'nosniff')
      assert.equal(headers['cache-control'], 'no-store')
    }
  }
})
test('preview is bounded plain text and skipped for binary, paths are always verified when reread', async (t) => {
  const { base, root } = await workspace(t)
  const name = '결과 & 분석.md'
  const path = join(root, name)
  await writeFile(path, '첫 줄\n두 번째 줄 <b>원문</b>\n마지막 줄\n' + '가'.repeat(3000))
  const meta = await describeArtifact(root, { name, path })
  assert.ok(meta.preview.startsWith('첫 줄\n두 번째 줄 <b>원문</b>'))
  assert.ok(meta.preview.length <= 320)
  assert.ok(meta.size > 9000)
  assert.equal(meta.nativeOpen, true)
  assert.equal(
    (await describeArtifact(undefined, { name: 'file.dat', content: Buffer.from([255, 0]) })).preview,
    undefined,
  )
  await writeFile(join(base, 'outside'), 'outside')
  await rm(path)
  await symlink(join(base, 'outside'), path)
  await assert.rejects(readArtifact(root, { name, path }, false), { status: 404 })
})
test('reject traversal, hidden state, aliased or special files, unrelated paths, and oversized content', async (t) => {
  const { base, root } = await workspace(t)
  await writeFile(join(base, 'other.md'), 'outside')
  await symlink(base, join(root, 'alias'), 'dir')
  await link(join(base, 'other.md'), join(root, 'hard.md'))
  await mkdir(join(root, '.agent-office'))
  await writeFile(join(root, '.agent-office', 'settings.md'), 'private')
  for (const path of [
    '../other.md',
    join(base, 'other.md'),
    'alias/other.md',
    'hard.md',
    '.agent-office/settings.md',
    '.env',
    '.',
  ]) {
    await assert.rejects(describeArtifact(root, { name: basename(path), path }), { status: 404 }, path)
  }
  await writeFile(join(root, 'large.txt'), '')
  await truncate(join(root, 'large.txt'), 17 * 1024 * 1024)
  await assert.rejects(readArtifact(root, { name: 'large.txt', path: 'large.txt' }, false), { status: 413 })
  await assert.rejects(readArtifact(undefined, { name: 'a.md', path: 'a.md' }, true), { status: 404 })
  await assert.rejects(readArtifact(undefined, { name: 'a.md\r\nInjected', content: 'body' }, true), {
    status: 404,
  })
})
test('local actions require a direct loopback peer and a loopback Host', () => {
  const request = (address, host, headers = {}) => ({
    socket: { remoteAddress: address },
    headers: { host, ...headers },
  })
  for (const [address, host] of [
    ['::1', '[::1]:9050'],
    ['::ffff:127.0.0.1', 'localhost:9051'],
    ['127.0.0.1', '127.0.0.1'],
  ]) {
    assert.equal(localViewer(request(address, host)), true)
  }
  for (const [address, host, headers] of [
    ['192.0.2.8', 'localhost'],
    ['127.0.0.1', 'office.example'],
    ['127.0.0.1', 'localhost.evil'],
    ['127.0.0.1', 'localhost', { forwarded: 'for=127.0.0.1' }],
    ['127.0.0.1', 'localhost', { 'x-forwarded-for': '127.0.0.1' }],
    ['127.0.0.1', 'localhost', { origin: 'https://elsewhere.example' }],
  ])
    assert.equal(localViewer(request(address, host, headers)), false)
})
test('system handlers receive filename metacharacters in one argument, WSL converts before Explorer', async () => {
  const posix = '/home/jobs/week 1 & (v2); $report.md',
    windows = 'C:\\jobs\\week 1 & (v2); $report.md'
  for (const [platform, action, path, expected] of [
    ['linux', 'open', posix, [['xdg-open', [posix]]]],
    ['linux', 'reveal', posix, [['xdg-open', ['/home/jobs']]]],
    ['darwin', 'open', posix, [['open', [posix]]]],
    ['darwin', 'reveal', posix, [['open', ['-R', posix]]]],
    ['win32', 'open', windows, [['explorer.exe', [windows]]]],
    ['win32', 'reveal', windows, [['explorer.exe', ['/select,', windows]]]],
    [
      'wsl',
      'open',
      posix,
      [
        ['wslpath', ['-w', posix]],
        ['explorer.exe', [windows]],
      ],
    ],
    [
      'wsl',
      'reveal',
      posix,
      [
        ['wslpath', ['-w', posix]],
        ['explorer.exe', ['/select,', windows]],
      ],
    ],
  ]) {
    const calls = []
    await openWithSystem(path, action, platform, async (exe, argv) => {
      calls.push([exe, argv])
      return exe === 'wslpath' ? windows + '\n' : ''
    })
    assert.deepEqual(calls, expected)
  }
})
test('denies launching executable files, blocks virtual OS open, reports missing handlers without leaking paths', async (t) => {
  const { root } = await workspace(t)
  for (const [name, content] of [
    ['program.exe', Buffer.from('MZ')],
    ['program.py', Buffer.from([0, 129, 149])],
    ['launch.desktop', '[Desktop Entry]'],
    ['launch.cmd', '@echo off'],
  ]) {
    await writeFile(join(root, name), content)
    assert.equal((await describeArtifact(root, { name, path: name })).nativeOpen, false, name)
    await assert.rejects(openArtifact(root, { name, path: name }, 'open'), { status: 403 })
  }
  await assert.rejects(openArtifact(root, { name: 'inline.md', content: 'virtual' }, 'open'), { status: 404 })
  await assert.rejects(
    openWithSystem('/project/doc.md', 'open', 'linux', async () => {
      throw new Error('ENOENT /project/doc.md')
    }),
    (err) => err.status === 503 && /연결 프로그램/.test(err.message) && !err.message.includes('/project'),
  )
})
test('a privacy change during WSL path conversion prevents the local handoff', async () => {
  const calls = []
  let shared = true
  await assert.rejects(
    openWithSystem(
      '/project/test.md',
      'open',
      'wsl',
      async (name) => {
        calls.push(name)
        shared = false
        return 'C:\\project\\test.md\n'
      },
      () => shared,
    ),
    { status: 403 },
  )
  assert.deepEqual(calls, ['wslpath'])
})
test('configuration, credential and alternate stream filenames remain inaccessible', async (t) => {
  const { root } = await workspace(t)
  for (const name of ['opencode.json', 'tls.key', 'ssh.pem', 'id_ed25519', 'a.md:private']) {
    if (!name.includes(':')) await writeFile(join(root, name), 'sensitive')
    await assert.rejects(readArtifact(root, { name, path: name }, false), { status: 404 }, name)
  }
})
test('a binary tail behind a text preamble is download-only', async () => {
  const content = Buffer.concat([Buffer.alloc(8192, 65), Buffer.from([0, 1, 2])])
  const { headers } = await readArtifact(undefined, { name: 'data.txt', content }, false)
  assert.equal(headers['content-type'], 'application/octet-stream')
  assert.match(headers['content-disposition'], /^attachment;/)
})
test('readable source files use local file associations and WSL mount permissions allow documents', async (t) => {
  const { root } = await workspace(t)
  for (const name of ['model.py', 'module.js', 'module.tsx', 'engine.go', 'report.md', 'report.html']) {
    await writeFile(join(root, name), 'source document')
    if (/microsoft|wsl/i.test(release())) await chmod(join(root, name), 0o755)
    assert.equal((await describeArtifact(root, { name, path: name })).nativeOpen, true, name)
  }
  assert.equal(
    (await readArtifact(root, { name: 'engine.go', path: 'engine.go' }, false)).headers['content-type'],
    'text/x-go; charset=utf-8',
  )
  assert.equal(
    (await readArtifact(undefined, { name: 'readme.constructor', content: 'some text' }, false)).headers[
      'content-type'
    ],
    'text/plain; charset=utf-8',
  )
})
test(
  'spawn passes a literal filename to an installed opener',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { root } = await workspace(t)
    const stub = join(root, 'xdg-open')
    await writeFile(
      stub,
      '#!/usr/bin/env node\nrequire("node:fs").writeFileSync(__dirname + "/argv.json", JSON.stringify(process.argv.slice(2)))\n',
      { mode: 0o755 },
    )
    const original = process.env.PATH
    t.after(() => {
      process.env.PATH = original
    })
    process.env.PATH = root + ':' + original
    const name = join(root, "팀's report & figures (v2); 100%.md")
    await openWithSystem(name, 'open', 'linux')
    assert.deepEqual(JSON.parse(await readFile(join(root, 'argv.json'), 'utf8')), [name])
  },
)

test('Windows artifact paths stay inside the selected drive or UNC share', () => {
  const root = 'D:\\Work\\Team'
  for (const candidate of [
    'C:\\Work\\Team\\file.md',
    'D:relative\\file.md',
    '\\file.md',
    '..\\Team\\file.md',
    'out/../file.md',
    'D:\\Work\\TeamCopy\\file.md',
    'hidden/file.md:stream',
    '\\\\server\\other\\file.md',
    '\\\\?\\D:\\Work\\Team\\file.md',
    'NUL/file.md',
  ]) {
    assert.throws(
      () => projectPath(root, { name: win32.basename(candidate), path: candidate }, win32),
      { status: 404 },
      candidate,
    )
  }
  for (const base of [root, '\\\\server\\share\\Team']) {
    const input = base.toUpperCase() + '/docs/file.md'
    assert.equal(projectPath(base, { name: 'file.md', path: input }, win32), win32.normalize(input))
  }
})

test('previews resolve relative and absolute artifact locators against a Windows temp project', () => {
  const temp = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp'
  const realTemp = 'C:\\Users\\Runner Admin\\AppData\\Local\\Temp'
  const inspect = Object.assign(() => temp, { native: () => realTemp })
  const normalize = (name) => localLocation(name, 'win32', temp, inspect)
  const project = win32.join(temp, 'project')
  const expanded = win32.join(realTemp, 'project')
  for (const root of [project, expanded]) {
    const locate = (path) => projectPath(root, { name: 'report.txt', path }, win32, normalize)
    for (const input of [
      'docs/report.txt',
      project.toLowerCase() + '/docs/report.txt',
      expanded + '/docs/report.txt',
    ]) {
      assert.equal(locate(input), win32.join(expanded, 'docs', 'report.txt'))
    }
    for (const input of [project + 'Copy/report.txt', expanded + 'Copy/report.txt', '../outside/report.txt']) {
      assert.throws(() => locate(input), { status: 404 })
    }
  }
})
