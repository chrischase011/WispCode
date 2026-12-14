import { describe, expect, it } from 'vitest';
import { agentStatus, blocks } from '@/features/assistant/blocks';
import type { Approval, ChatMessage } from '@/stores/assistant';

function command(id: number, command: string, auto: boolean, status: Approval['status'] = 'accepted'): Approval {
  return { id, proposal: { kind: 'command', command, reason: null, risky: true }, status, auto };
}

function reply(parts: ChatMessage['parts'], approvals: Approval[] = []): ChatMessage {
  return { id: 4, role: 'assistant', text: '', pending: '', attachments: [], status: 'done', parts, approvals, step: 'thinking', model: null, usage: null, error: null };
}

describe('reply blocks', () => {
  it('folds steps and commands run without asking, and keeps the answer after them', () => {
    const approvals = [command(1, 'grep -rn x\nmore', true), command(2, 'rm -rf build', false), command(3, 'ls', true, 'pending')];
    const out = blocks(
      reply(
        [
          { kind: 'text', text: 'Checking.' },
          { kind: 'activity', label: 'Asked to run grep -rn x' },
          { kind: 'approval', id: 1 },
          { kind: 'approval', id: 2 },
          { kind: 'activity', label: 'Read a.ts' },
          { kind: 'approval', id: 3 },
          { kind: 'text', text: 'Answer.' },
        ],
        approvals,
      ),
    );
    expect(out.map((b) => b.kind)).toEqual(['text', 'steps', 'card', 'steps', 'card', 'text']);
    expect(out[1]).toMatchObject({ labels: ['Asked to run grep -rn x', 'Ran grep -rn x'] });
    expect(out[3]).toMatchObject({ labels: ['Read a.ts'] });
    expect(out[5]).toMatchObject({ text: 'Answer.' });
  });

  it('describes a helper agent’s progress', () => {
    expect(agentStatus({ id: 't', label: 'x', status: 'running', activities: [] })).toBe('Working');
    expect(agentStatus({ id: 't', label: 'x', status: 'running', activities: ['a', 'b'] })).toBe('Working · 2 steps');
    expect(agentStatus({ id: 't', label: 'x', status: 'done', activities: ['a'] })).toBe('1 step');
    expect(agentStatus({ id: 't', label: 'x', status: 'failed', activities: [] })).toBe('Stopped · 0 steps');
  });
});
