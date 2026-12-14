import type { Approval, ChatMessage, HelperAgent } from '@/stores/assistant';

/** A reply as shown: text, cards and helper agents in order, with routine steps folded. */
export type Block =
  | { kind: 'text'; key: string; text: string }
  | { kind: 'card'; key: string; approval: Approval }
  | { kind: 'agent'; key: string; agent: HelperAgent }
  | { kind: 'steps'; key: string; labels: string[] };

function firstLine(text: string): string {
  const line = text.split('\n', 1)[0] ?? '';
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

export function blocks(message: ChatMessage): Block[] {
  const out: Block[] = [];
  let steps: string[] | null = null;
  const step = (label: string, key: string): void => {
    if (steps) steps.push(label);
    else {
      steps = [label];
      out.push({ kind: 'steps', key, labels: steps });
    }
  };
  message.parts.forEach((part, i) => {
    const key = `${message.id}:${i}`;
    if (part.kind === 'activity') {
      step(part.label, key);
      return;
    }
    if (part.kind === 'approval') {
      const approval = message.approvals.find((a) => a.id === part.id);
      if (!approval) return;
      // Commands run without asking are routine; changes keep their card for undo.
      if (approval.auto && approval.status === 'accepted' && approval.proposal.kind === 'command') {
        step(`Ran ${firstLine(approval.proposal.command)}`, key);
        return;
      }
      steps = null;
      out.push({ kind: 'card', key, approval });
      return;
    }
    steps = null;
    out.push(part.kind === 'text' ? { kind: 'text', key, text: part.text } : { kind: 'agent', key, agent: part.agent });
  });
  return out;
}

export function agentStatus(agent: HelperAgent): string {
  const n = agent.activities.length;
  const count = `${n} ${n === 1 ? 'step' : 'steps'}`;
  if (agent.status === 'running') return n > 0 ? `Working · ${count}` : 'Working';
  return agent.status === 'failed' ? `Stopped · ${count}` : count;
}
