import * as THREE from 'three';
import type { Airlock } from './airlock';
import type { TeamCharacter } from './models';
import type { Position } from './types';
import { hasStationSeat } from './props/catalog.ts';
import type { PropType } from './props/catalog';
import { Seat, Stride, showerPose, workstationPose } from './character-motion.ts';

export type PassagePhase = 'office' | 'badge' | 'outer-in' | 'shower' | 'gown' | 'inner-in' |
  'stocker' | 'pickup' | 'carry' | 'to-tool' | 'data' | 'return' | 'exit-badge' | 'inner-out' | 'exit-shower' | 'ungown' | 'outer-out';

export const phaseLabel: Partial<Record<PassagePhase, string>> = {
  badge: '출입증 확인', 'outer-in': '외부 문 열림', shower: '에어샤워 작동', gown: '방진복 착용',
  'exit-badge': '퇴실 태그', 'exit-shower': '퇴실 에어샤워',
  'inner-in': '내부 문 열림', 'inner-out': '퇴실 중', ungown: '사무복 환복', 'outer-out': '외부 문 열림',
};

/** The operator remains the actual team member. Reverse the visited aisle on recall. */
export class AnalystPassage {
  phase: PassagePhase = 'office';
  private elapsed = 0;
  private point = 0;
  private route: THREE.Vector3[] = [];
  private entry = new THREE.Vector3();
  private stride = new Stride();
  private seat = new Seat();
  private yaw = Math.PI;
  private handlesFoup = false;
  private seatedStation = false;
  private suit = false;

  private airlock: Airlock;
  private aisle: Position[];

  constructor(airlock: Airlock, aisle: Position[]) {
    this.airlock = airlock;
    this.aisle = aisle;
  }

  place(actor: TeamCharacter, reduced: boolean, stationType?: PropType, spot?: Position, yaw = 0) {
    this.entry.copy(actor.object.position);
    this.route = this.aisle.map(p => new THREE.Vector3(...p));
    if (spot && !this.route.at(-1)!.equals(new THREE.Vector3(...spot))) this.route.push(new THREE.Vector3(...spot));
    this.yaw = Math.PI + yaw;
    this.seatedStation = hasStationSeat(stationType);
    this.handlesFoup = stationType === 'queryTool' && this.route.length > 1;
    this.suit = reduced;
    actor.setSuit(this.suit);
    this.seat = new Seat();
    this.point = reduced ? this.route.length - 1 : 0;
    if (reduced) actor.object.position.copy(this.route[this.point]);
    this.begin(reduced ? 'data' : 'badge');
  }

  private begin(phase: PassagePhase) {
    this.phase = phase;
    this.elapsed = 0;
  }

  update(actor: TeamCharacter, inside: boolean, fast: boolean, time: number, dt: number, reduced: boolean,
    work: string, reaction?: string, catchingUp = false) {
    const root = actor.object;
    const center = this.airlock.root.position;
    const rate = catchingUp ? 7.5 : fast ? 2.75 : 1.8;
    const walk = fast ? 'walk_fast' : 'walk';
    if (reduced && this.phase !== 'data' && inside) {
      this.point = this.route.length - 1;
      root.position.copy(this.route[this.point]);
      this.suit = true;
      this.begin('data');
    } else if (reduced && !inside) {
      root.position.copy(this.entry);
      this.suit = false;
      this.begin('office');
    }
    let clip: string = 'idle';
    let playback = 1;
    let progress = 1;
    let next: PassagePhase | undefined;
    const transition = this.seat.pose(inside && this.phase === 'data' && this.seatedStation, time / 1000, reduced);
    if (!inside && !transition) {
      if (this.phase === 'data' || this.phase === 'stocker' || this.phase === 'pickup' ||
          this.phase === 'carry' || this.phase === 'to-tool') {
        if (this.phase !== 'data' && this.phase !== 'pickup') this.point = Math.max(0, this.point - 1);
        this.begin('return');
      } else if (this.phase === 'badge') this.begin('office');
    }

    const move = (target: THREE.Vector3, carrying = false) => {
      const gait = carrying ? 'walk_fast' : walk;
      clip = carrying ? 'carry_walk' : gait;
      playback = rate;
      const dx = target.x - root.position.x, dz = target.z - root.position.z;
      const left = Math.hypot(dx, dz);
      const distance = reduced ? left : this.stride.step(gait, dt, rate, root.scale.x);
      if (left > 1e-5) root.rotation.y = Math.atan2(dx, dz);
      if (distance >= left) {
        root.position.copy(target);
        return true;
      }
      root.position.x += dx * distance / left;
      root.position.z += dz * distance / left;
      return false;
    };

    switch (this.phase) {
      case 'exit-badge':
      case 'exit-shower':
      case 'badge':
      case 'shower':
      case 'gown':
      case 'ungown': {
        const phase = this.phase === 'exit-badge' ? 'badge' : this.phase === 'exit-shower' ? 'shower' :
          this.phase === 'ungown' ? 'gown' : this.phase;
        const duration = { badge: 50 / 24, shower: 4, gown: 64 / 24 }[phase];
        const entering = this.phase !== 'ungown' && !this.phase.startsWith('exit-');
        playback = catchingUp && !entering ? 3 : fast ? 1.5 : 1;
        this.elapsed += dt * playback;
        progress = Math.min(1, this.elapsed / duration);
        const pose = showerPose(phase, progress, entering);
        clip = pose.clip;
        this.suit = pose.suit;
        root.rotation.y = .45;
        if (progress === 1) {
          if (phase === 'badge') next = entering ? 'outer-in' : 'inner-out';
          else if (phase === 'shower') next = entering ? 'gown' : 'ungown';
          else next = entering ? 'inner-in' : 'outer-out';
        }
        break;
      }
      case 'outer-in': if (move(center)) next = 'shower'; break;
      case 'inner-in':
        if (move(this.route[0])) {
          this.point = Math.min(1, this.route.length - 1);
          next = this.handlesFoup ? 'stocker' : 'to-tool';
        }
        break;
      case 'stocker': if (move(this.route[this.point])) next = 'pickup'; break;
      case 'pickup':
        this.elapsed += dt;
        root.rotation.y = Math.PI;
        clip = 'carry_box';
        if (this.elapsed >= .85 || reduced) {
          this.point = Math.min(this.point + 1, this.route.length - 1);
          next = 'carry';
        }
        break;
      case 'carry':
      case 'to-tool':
        if (move(this.route[this.point], this.phase === 'carry')) {
          if (this.point === this.route.length - 1) next = 'data';
          else this.point++;
        }
        break;
      case 'data':
        root.rotation.y = this.yaw;
        clip = transition ?? (reaction ? (this.seatedStation ? 'seated:' : '') + reaction :
          workstationPose(work, this.seatedStation));
        break;
      case 'return':
        if (move(this.route[this.point])) {
          if (this.point === 0) next = 'exit-badge';
          else this.point--;
        }
        break;
      case 'inner-out': if (move(center)) next = 'exit-shower'; break;
      case 'outer-out': if (move(this.entry)) next = 'office'; break;
    }
    if (clip !== 'carry_walk' && clip !== 'walk_fast' && clip !== 'walk') this.stride.reset();
    actor.setSuit(this.suit);
    actor.setState(clip, playback);
    actor.setProp(clip === 'carry_box' || clip === 'carry_walk' ? 'foup' : null);
    actor.tick(dt);
    // Door crossings follow the actual walk, including slow frames and reduced motion.
    if (this.phase.startsWith('inner') || this.phase.startsWith('outer')) progress = .5;
    this.airlock.update(this.phase, progress, time, reduced);
    if (next) this.begin(next);
  }
}
