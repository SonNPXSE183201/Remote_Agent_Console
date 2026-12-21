import type { AgentKind, SessionSummary } from '@rac/shared';

// Walk each direction separately. Descending from an inactive ancestor would
// pull in completed sibling branches that have no active work.
export function activeDelegations(sessions: SessionSummary[]) {
  const byId = new Map(sessions.map(s => [s.id, s]));
  const children = new Map<string, string[]>();
  const active: string[] = [];
  for (const s of sessions) {
    if (['running', 'waiting', 'approval'].includes(s.status)) active.push(s.id);
    if (!s.parentSessionId) continue;
    const group = children.get(s.parentSessionId) ?? [];
    group.push(s.id);
    children.set(s.parentSessionId, group);
  }
  const keep = new Set<string>();
  for (const id of active) {
    let cursor = byId.get(id);
    while (cursor && !keep.has(cursor.id)) {
      keep.add(cursor.id);
      cursor = cursor.parentSessionId ? byId.get(cursor.parentSessionId) : undefined;
    }
  }
  const descendants = new Set(active);
  for (const id of descendants) {
    for (const child of children.get(id) ?? []) descendants.add(child);
  }
  return sessions.filter(s => keep.has(s.id) || descendants.has(s.id));
}

export interface TimelineBar { session: SessionSummary; start: number; end: number; lane: number }
export interface AgentLanes { agent: AgentKind; bars: TimelineBar[]; laneCount: number }
export function stackLanes(sessions: SessionSummary[], rangeStart: number, rangeEnd: number, minimumDuration = 0): AgentLanes[] {
  return (['claude', 'codex', 'agy'] as const).map(agent => {
    const ends: number[] = [];
    const bars = sessions.filter(s => s.agent === agent).map(session => {
      const updated = Date.parse(session.updatedAt);
      const started = Date.parse(session.startedAt || session.updatedAt);
      const rawStart = Number.isFinite(started) ? Math.min(started, updated) : updated;
      const rawEnd = Math.max(updated, rawStart + 60000);
      const start = Math.max(rangeStart, rawStart);
      const end = Math.min(rangeEnd, rawEnd);
      return { session, start, end, lane: 0 };
    }).filter(bar => Number.isFinite(bar.start) && Number.isFinite(bar.end) && bar.end > rangeStart && bar.start < rangeEnd && bar.end > bar.start)
      .sort((a, b) => a.start - b.start || a.end - b.end || a.session.id.localeCompare(b.session.id));
    for (const bar of bars) {
      const displayStart = Math.min(bar.start, rangeEnd - minimumDuration);
      let lane = ends.findIndex(end => end <= displayStart);
      if (lane < 0) lane = ends.length;
      ends[lane] = Math.max(bar.end, Math.min(rangeEnd, displayStart + minimumDuration)); bar.lane = lane;
    }
    return { agent, bars, laneCount: Math.max(1, ends.length) };
  });
}
export interface DelegationNode { session: SessionSummary; x: number; y: number; depth: number }
export interface DelegationEdge { from: string; to: string }
export const GRAPH_NODE_WIDTH = 220;
export const GRAPH_NODE_HEIGHT = 104;
export function delegationLayout(sessions: SessionSummary[]) {
  const unique = [...new Map(sessions.map(s => [s.id, s])).values()].sort((a, b) => Date.parse(a.startedAt || a.updatedAt) - Date.parse(b.startedAt || b.updatedAt) || a.id.localeCompare(b.id));
  const ids = new Set(unique.map(s => s.id));
  const parents = new Map<string, string>();
  for (const session of unique) {
    const parent = session.parentSessionId;
    if (!parent || !ids.has(parent) || parent === session.id) continue;
    let ancestor: string | undefined = parent;
    const visited = new Set([session.id]);
    while (ancestor && !visited.has(ancestor)) { visited.add(ancestor); ancestor = parents.get(ancestor); }
    if (!ancestor) parents.set(session.id, parent);
  }
  const depths = new Map<string, number>();
  const getDepth = (id: string): number => {
    if (depths.has(id)) return depths.get(id)!;
    const chain: string[] = []; let cursor = id;
    while (!depths.has(cursor) && parents.has(cursor)) { chain.push(cursor); cursor = parents.get(cursor)!; }
    let depth = depths.get(cursor) ?? 0; depths.set(cursor, depth);
    for (const child of chain.reverse()) depths.set(child, ++depth);
    return depths.get(id)!;
  };
  unique.forEach(s => getDepth(s.id));
  const layers = new Map<number, SessionSummary[]>();
  unique.forEach(session => { const depth = depths.get(session.id)!; const layer = layers.get(depth) ?? []; layer.push(session); layers.set(depth, layer); });
  const maxRows = Math.max(1, ...[...layers.values()].map(layer => layer.length));
  const height = maxRows * 140 + 32;
  const nodes: DelegationNode[] = [];
  layers.forEach((layer, depth) => layer.forEach((session, row) => nodes.push({ session, depth, x: 16 + depth * 300, y: 16 + row * 140 + (maxRows - layer.length) * 70 })));
  const edges: DelegationEdge[] = [...parents].map(([to, from]) => ({ from, to }));
  const width = (Math.max(0, ...layers.keys()) + 1) * 300 - 48;
  return { nodes, edges, width, height };
}
