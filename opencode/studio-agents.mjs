// Team files refer only to agents/<id>.md next to team.json.
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
let yaml
function parser() {
  if (!yaml) {
    const path = require.resolve('js-yaml', { paths: [
      dirname(fileURLToPath(import.meta.url)),
      fileURLToPath(new URL('../poc/.tools/opencode-v2', import.meta.url)),
    ] })
    yaml = require(path)
  }
  return yaml
}

const slug = /^[a-z0-9][a-z0-9_-]{0,127}$/
function sourceFile(ref, teamPath) {
  const path = resolve(dirname(teamPath), ref)
  try {
    if (realpathSync(path) === path && statSync(path).size <= 256 * 1024) {
      return readFileSync(path, 'utf8')
    }
  } catch { /* Only report the expected field, never the source or system error. */ }
  throw new Error('에이전트 Markdown 파일 경로와 크기를 확인하세요.')
}

export function expandAgents(team, teamPath, readAgent = ref => sourceFile(ref, teamPath)) {
  if (!team?.agents || typeof team.agents !== 'object' || Array.isArray(team.agents)) {
    throw new Error('팀의 agents 객체를 확인하세요.')
  }
  const agents = Object.create(null)
  const promptBodies = Object.create(null)
  for (const [id, source] of Object.entries(team.agents)) {
    if (typeof source !== 'string') {
      agents[id] = source
      continue
    }
    if (!slug.test(id) || source !== 'agents/' + id + '.md') {
      throw new Error('에이전트 파일 경로는 agents/<ID>.md 형식이어야 합니다.')
    }
    const document = readAgent(source)
    const parts = /^---[ \t]*\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)([\s\S]*)/m.exec(document)
    if (!parts || parts.index !== 0) throw new Error('에이전트 YAML 헤더를 --- 줄로 감싸세요.')
    try {
      const metadata = parser().load(parts[1], { schema: parser().JSON_SCHEMA })
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || Object.hasOwn(metadata, 'prompt')) {
        throw new Error()
      }
      agents[id] = metadata
    } catch {
      throw new Error('에이전트 파일의 YAML 필드와 문법을 확인하세요.')
    }
    promptBodies[id] = parts[2]
  }
  return { team: { ...team, agents }, promptBodies }
}

// The collector requests a projection over stdin, avoiding credential-bearing command arguments.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { compile, promptBody } = await import('./build-team-config.mjs')
    const request = JSON.parse(readFileSync(0, 'utf8'))
    const { team, promptBodies } = expandAgents(request.team, process.argv[2])
    Object.assign(promptBodies, request.bodies ?? {})
    const result = compile(team, { promptBodies, preview: true })
    let response
    if (request.op === 'read') {
      response = Object.entries(team.agents).map(([id, agent]) => {
        const { prompt, ...metadata } = agent
        return { id, ...metadata, prompt: promptBodies[id] ?? promptBody(prompt, 'prompt') }
      })
    } else if (request.op === 'preview') {
      response = { document: result.documents[request.id] }
    } else response = { ok: true }
    process.stdout.write(JSON.stringify(response))
  } catch (error) {
    // Only generator validation messages are suitable for a form. Never echo YAML snippets or JSON input.
    const message = error.message
    const safe = !message.includes('\n') && /^[\w.\[\]-]+ — [가-힣a-zA-Z0-9 {]/u.test(message)
    process.stderr.write(safe ? message.slice(message.indexOf(' — ') + 3) :
      /^[가-힣]/u.test(message) && !message.includes('\n') ? message : '팀 설정 파일의 항목과 문법을 확인하세요.')
    process.exitCode = 1
  }
}
