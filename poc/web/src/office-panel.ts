import { agentChoiceKey, type AgentChoice, type OfficeConfig } from './office-config.ts';
import type { StepEvent, TeamMember, TeamRoster } from './types';

const defaultAgents = ['leader', 'query', 'steward', 'research', 'structure'];

function sameChoice(a: AgentChoice, b: AgentChoice) {
  return a.role === b.role && a.activities.length === b.activities.length &&
    a.activities.every(id => b.activities.includes(id));
}

export class PanelChoices {
  private officeIds: Set<string>;
  private observed = new Set<string>();
  private pending = new Map<string, AgentChoice>();
  private saved = new Map<string, AgentChoice>();
  private roster?: TeamRoster;
  private roleForAgent: (name: string) => string;

  constructor(config: OfficeConfig, roster: TeamRoster | undefined, roleForAgent: (name: string) => string,
    officeIds = new Set(defaultAgents)) {
    this.officeIds = officeIds;
    this.roster = roster;
    this.roleForAgent = roleForAgent;
    this.refresh(config);
  }

  private canonical(name: string) {
    return agentChoiceKey(name, this.roster?.default_agent, this.officeIds);
  }

  get names() {
    return [...new Set([
      ...this.officeIds,
      ...(this.roster?.agents ?? []).map(agent => this.canonical(agent.name)),
      ...this.saved.keys(), ...this.observed, ...this.pending.keys(),
    ])];
  }

  observe(event: StepEvent) {
    const count = this.observed.size;
    if (event.agent_id) this.observed.add(event.agent_id === 'opencode' ? 'leader' : this.canonical(event.agent_id));
    if (event.subagent_type) this.observed.add(this.canonical(event.subagent_type));
    return this.observed.size !== count;
  }

  refresh(config: OfficeConfig) {
    this.saved = new Map(Object.entries(config.choices));
    for (const [name, choice] of this.pending) this.set(name, choice);
  }

  private baseline(name: string): AgentChoice {
    return this.saved.get(name) ?? { role: this.roleForAgent(name), activities: [] };
  }

  get(name: string) { return this.pending.get(name) ?? this.baseline(name); }

  set(name: string, choice: AgentChoice) {
    if (sameChoice(choice, this.baseline(name))) this.pending.delete(name);
    else this.pending.set(name, choice);
  }

  owner(activity: string, except?: string) {
    return this.names.find(name => name !== except && this.get(name).activities.includes(activity));
  }

  get dirty() { return this.pending.size > 0; }

  payload(): Record<string, AgentChoice> { return Object.fromEntries([...this.saved, ...this.pending]); }
}

function element<T extends HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

function referenceRow(source: string, target?: string) {
  const item = document.createElement('li');
  const code = document.createElement('code');
  code.textContent = source;
  item.append(code);
  if (target) {
    const name = document.createElement('span');
    name.textContent = target;
    item.append(name);
  }
  return item;
}

export class OfficePanel {
  private dialog = element<HTMLDialogElement>('office-panel');
  private agent = element<HTMLSelectElement>('office-agent');
  private role = element<HTMLSelectElement>('office-role');
  private activities = element<HTMLFieldSetElement>('office-activities');
  private saveButton = element<HTMLButtonElement>('office-save');
  private status = element('office-status');
  private choices: PanelChoices;
  private config: OfficeConfig;
  private members: Map<string, TeamMember>;
  private roster?: TeamRoster;
  private onSaved: (config: OfficeConfig) => void;
  private saving = false;

  constructor(config: OfficeConfig, members: TeamMember[], roster: TeamRoster | undefined,
    roleForAgent: (name: string) => string, onSaved: (config: OfficeConfig) => void) {
    this.config = config;
    this.members = new Map(members.map(member => [member.id, member]));
    this.roster = roster;
    this.onSaved = onSaved;
    this.choices = new PanelChoices(config, roster, name => {
      const role = roleForAgent(name);
      return this.members.has(role) ? role : 'generic';
    }, new Set(members.filter(member => !member.home).map(member => member.id)));
    this.role.replaceChildren(...members.map(member =>
      new Option(member.label === member.badge ? member.label : member.label + ' · ' + member.badge, member.id)));
    const open = element<HTMLButtonElement>('office-open');
    open.hidden = false;
    open.addEventListener('click', () => this.dialog.showModal());
    element('office-close').addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('close', () => open.focus());
    this.agent.addEventListener('change', () => this.renderChoice());
    this.role.addEventListener('change', () => this.edit());
    this.activities.addEventListener('change', () => this.edit());
    element('office-form').addEventListener('submit', event => {
      event.preventDefault();
      void this.save();
    });
    this.renderAgents();
    this.renderActivities();
    this.renderReferences();
    this.renderChoice();
    this.showStatus();
  }

  observe(event: StepEvent) {
    if (this.choices.observe(event)) this.renderAgents();
  }

  refresh(config: OfficeConfig) {
    const previous = this.config;
    const wasDirty = this.choices.dirty;
    this.config = config;
    this.choices.refresh(config);
    this.renderAgents();
    if (JSON.stringify(config.catalog) !== JSON.stringify(previous.catalog)) this.renderActivities();
    if (JSON.stringify([config.mapping, config.unmapped, config.catalog]) !==
        JSON.stringify([previous.mapping, previous.unmapped, previous.catalog])) this.renderReferences();
    this.renderChoice();
    if (config.editable !== previous.editable || wasDirty !== this.choices.dirty) this.showStatus();
  }

  private agentLabel(name: string) {
    if (name === 'leader' && this.roster?.default_agent) return '리더 · ' + this.roster.default_agent;
    const label = this.members.get(name)?.label;
    return label ? label + ' · ' + name : name.replace(/^agent:/, '');
  }

  private renderAgents() {
    const names = this.choices.names;
    if (names.length === this.agent.options.length && names.every((name, i) => this.agent.options[i].value === name)) return;
    const selected = this.agent.value;
    this.agent.replaceChildren(...names.map(name => new Option(this.agentLabel(name), name)));
    this.agent.value = names.includes(selected) ? selected : 'leader';
  }

  private renderActivities() {
    const list = this.activities.querySelector('.office-activity-list')!;
    list.replaceChildren(...this.config.catalog.map(activity => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = activity.id;
      const name = document.createElement('span');
      name.textContent = activity.label;
      label.append(box, name, document.createElement('small'));
      return label;
    }));
  }

  private renderReferences() {
    const labels = new Map(this.config.catalog.map(activity => [activity.id, activity.label]));
    const mapping = this.config.mapping.map(rule => {
      const activity = labels.get(rule.activity) ?? rule.activity;
      const row = referenceRow(rule.match, rule.label && rule.label !== activity ? activity + ' · ' + rule.label : activity);
      const motionLabels: Record<string, string> = { working: '작업', success: '성공', error: '오류' };
      const motions = Object.entries(rule.motions ?? {}).map(([key, clip]) => motionLabels[key] + ' ' + clip);
      if (motions.length) {
        const extra = document.createElement('small');
        extra.textContent = motions.join(' · ');
        row.append(extra);
      }
      return row;
    });
    const unknown = this.config.unmapped.map(({server, tool}) => referenceRow(server ? server + ':' + tool : tool));
    element('office-unknown-count').textContent = String(unknown.length);
    for (const [id, rows, empty] of [
      ['office-mapping', mapping, '등록한 연결이 없습니다.'],
      ['office-unmapped', unknown, '관측된 미매핑 도구가 없습니다.'],
    ] as const) {
      const message = document.createElement('li');
      message.textContent = empty;
      element(id).replaceChildren(...(rows.length ? rows : [message]));
    }
  }

  private renderChoice() {
    const choice = this.choices.get(this.agent.value);
    this.role.value = choice.role;
    const member = this.members.get(choice.role);
    const badge = element('office-role-badge');
    badge.textContent = member?.badge ?? '';
    badge.style.setProperty('--member', member?.color ?? 'transparent');
    this.role.disabled = this.activities.disabled = !this.config.editable || this.saving;
    for (const box of this.activities.querySelectorAll('input')) {
      box.checked = choice.activities.includes(box.value);
      const owner = this.choices.owner(box.value, this.agent.value);
      box.disabled = Boolean(owner) && !box.checked;
      box.parentElement!.querySelector('small')!.textContent = owner ? this.agentLabel(owner) + ' 담당' : '';
    }
    this.saveButton.disabled = this.saving || !this.config.editable || !this.choices.dirty;
    this.saveButton.textContent = this.saving ? '저장 중…' : '변경 저장';
  }

  private edit() {
    this.choices.set(this.agent.value, {
      role: this.role.value,
      activities: Array.from(this.activities.querySelectorAll<HTMLInputElement>('input:checked'), box => box.value),
    });
    this.renderChoice();
    this.showStatus();
  }

  private showStatus(message?: string) {
    this.status.textContent = message ?? (!this.config.editable ? '읽기 전용입니다.' :
      this.choices.dirty ? '저장하지 않은 변경이 있습니다.' : '');
  }

  private async save() {
    if (!this.config.editable || this.saving || !this.choices.dirty) return;
    this.saving = true;
    this.renderChoice();
    this.showStatus('팀 구성을 저장하는 중입니다.');
    try {
      const response = await fetch('/office/config', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ choices: this.choices.payload() }), redirect: 'error',
      });
      if (!response.ok) {
        const error = await response.json().catch(() => undefined);
        this.showStatus(typeof error?.detail === 'string' ? error.detail : '팀 구성을 저장하지 못했습니다. 다시 시도하세요.');
        return;
      }
      const saved: OfficeConfig = await response.json();
      this.refresh(saved);
      this.showStatus('팀 구성을 저장했습니다.');
      this.onSaved(saved);
    } catch {
      this.showStatus('팀 구성을 저장하지 못했습니다. 연결을 확인하고 다시 시도하세요.');
    } finally {
      this.saving = false;
      this.renderChoice();
    }
  }
}
