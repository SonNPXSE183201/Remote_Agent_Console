import { describe, expect, it } from 'vitest';
import type { SessionStatus, SessionSummary } from '@rac/shared';
import { groupSessions } from './grouping';
const now = Date.parse('2026-12-21T12:00:00Z');
const session = (status: SessionStatus, days = 0): SessionSummary => ({ id: `${status}:${days}`, nativeId: status, agent: 'claude', title: status, status, live: status !== 'done', updatedAt: new Date(now - days * 86400000).toISOString() });
describe('board grouping', () => {
  it('places every status in its actionable column', () => {
    const result = groupSessions(['running', 'waiting', 'approval', 'quota', 'error', 'done', 'idle'].map(status => session(status as SessionStatus)), now);
    expect(result.running.map(s => s.status)).toEqual(['running']);
    expect(result.needsYou.map(s => s.status).sort()).toEqual(['approval', 'idle', 'waiting']);
    expect(result.blocked.map(s => s.status).sort()).toEqual(['error', 'quota']);
    expect(result.done.map(s => s.status)).toEqual(['done']);
  });
  it('keeps completed sessions only within the last seven days including the boundary', () => {
    const result = groupSessions([session('done', 0), session('done', 7), session('done', 7.01), session('done', -1), session('running', 20)], now);
    expect(result.done.map(s => s.id)).toEqual(['done:0', 'done:7']);
    expect(result.running).toHaveLength(1);
  });
  it('sorts recent first without mutating input and tolerates an empty board', () => {
    const sessions = [session('running', 2), session('running', 1)];
    expect(groupSessions(sessions, now).running.map(s => s.id)).toEqual(['running:1', 'running:2']);
    expect(sessions[0].id).toBe('running:2');
    expect(Object.values(groupSessions([], now)).flat()).toEqual([]);
  });
});
