// Each request is one speaking turn. The server can resolve a different
// speaker from the one initially requested by the client.
export function replyQueueProgress(requests, index, coordinatorId) {
  const agentIds = requests.map(request => request.speakerAgentId || request.target?.id || coordinatorId);
  return { agentIds, index, memberCount: new Set(agentIds).size };
}

// Only send the routing hint with history, not the attachments or internal source keys.
export function spaceReplyKind(message) {
  if (message.role !== 'assistant') return;
  const key = message.sourceKey;
  if (typeof key === 'string' && /^(crypto-sentinel:|space-follow-up(?:-review)?:|automation-|connector-action:|(?:bilibili-)?action-(?:request|decision|result):)/.test(key)) {
    return 'background';
  }
  // Older sentinel alerts may lack a source key. Explicit replies from the same agent still count.
  if (message.speakerAgentId === 'crypto-ticker-sentinel' && /^🦅\s*\*{0,2}【鹰眼·离线后台哨兵速报】/.test(message.content)) {
    return 'background';
  }
  if (!Array.isArray(message.attachments)) return;
  if (message.attachments.some(item => item?.type === 'run_result' || item?.type === 'idle_talk')) return 'background';
  if (message.attachments.some(item => item?.type === 'relay_handoff' && item.awaitingUser)) return 'awaiting_user';
}

// Background messages remain visible to the model but never change who should answer.
export function continuingSpaceMember(history, members, coordinatorId) {
  let speaker;
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i];
    if (message.role === 'user' && speaker) break;
    if (message.role !== 'assistant') continue;
    const kind = message.replyKind ?? spaceReplyKind(message);
    if (kind === 'background') continue;
    if (!message.speakerAgentId || message.speakerAgentId === coordinatorId) return null;
    if (speaker && speaker !== message.speakerAgentId) return null;
    speaker = message.speakerAgentId;
    if (kind === 'awaiting_user') break;
  }
  return members.find(member => member.id === speaker) ?? null;
}
