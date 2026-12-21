import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@rac/shared';
import { activeDelegations, delegationLayout, GRAPH_NODE_HEIGHT, GRAPH_NODE_WIDTH, stackLanes } from './layout';
const hour = 3600000;
const session = (id: string, start: number, end: number, extra: Partial<SessionSummary> = {}): SessionSummary => ({ id, nativeId: id, agent: 'codex', title: id, status: 'done', live: false, startedAt: new Date(start * hour).toISOString(), updatedAt: new Date(end * hour).toISOString(), ...extra });
describe('timeline lane stacking', () => {
  it('stacks overlapping sessions and reuses an ended lane', () => {
    const group = stackLanes([session('c', 3, 4), session('b', 1, 3), session('a', 0, 2)], 0, 5 * hour)[1];
    expect(group.bars.map(b => [b.session.id, b.lane])).toEqual([['a', 0], ['b', 1], ['c', 0]]);
    expect(group.laneCount).toBe(2);
  });
  it('separates agents, clips spanning sessions, excludes old/future/invalid dates', () => {
    const groups = stackLanes([session('span', 0, 4), session('claude', 1, 2, { agent: 'claude' }), session('old', -3, -1), session('future', 5, 6), session('invalid', 1, 2, { updatedAt: 'invalid' })], hour, 3 * hour);
    expect(groups[0].laneCount).toBe(1);
    expect(groups[1].bars.map(b => [b.session.id, b.start, b.end])).toEqual([['span', hour, 3 * hour]]);
    expect(groups[2].bars).toEqual([]);
  });
  it('uses updatedAt when start is absent and gives point events a visible duration', () => {
    const groups = stackLanes([session('point', 1, 1, { startedAt: undefined })], 0, 3 * hour);
    expect(groups[1].bars[0].end - groups[1].bars[0].start).toBe(60000);
  });
  it('allows adjacent intervals in one lane but reserves room for touch targets when asked', () => {
    const sessions = [session('a', 1, 2), session('b', 2, 3)];
    expect(stackLanes(sessions, 0, 4 * hour)[1].laneCount).toBe(1);
    expect(stackLanes(sessions, 0, 4 * hour, 2 * hour)[1].laneCount).toBe(2);
  });
  it('has no overlapping intervals in the same agent lane for dense data', () => {
    const sessions = Array.from({ length: 100 }, (_, i) => session(String(i), i % 20, i % 20 + (i % 4) + 1));
    const bars = stackLanes(sessions, 0, 30 * hour)[1].bars;
    for (let i = 0; i < bars.length; i++) for (let j = i + 1; j < bars.length; j++) if (bars[i].lane === bars[j].lane) expect(bars[i].end).toBeLessThanOrEqual(bars[j].start);
  });
});
describe('delegation layout', () => {
  it('keeps active sessions and their lineage across dates, without old sibling branches', () => {
    const items = [
      session('root', -80, -79), session('parent', -50, -49, {parentSessionId:'root'}),
      session('active', 1, 2, {status:'approval', parentSessionId:'parent'}),
      session('child', 1, 2, {parentSessionId:'active'}), session('leaf', 2, 3, {parentSessionId:'child'}),
      session('old', 1, 2, {parentSessionId:'parent'}), session('unrelated', 1, 2, {status:'idle'}),
      session('waiting', 1, 2, {status:'waiting'}), session('running', 1, 2, {status:'running'}),
    ];
    expect(activeDelegations(items).map(s=>s.id)).toEqual(['root','parent','active','child','leaf','waiting','running']);
    expect(activeDelegations(items.slice(0,2))).toEqual([]);
  });
  it('terminates for cycles and missing parents', () => {
    expect(activeDelegations([session('a',0,1,{status:'waiting',parentSessionId:'b'}),
      session('b',0,1,{parentSessionId:'a'}),session('c',0,1,{status:'running',parentSessionId:'missing'})])).toHaveLength(3);
  });
  it('puts parents left of children and stacks siblings without overlaps', () => {
    const graph = delegationLayout([session('root', 0, 1), session('a', 1, 2, { parentSessionId: 'root' }), session('b', 1, 3, { parentSessionId: 'root' }), session('grandchild', 2, 3, { parentSessionId: 'a' })]);
    expect(graph.edges).toHaveLength(3);
    const nodes = new Map(graph.nodes.map(n => [n.session.id, n]));
    for (const edge of graph.edges) expect(nodes.get(edge.from)!.x + GRAPH_NODE_WIDTH).toBeLessThan(nodes.get(edge.to)!.x);
    expect(Math.abs(nodes.get('a')!.y - nodes.get('b')!.y)).toBeGreaterThan(GRAPH_NODE_HEIGHT);
    for (const node of graph.nodes) { expect(node.x + GRAPH_NODE_WIDTH).toBeLessThanOrEqual(graph.width); expect(node.y + GRAPH_NODE_HEIGHT).toBeLessThanOrEqual(graph.height); }
  });
  it('handles absent parents, cycles, self references, duplicate IDs and empty input', () => {
    const graph = delegationLayout([session('a', 0, 1, { parentSessionId: 'b' }), session('b', 0, 1, { parentSessionId: 'a' }), session('c', 0, 1, { parentSessionId: 'missing' }), session('self', 0, 1, { parentSessionId: 'self' }), session('c', 0, 1)]);
    expect(graph.nodes).toHaveLength(4); expect(graph.edges).toHaveLength(1);
    const nodes = new Map(graph.nodes.map(n => [n.session.id, n]));
    graph.edges.forEach(edge => expect(nodes.get(edge.from)!.x).toBeLessThan(nodes.get(edge.to)!.x));
    expect(delegationLayout([]).nodes).toEqual([]);
  });
  it('is deterministic when input order changes', () => {
    const sessions = [session('root', 0, 1), session('child', 1, 2, { parentSessionId: 'root' })];
    expect(delegationLayout(sessions)).toEqual(delegationLayout([...sessions].reverse()));
  });
});
