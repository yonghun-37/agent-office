import assert from 'node:assert/strict'
import test from 'node:test'
import { searchGuide } from '../src/help-guide.ts'

test('도움말은 현재 화면 안내를 먼저 보여주고 검색어를 제목과 설명에서 찾는다', () => {
  assert.equal(searchGuide('/reports?period=week', '')[0].title, '리포트')
  assert.equal(searchGuide('/settings/space?wizard=1', '')[0].title, '레이아웃 만들기')
  assert.equal(searchGuide('/replay/session-1', '')[0].title, '조사 다시 보기')
  assert.deepEqual(searchGuide('/reports', ' oHt ').map(item => item.title), ['OHT 라인 최적화'])
  assert.ok(searchGuide('/', 'HBM').some(item => item.title === '파트 칩과 질문 라우팅'))
  assert.equal(searchGuide('/theme', '')[0].link, '/theme')
  assert.equal(searchGuide('/', '일출')[0].title, '사무실 테마')
  assert.deepEqual(searchGuide('/settings/privacy', '검색되지 않는 단어'), [])
})

test('기본 팀 도움말에서 에이전트 설정과 기본 인원수를 확인할 수 있다', () => {
  const [topic] = searchGuide('/settings/agents', '기본 팀 만들기')
  assert.equal(topic.link, '/settings/agents')
  assert.match(topic.description, /5명/)
})
