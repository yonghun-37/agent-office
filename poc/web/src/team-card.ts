import { element, node } from './chat-view';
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

  constructor(private cards: Map<string, RosterAgent>, members: TeamMember[]) {
    this.update(cards, members);
    this.select.addEventListener('change', () => {
      this.origin = this.select;
      this.show(this.select.value);
    });
    const close = () => {
      this.origin?.focus({ preventScroll: true });
      this.show('');
    };
    element('agent-close').addEventListener('click', close);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !this.card.hidden) close();
    });
  }

  update(cards: Map<string, RosterAgent>, members: TeamMember[]) {
    this.cards = cards;
    this.card.hidden = true;
    this.select.replaceChildren(new Option('팀원 정보', ''));
    for (const member of members) {
      const agent = cards.get(member.id);
      if (agent) {
        const title = member.label === agent.name ? agent.name : member.label + ' · ' + agent.name;
        this.select.add(new Option(title, member.id));
      }
    }
    this.select.hidden = !cards.size;
  }

  memberButton(member: TeamMember) {
    const agent = this.cards.get(member.id);
    if (!agent) return;
    const button = node('button', undefined, 'agent-hit');
    button.type = 'button';
    button.setAttribute('aria-label', agent.name + ' 팀원 정보');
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
    element('agent-name').textContent = agent.name;
    element('agent-role').textContent = agent.role === 'leader' ? '리더' : '서브에이전트';
    element('agent-alias').textContent = agent.model_alias;
    element('agent-model').textContent = agent.model_id;
    element('agent-tools').replaceChildren(...(agent.tools.length ? agent.tools : ['없음']).map(tool => node('li', tool)));
    element('agent-delegates').textContent = agent.delegates_to.join(', ');
    element('agent-delegation').hidden = !agent.delegates_to.length;
  }
}
