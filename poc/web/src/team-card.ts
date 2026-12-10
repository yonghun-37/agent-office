import { stackLight } from './stack-light';
import { element, node } from './chat-view';
import { agentOptionLabels, teamCardNames } from './office-config';
import type { RosterAgent, TeamMember, TeamRoster } from './types';

export async function loadRoster(): Promise<TeamRoster | undefined> {
  try {
    const response = await fetch('/team', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3000) });
    if (response.ok) {
      const roster = await response.json();
      if (Array.isArray(roster?.agents)) return roster;
    }
  } catch { /* Existing collectors can serve the office without a roster. */ }
}

export class TeamCard {
  private card = element('agent-card');
  private select = element<HTMLSelectElement>('agent-select');
  private origin?: HTMLElement;
  private names = new Map<string, string>();

  constructor(private cards: Map<string, RosterAgent>, members: TeamMember[], private stateFor: (id: string) => 'run' | 'idle' | 'down') {
    window.addEventListener('agent-office-state', () => { if (!this.card.hidden) this.show(this.select.value); });
    this.update(cards, members);
    this.select.addEventListener('change', () => {
      this.origin = this.select;
      this.show(this.select.value);
    });
    const close = () => {
      (this.origin?.isConnected ? this.origin : this.select).focus({ preventScroll: true });
      this.show('');
    };
    element('agent-close').addEventListener('click', close);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !this.card.hidden) close();
    });
  }

  update(cards: Map<string, RosterAgent>, members: TeamMember[]) {
    const selected = this.card.hidden ? '' : this.select.value;
    this.cards = cards;
    this.names = teamCardNames(cards, members);
    const options = members.flatMap(member => {
      const agent = cards.get(member.id);
      if (!agent) return [];
      const label = member.displayName ?? (member.label === agent.name ? agent.name : member.label + ' (' + agent.name + ')');
      return [{ label, id: agent.name, memberId: member.id }];
    });
    const labels = agentOptionLabels(options);
    this.select.replaceChildren(new Option('팀원 정보', ''));
    options.forEach((option, i) => this.select.add(new Option(labels[i], option.memberId)));
    this.select.hidden = !cards.size;
    this.show(cards.has(selected) ? selected : '');
  }

  memberButton(member: TeamMember) {
    const agent = this.cards.get(member.id);
    if (!agent) return;
    const button = node('button', undefined, 'agent-hit');
    button.type = 'button';
    button.setAttribute('aria-label', (member.displayName ?? agent.name) + ' 팀원 정보');
    button.setAttribute('aria-controls', this.card.id);
    button.append(node('span'));
    const preview = () => { this.origin = button; this.show(member.id); };
    button.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') preview(); });
    button.addEventListener('focus', preview);
    button.addEventListener('click', preview);
    return button;
  }

  private show(id: string) {
    const agent = this.cards.get(id);
    this.select.value = id;
    this.card.hidden = !agent;
    if (!agent) return;
    const state = this.stateFor(agent.name);
    element('agent-lamp').replaceChildren(stackLight(state, state === 'run' ? '조사 중' : state === 'down' ? '실패' : '대기'));
    element('agent-name').textContent = this.names.get(agent.name) ?? agent.name;
    element('agent-role').textContent = agent.role === 'leader' ? '리더' : '서브에이전트';
    element('agent-alias').textContent = agent.model_alias;
    element('agent-model').textContent = agent.model_id;
    element('agent-tools').replaceChildren(...(agent.tools.length ? agent.tools : ['없음']).map(tool => node('li', tool)));
    element('agent-delegates').textContent = agent.delegates_to.map(name => this.names.get(name) ?? name).join(', ');
    element('agent-delegation').hidden = !agent.delegates_to.length;
  }
}
