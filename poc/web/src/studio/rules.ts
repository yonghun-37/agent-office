import type { ActivityRule } from '../office-config';

/** Only '*' is special. Match literal segments in order without regex backtracking. */
export function globMatcher(pattern: string) {
  const [prefix, ...segments] = pattern.split('*');
  if (!segments.length) return (name: string) => name === prefix;
  const suffix = segments.pop()!;
  return (name: string) => {
    if (!name.startsWith(prefix) || !name.endsWith(suffix)) return false;
    let position = prefix.length;
    for (const segment of segments) {
      const index = name.indexOf(segment, position);
      if (index < 0) return false;
      position = index + segment.length;
    }
    return position <= name.length - suffix.length;
  };
}

export interface Tool { server: string | null; tool: string; description: string }

export function toolKey(server: string | null | undefined, name: string) {
  const prefix = server && server.replace(/[^a-zA-Z0-9_-]/g, '_') + '_';
  return server ? server + ':' + (prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name) : name;
}

export function compileRule(pattern: string) {
  if (!pattern.startsWith('keyword:')) return globMatcher(pattern);
  const keyword = pattern.slice(8).trim().toLowerCase();
  return (key: string, description: string) =>
    !!keyword && (key.slice(key.indexOf(':') + 1) + ' ' + description).toLowerCase().includes(keyword);
}

export function testRules(rules: ActivityRule[], key: string, description = '') {
  return rules.findIndex(rule => compileRule(rule.match)(key, description));
}

const suggestions = [
  ['terminal', /query|sql|select/], ['library', /search|doc|retrieve/],
  ['glossary', /glossary|term/], ['histogram', /stat|hist/], ['anomaly', /anomaly|outlier/],
  ['validation', /validate|check/], ['catalog', /catalog|schema|table/],
] as const;

export function suggestActivity(tool: Tool) {
  const text = (tool.tool + ' ' + tool.description).toLowerCase();
  return suggestions.find(([, pattern]) => pattern.test(text))?.[0];
}

/** Put a specific assignment ahead of any broader rule which currently shadows it. */
export function assignRule(rules: ActivityRule[], key: string, activity: string, description = '') {
  const found = rules.find(rule => rule.match === key);
  const remaining = rules.filter(rule => rule.match !== key);
  const position = testRules(remaining, key, description);
  remaining.splice(position < 0 ? remaining.length : position, 0, {...found, match: key, activity});
  return remaining;
}
