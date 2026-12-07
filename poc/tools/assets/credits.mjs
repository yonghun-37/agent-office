import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const license = ['CC0 1.0 Universal', 'https://creativecommons.org/publicdomain/zero/1.0/'];
const date = '2026-12-07';
const columns = ['File', 'Original title', 'Author', 'URL', 'Exact license', 'Modifications', 'Date'];
const changes = {
  'office-chair': '팔걸이 의자를 0.85 m 높이로 조정하고 사무실 팔레트로 재색상화',
  receiving: '재색상화, 선반·컨베이어·콘솔 조합, FOUP 기본 도형 추가',
  aoi: '재색상화, 스캔 터널·컨베이어 조합, 카메라와 웨이퍼 스테이지 추가',
  equip: '재색상화, 로봇 팔 관절 포즈 조정, 보호창과 콘솔 추가',
  'wire-bond': '재색상화, 장비와 콘솔 조합, 헤드·스풀·XY 스테이지 추가',
  mold: '재색상화, 프레스·콘솔·컨베이어 조합, 금형과 패키지 스트립 추가',
  'final-test': '재색상화, 장비·콘솔 조합, 테스트 헤드와 PASS/FAIL 트레이 추가',
  shipping: '재색상화, 포장대·도크·컨베이어·상자 조합, 릴 추가',
  'idle-bay': '재색상화, 대기 콘솔·의자·보관함 배치',
  'cleanroom-shell': '재색상화, 타일·후면 벽·모노레일 반복 배치, OHT 호이스트 추가',
};

export async function writeCredits(root, sources, recipes) {
  const rows = [];
  function row(name, pack, modifications) {
    const { title, author, url } = sources[pack];
    rows.push([`assets/${name}.glb`, title, author, [url, url], license, modifications, date]);
  }
  for (const [name, parts] of Object.entries(recipes)) {
    for (const pack of new Set(parts.filter(part => part.model).map(part => part.model.split('/')[0]))) {
      row(name, pack, changes[name]);
    }
  }
  row('operator', 'adventurers', '오프화이트 아틀라스, 망토 제거, 1.55 m로 조정');
  row('operator', 'animations', 'Rig_Medium 클립 5개를 본 이름으로 연결하고 상태명으로 변경, 실패는 Hit_A');
  row('airlock', 'airlock', 'LOD2, KTX2 → PNG, 0.67배 축소, 문 노드 유지');

  const intro = '모든 GLB는 미터 단위와 바닥 중앙 원점을 사용합니다. 배포본은 Meshopt로 압축했습니다.';
  const md = cell => Array.isArray(cell) ? `[${cell[0]}](${cell[1]})` : cell;
  const markdown = [
    '# Third-party assets', '', intro, '',
    `| ${columns.join(' | ')} |`,
    `| ${columns.map(() => '---').join(' | ')} |`,
    ...rows.map(cells => `| ${cells.map(md).join(' | ')} |`), '',
  ].join('\n');
  const html = cell => Array.isArray(cell) ? `<a href="${cell[1]}">${cell[0]}</a>` : cell;
  const page = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Asset credits | Agent Office</title>
  <style>
    body { margin: 2rem auto; padding: 0 1rem; max-width: 78rem; font: 15px/1.55 system-ui, sans-serif; color: #203d53; }
    .table { overflow-x: auto; }
    table { border-collapse: collapse; width: 100%; }
    th, td { border-bottom: 1px solid #cedae2; padding: .65rem; text-align: left; vertical-align: top; }
    th { background: #edf2f5; }
    a { color: #215e72; overflow-wrap: anywhere; }
  </style>
</head>
<body>
  <a href="./">Agent Office</a>
  <h1>Asset credits</h1>
  <p>${intro}</p>
  <div class="table"><table>
    <thead><tr>${columns.map(cell => `<th scope="col">${cell}</th>`).join('')}</tr></thead>
    <tbody>
${rows.map(cells => `      <tr>${cells.map(cell => `<td>${html(cell)}</td>`).join('')}</tr>`).join('\n')}
    </tbody>
  </table></div>
</body>
</html>
`;
  await writeFile(join(root, 'THIRD_PARTY_ASSETS.md'), markdown);
  await writeFile(join(root, 'web/public/asset-credits.html'), page);
}
