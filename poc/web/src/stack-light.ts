export type LampState = 'run' | 'idle' | 'down' | 'pm';

/** Equipment-style status indicator. Its accessible name travels with the signal. */
export function stackLight(state: LampState, label: string) {
  const signal = document.createElement('span');
  signal.className = 'stack-light';
  signal.dataset.state = state;
  signal.setAttribute('role', 'img');
  signal.setAttribute('aria-label', label);
  signal.title = label;
  for (const level of ['run', 'idle', 'down']) {
    const lens = document.createElement('i');
    lens.className = 'lens-' + level;
    signal.append(lens);
  }
  return signal;
}
