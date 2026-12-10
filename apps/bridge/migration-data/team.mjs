// Reader for the archived v1 team schema. Used only by project migration.
import { readFileSync } from 'node:fs'

const schema = JSON.parse(readFileSync(new URL('./team.schema.json', import.meta.url), 'utf8'))
const reference = new RegExp(schema.$defs.reference.pattern)
const safeTools = new Set(['read', 'grep', 'glob', 'todowrite'])
const secretPaths = [
  '*.env*',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*id_rsa*',
  '*id_ed25519*',
  '*.git/*',
  '*.opencode/*',
  '*opencode.json*',
  '*.agent-office/*',
  'mcp:*',
]
const looksSecret =
  /(?:^|[^a-z0-9])(?:sk-[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9_]{8,}|github_pat_[a-z0-9_]+|xox[baprs]-[a-z0-9-]+|AKIA[A-Z0-9]{16}|eyJ[a-z0-9_-]+[.]eyJ[a-z0-9_-]+)/i
const credentialLiteral =
  /\b(?:authorization\s*:\s*(?:bearer|basic)\s+|(?:api[_-]?key|access[_-]?token|password|client[_-]?secret)\s*[:=]\s*["']?)[^\s"'`{}<>]{4,}/i
const sensitiveHeader = /auth|cookie|token|key|secret|pass|credential|signature|session/i

function invalid(key, reason) {
  throw new Error(`${key} — ${reason}`)
}

function validate(value, rule, key) {
  // All file references have already been expanded before checking the inline definition.
  if (rule.oneOf) return validate(value, rule.oneOf[1], key)
  if (rule.$ref) return validate(value, schema.$defs[rule.$ref.split('/').at(-1)], key)
  if (rule.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(key, 'JSON 객체를 입력하세요.')
    for (const field of rule.required ?? []) {
      if (!Object.hasOwn(value, field)) invalid(`${key}.${field}`, '필수 항목입니다.')
    }
    for (const [field, item] of Object.entries(value)) {
      if (looksSecret.test(field)) invalid(key || 'team', '비밀값 형태의 필드 이름을 사용할 수 없습니다.')
      const path = key ? `${key}.${field}` : field
      if (field === '__proto__' || field === 'prototype' || field === 'constructor')
        invalid(path, '예약된 이름입니다.')
      if (rule.propertyNames) validate(field, rule.propertyNames, path)
      const child = Object.hasOwn(rule.properties ?? {}, field)
        ? rule.properties[field]
        : rule.additionalProperties
      if (!child) invalid(path, '지원하지 않는 항목입니다.')
      validate(item, child, path)
    }
  } else if (rule.type === 'array') {
    if (!Array.isArray(value)) invalid(key, '목록을 입력하세요.')
    if (rule.uniqueItems && new Set(value).size !== value.length) invalid(key, '중복된 항목이 있습니다.')
    value.forEach((item, index) => validate(item, rule.items, `${key}[${index}]`))
  } else {
    if (typeof value !== rule.type) {
      const hint = {
        boolean: 'true 또는 false를 입력하세요.',
        number: '숫자를 입력하세요.',
        string: '문자열을 입력하세요.',
      }
      invalid(key, hint[rule.type])
    }
    if (
      rule.type === 'number' &&
      (!Number.isFinite(value) ||
        value < rule.minimum ||
        value > rule.maximum ||
        (rule.multipleOf === 1 && !Number.isInteger(value)))
    )
      invalid(key, '허용 범위의 숫자를 입력하세요.')
    if (typeof value === 'string' && !reference.test(value) && looksSecret.test(value)) {
      invalid(key, '비밀값은 환경 변수·파일 참조로 지정하세요.')
    }
    if (rule.enum && !rule.enum.includes(value)) invalid(key, `${rule.enum.join(', ')} 중 하나를 선택하세요.`)
    if (rule.pattern && !new RegExp(rule.pattern).test(value)) {
      invalid(
        key,
        rule === schema.$defs.reference
          ? '비밀값은 {env:변수} 또는 {file:/절대/경로}로 지정하세요.'
          : '값의 형식을 확인하세요.',
      )
    }
  }
}

function validateUrl(value, key) {
  if (reference.test(value)) return
  const url = URL.canParse(value) ? new URL(value) : null
  if (!url || !['http:', 'https:'].includes(url.protocol) || /[{}\s]/.test(value)) {
    invalid(key, 'HTTP(S) 주소 또는 전체 주소를 담은 환경 변수·파일 참조가 필요합니다.')
  }
  if (
    url.username ||
    url.password ||
    [...url.searchParams.keys()].some((name) => sensitiveHeader.test(name))
  ) {
    invalid(key, '인증 정보를 포함한 URL은 환경 변수·파일 참조로 지정하세요.')
  }
}

export function convertTeam(sourceTeam, { promptBodies = {}, preview = false } = {}) {
  const team = structuredClone(sourceTeam)
  for (const [alias, value] of Object.entries(team?.models ?? {})) {
    if (typeof value !== 'string') continue
    team.models[alias] = value.replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => {
      if (!/^OFFICE_LLM_MODEL(?:_[A-Z0-9_]+)?$/.test(name))
        invalid('models', '모델 참조는 OFFICE_LLM_MODEL 계열 변수로 지정하세요.')
      if (preview) return 'environment-model'
      const resolved = process.env[name]?.trim()
      if (!resolved) invalid(`models.${alias}`, `환경 변수 ${name}에 모델 ID를 지정하세요(.env 참고).`)
      return resolved
    })
  }
  validate(team, schema, '')
  const { agents, default_agent, models, providers } = team
  if (!Object.hasOwn(agents, default_agent) || agents[default_agent].role !== 'leader') {
    invalid('default_agent', '팀에 정의한 leader 이름을 지정하세요.')
  }

  if (Object.values(agents).filter((agent) => agent.role === 'leader').length !== 1) {
    invalid('agents', '리더를 정확히 한 명 지정하세요.')
  }
  if (team.fallback_model && !Object.hasOwn(models, team.fallback_model)) {
    invalid('fallback_model', '등록된 모델 별칭을 선택하세요.')
  }
  const nativeProviders = {}
  for (const [name, provider] of Object.entries(providers)) {
    validateUrl(provider.base_url, `providers.${name}.base_url`)
    const settings = { baseURL: provider.base_url }
    if (provider.api_key) settings.apiKey = provider.api_key
    nativeProviders[name] = { name, package: provider.package, settings, models: {} }
  }
  for (const [alias, model] of Object.entries(models)) {
    const slash = model.indexOf('/')
    const provider = model.slice(0, slash)
    const id = model.slice(slash + 1)
    if (['__proto__', 'prototype', 'constructor'].includes(id))
      invalid(`models.${alias}`, '예약된 모델 ID입니다.')
    if (!Object.hasOwn(providers, provider))
      invalid(`models.${alias}`, '정의된 공급자의 모델 ID를 지정하세요.')
    nativeProviders[provider].models[id] = { name: id }
  }

  const servers = {}
  for (const [name, { url, headers, enabled }] of Object.entries(team.mcp ?? {})) {
    const key = `mcp.${name}`
    validateUrl(url, key + '.url')
    for (const [header, value] of Object.entries(headers ?? {})) {
      const credential =
        sensitiveHeader.test(header) ||
        /^(Bearer|Basic)\s/i.test(value) ||
        /^(sk-|gh[pousr]_|eyJ)/.test(value)
      if (/[\r\n]/.test(value) || (credential && !reference.test(value.replace(/^(Bearer|Basic) /i, '')))) {
        invalid(key + '.headers.' + header, '인증 헤더 값은 환경 변수·파일 참조로 지정하세요.')
      }
    }
    servers[name] = {
      type: 'remote',
      url,
      oauth: false,
      ...(enabled === false && { disabled: true }),
      ...(headers && { headers }),
    }
  }

  const documents = {}
  for (const [name, agent] of Object.entries(agents)) {
    const key = `agents.${name}`
    if (!Object.hasOwn(models, agent.model)) invalid(key + '.model', 'models에 정의된 별칭이 필요합니다.')
    const model = preview ? sourceTeam.models[agent.model] : models[agent.model]
    if (
      [agent.name, agent.description].some(
        (value) => credentialLiteral.test(value ?? '') || /\{(?:file|env):[^{}]+\}/.test(value ?? ''),
      )
    ) {
      invalid(key, '이름과 설명에 비밀 참조를 넣을 수 없습니다.')
    }
    const delegates = agent.delegates_to ?? []
    const rules = [{ action: '*', resource: '*', effect: 'deny' }]
    for (const [index, tool] of agent.tools.entries()) {
      const server = Object.keys(servers).find(
        (id) => tool.startsWith(id + '_') && tool.length > id.length + 1,
      )
      if (tool === 'subagent') invalid(`${key}.tools[${index}]`, '위임 대상은 delegates_to에 지정하세요.')
      if (!server && (tool.includes('*') || (!safeTools.has(tool) && !agent.allow_write))) {
        invalid(
          `${key}.tools[${index}]`,
          '등록된 MCP 도구 또는 읽기 도구를 사용하세요. 기타 도구는 정확한 이름과 allow_write: true가 필요합니다.',
        )
      }
      rules.push({ action: tool, resource: '*', effect: 'allow' })
    }
    for (const delegate of delegates) {
      if (delegate === name || !Object.hasOwn(agents, delegate) || agents[delegate].role !== 'subagent') {
        invalid(key + '.delegates_to', '팀에 등록된 다른 subagent 이름을 지정하세요.')
      }
      rules.push({ action: 'subagent', resource: delegate, effect: 'allow' })
    }
    for (const resource of secretPaths) rules.push({ action: 'read', resource, effect: 'deny' })
    const rawBody = Object.hasOwn(promptBodies, name) ? promptBodies[name] : ''
    if (
      typeof rawBody !== 'string' ||
      looksSecret.test(rawBody) ||
      credentialLiteral.test(rawBody) ||
      /\{(?:file|env):[^{}]+\}/.test(rawBody)
    )
      invalid(key + '.prompt', '프롬프트에 비밀값이나 비밀 참조를 넣을 수 없습니다.')
    const variables = {
      team: Object.entries(agents)
        .map(([id, a]) => (a.name ? `${id} (${a.name})` : id))
        .join(', '),
      tools: agent.tools.join(', '),
      activities: (agent.activities ?? []).join(', '),
    }
    const body = rawBody.replace(/\{\{(team|tools|activities)\}\}/g, (_, token) => variables[token])
    const requestBody = {}
    if (agent.temperature !== undefined) requestBody.temperature = agent.temperature
    if (agent.max_tokens !== undefined) requestBody.max_tokens = agent.max_tokens
    documents[name] = [
      '---',
      'description: ' + JSON.stringify(agent.description ?? name),
      'mode: ' + (agent.role === 'leader' ? 'primary' : 'subagent'),
      'model: ' + JSON.stringify(model),
      ...(Object.keys(requestBody).length ? ['request: ' + JSON.stringify({ body: requestBody })] : []),
      'permissions:',
      ...rules.map((rule) => '  - ' + JSON.stringify(rule)),
      '---',
      '',
      body,
    ].join('\n')
  }

  const model = models[agents[default_agent].model]
  const config = {
    share: 'disabled',
    update: 'disable',
    default_agent,
    model,
    agents: { title: { model } },
    providers: nativeProviders,
    experimental: { todo: true },
    mcp: { servers, timeout: { catalog: 30000, execution: 30000 } },
  }
  return { config, documents }
}
