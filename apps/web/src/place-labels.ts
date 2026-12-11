import type { Office } from '@agent-office/world/scene'

export const furnitureLabels: Record<string, string> = {
  meetingTable: '회의 테이블',
  screen: '회의용 화면',
  sofa: '소파',
  tea: '티 바',
  coffeeTable: '커피 테이블',
  chartBoard: '차트 보드',
  wallClock: '벽시계',
  waferPrint: '웨이퍼 포스터',
  binderBookcase: '바인더 책장',
  fileCabinet: '서류함',
  serverRack: '서버 랙',
  pinPartition: '게시판 파티션',
  officeCopier: '복합기',
  recycleBins: '분리수거함',
  vendingMachine: '자판기',
  floorLamp: '플로어 램프',
  loungeChair: '라운지 의자',
  staffLockers: '사물함',
  waterPurifier: '정수기',
  coatRack: '옷걸이',
  umbrellaStand: '우산꽂이',
  tallPalm: '야자 화분',
  plant: '화분',
  workstation: '워크스테이션',
  officeChair: '사무용 의자',
  desk: '책상',
}

export function placeLabel(office: Office, id?: string | null) {
  if (!id || !office.world) return
  const { items, bays, rooms } = office.world
  const item = items[id]
  if (item) {
    const label = item.label.trim()
    if (label && label !== id && !id.startsWith(label + '-')) return label
    return furnitureLabels[item.type] ?? rooms[item.room]?.label ?? '작업 장소'
  }
  return bays[id]?.label ?? rooms[id]?.label
}
