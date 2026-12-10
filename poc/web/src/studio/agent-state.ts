export interface StudioAgent {
  id: string;
  name: string;
  role: 'leader' | 'subagent';
  description: string;
  model: string;
  tools: string[];
  delegates_to: string[];
  character: string;
  suit: string;
  activities: string[];
  prompt: string;
  allow_write: boolean;
  temperature?: number;
  max_tokens?: number;
}

export class AgentDraft {
  agents: StudioAgent[];
  index = 0;

  private models: string[];

  constructor(agents: StudioAgent[], models: string[]) {
    this.models = models;
    this.agents = structuredClone(agents);
  }

  get current() { return this.agents[this.index]; }

  add() {
    let n = 1;
    while (this.agents.some(a => a.id === 'agent-' + n)) n++;
    this.index = this.agents.push({
      id: 'agent-' + n, name: '', role: this.agents.length ? 'subagent' : 'leader',
      description: '', model: this.models.includes('fast') ? 'fast' : this.models[0] ?? '',
      tools: [], delegates_to: [], character: 'generic', suit: 'generic-suit',
      activities: [], prompt: '', allow_write: false,
    }) - 1;
  }

  rename(id: string) {
    const old = this.current.id;
    this.current.id = id;
    for (const agent of this.agents) {
      agent.delegates_to = agent.delegates_to.map(target => target === old ? id : target);
    }
  }

  remove() {
    const [removed] = this.agents.splice(this.index, 1);
    for (const agent of this.agents) agent.delegates_to = agent.delegates_to.filter(id => id !== removed.id);
    this.index = Math.max(0, Math.min(this.agents.length - 1, this.index));
  }

  owner(activity: string) {
    return this.agents.find((agent, i) => i !== this.index && agent.activities.includes(activity));
  }
}
