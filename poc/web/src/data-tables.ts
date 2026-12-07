import type { Artifact } from './types';

// A public SQL preview can be truncated or omitted. Only a known relation is
// allowed to select a labeled FOUP; an unidentified source uses the common one.
export function tableFor(artifact: Pick<Artifact, 'sql' | 'title'> | null | undefined, tables: readonly string[]) {
  if (!artifact) return undefined;
  const catalog = new Set(tables);
  const sql = (artifact.sql ?? '')
    .replace(/'(?:''|\\.|[^'\\])*'|\/\*[\s\S]*?(?:\*\/|$)|--[^\n]*|#[^\n]*/g, ' ')
    .replace(/["`]/g, '').toLowerCase();
  for (const match of sql.matchAll(/\b(?:from|join)\s+(?:([a-z_]\w*)\s*\.\s*)?([a-z_]\w*)/g)) {
    if ((!match[1] || match[1] === 'fab') && catalog.has(match[2])) return match[2];
  }
  for (const token of artifact.title.toLowerCase().match(/[a-z_][a-z_0-9]*/g) ?? []) {
    if (catalog.has(token)) return token;
  }
  return undefined;
}
