import { element, node } from './chat-view';
import { stackLight } from './stack-light';
import { isFinished } from './team';
import type { Assignment } from './team';
import type { Lot, RosterAgent, TeamMember } from './types';

type State = 'run' | 'idle' | 'down';
const labels: Record<State, string> = {run: '조사 중', idle: '대기', down: '실패'};

export class ShiftRoster {
  private states = new Map<string, State>();
  private rowsKey = '';
  stateFor = (name: string): State => this.states.get(name) ?? 'idle';

  update(members: TeamMember[], cards: Map<string, RosterAgent>, lots: Lot[], assignments: Assignment[], leader: string) {
    const states = new Map<string, State>();
    const busy = lots.some(lot => lot.active);
    const rows = members.map(member => {
      const tasks = assignments.filter(task => task.member.id === member.id);
      const task = tasks.findLast(task => !isFinished(task)) ?? tasks.at(-1);
      const working = task?.status === 'progress' || (member.id === leader && busy);
      const state: State = task?.status === 'failed' ? 'down' : working ? 'run' : 'idle';
      const name = cards.get(member.id)?.name;
      if (name) states.set(name, state);
      return {label: member.displayName ?? member.label, state, activity: task && !isFinished(task) ? task.title :
        member.id === leader && busy ? '질문 검토' : cards.get(member.id)?.model_id ?? ''};
    });
    const lastStates = this.states;
    this.states = states;
    const changed = states.size !== lastStates.size || [...states].some(([id,value]) => lastStates.get(id) !== value);
    if (changed) window.dispatchEvent(new Event('agent-office-state'));
    const key = JSON.stringify(rows);
    if (key !== this.rowsKey) {
      this.rowsKey = key;
      element('shift-count').textContent = rows.length + '명';
      element('shift-list').replaceChildren(...rows.map(({label, state, activity}) => {
        const row = node('li');
        const name = node('div');
        name.append(node('strong', label));
        if (activity) name.append(node('p', activity));
        row.append(stackLight(state, labels[state]), name, node('span', labels[state], 'shift-state'));
        return row;
      }));
    }
    const overall = element('run-state');
    const failed = !busy && lots.length > 0 && lots.at(-1)?.status === 'failed';
    const state = busy ? 'run' : failed ? 'down' : 'idle';
    if (overall.dataset.state !== state) {
      overall.dataset.state = state;
      const label = busy ? '조사 중' : failed ? '조사 실패' : '조사 대기';
      overall.replaceChildren(stackLight(state, label), node('span', label));
    }
  }
}
