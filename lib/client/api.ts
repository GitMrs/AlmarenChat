import { decodeChatBody } from '../chat/chat-stream.mjs';
import type { TrendingSnapshot, TrendingSourceConfig } from '../trending/types';
import type { DateArchiveOption } from '../trending/storage';
import type { SummaryResult } from '../trending/summary-service';
import type { FavoriteInput, TrendingFavoriteItem } from '../trending/favorites';
import type { SpaceFile } from '@/types';
import type { EvaluatedEvent } from '../workspace/crypto/event-temporal';
import type { AgentModelFields, AgentModelSettingsResponse, AgentMemoryItem, AgentExperience, ChatContextStats } from '@/types';
import type { AgentDailyStudyRecord } from '@/lib/agent-study/types';
import type { AgentGrowthEvent, AgentGrowthProfile, AgentGrowthState, AgentQQBindingResponse, AgentRun, AssistantContextStats, AssistantConversationSummary, AssistantExperience, AssistantExperienceMessage, AssistantMemoryItem, AssistantQQBinding, AssistantReminder, AssistantReminderCandidate, BotBindingListResponse, Message, MessageAttachment, PersonalAssistantBootstrap, PersonalAssistantProfile, SpaceActionRequest, SpaceAutomation, SpaceConnector, SpaceDiscussion, SpaceDiscussionSettings, SpaceFileShare, SpaceOperationOutcome, SpaceOperationsSummary, SpaceRelay, SpaceSkill, SpaceSkillPreview, SpaceTaskProposal, SpaceWork, SpaceWorkVersion, SpaceMcpServer, SpaceWebhook, AssistantMcpServer, McpProbeResult } from '@/types';

export interface BilibiliProfile {
  mid: string;
  uname: string;
  face: string;
  level: string;
  coins?: number;
  vip?: boolean;
  follower?: number;
  following?: number;
}

export interface BilibiliVideoItem {
  bvid: string;
  title: string;
  cover: string;
  author: string;
  mid: string;
  duration: number;
  play: number;
  pubdate: number;
  url: string;
  desc?: string;
}

export interface BilibiliVideoStat {
  view: number;
  like: number;
  coin: number;
  favorite: number;
  reply: number;
}

export interface BilibiliVideoDetail extends BilibiliVideoItem {
  cid?: number;
  subtitleText?: string;
  hasSubtitle?: boolean;
  stat?: BilibiliVideoStat | null;
}

export interface BilibiliVideoResponse {
  video: BilibiliVideoDetail;
  formatted: string;
  asrEnabled: boolean;
}

export interface BilibiliHotItem {
  id: string;
  title: string;
  url: string;
  heat?: string;
  desc?: string;
  thumbnail?: string;
  publishTime?: string;
  extra?: Record<string, any>;
}

export interface BilibiliFolder {
  id: string;
  title: string;
  count: number;
}

export interface BilibiliDataResponse {
  tab: string;
  items?: BilibiliVideoItem[];
  folders?: BilibiliFolder[];
  profile?: BilibiliProfile;
  mediaId?: string;
  hasMore?: boolean;
  fetchedAt?: number;
  cached?: boolean;
  error?: string;
}

const API_BASE = '/api';

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { ...headers, ...options?.headers },
  });

  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined') {
      localStorage.removeItem('token');
      window.dispatchEvent(new Event('almaren-auth-change'));
    }
    const error = await res.json().catch(() => ({ error: 'Request failed' }));
    const err = new Error(error.error || `HTTP ${res.status}`);
    (err as any).status = res.status;
    throw err;
  }

  return res.json();
}

async function uploadRequest<T>(path: string, formData: FormData): Promise<T> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: formData,
  });
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined') {
      localStorage.removeItem('token');
      window.dispatchEvent(new Event('almaren-auth-change'));
    }
    const error = await res.json().catch(() => ({ error: 'Upload failed' }));
    const err = new Error(error.error || `HTTP ${res.status}`);
    (err as any).status = res.status;
    throw err;
  }
  return res.json();
}

// Auth
export const auth = {
  register: (data: { email: string; password: string; name: string }) =>
    request<{ token: string; user: any }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  login: (data: { email: string; password: string }) =>
    request<{ token: string; user: any }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  me: () => request<{ user: any }>('/auth/me'),
};

export const trending = {
  sources: () => request<{
    success: boolean;
    categories: { id: string; name: string; icon: string }[];
    sources: TrendingSourceConfig[];
  }>('/trending?source=sources'),
  query: (params: string) => request<{
    success: boolean;
    data: TrendingSnapshot[];
    availableDates: DateArchiveOption[];
  }>(`/trending?${params}`),
  summary: (params: string) => request<SummaryResult>(`/trending/summary?${params}`),
  favorites: () => request<{ favorites: TrendingFavoriteItem[]; favoriteKeys: string[] }>('/trending/favorites'),
  addFavorite: (item: FavoriteInput) => request<{ favorite: TrendingFavoriteItem }>('/trending/favorites', {
    method: 'POST', body: JSON.stringify(item),
  }),
  removeFavorite: (source: string, itemId: string) =>
    request(`/trending/favorites?${new URLSearchParams({ source, itemId })}`, { method: 'DELETE' }),
};

export const agentMemories = {
  get: (agentId: string) => request<{ memories: AgentMemoryItem[]; experiences: AgentExperience[]; growthEvents: AgentGrowthEvent[]; growthState: AgentGrowthState }>(`/agents/${encodeURIComponent(agentId)}/memories`),
  add: (agentId: string, data: { content: string; category?: string; conversationId?: string; factKey?: string; evidenceQuote?: string; sourceMessageId?: string }) => request<{ memory: AgentMemoryItem; duplicate?: boolean }>(`/agents/${encodeURIComponent(agentId)}/memories`, { method: 'POST', body: JSON.stringify(data) }),
  update: (agentId: string, id: string, data: { content?: string; category?: string; status?: 'ACTIVE' | 'DISABLED' }) => request<{ memory: AgentMemoryItem }>(`/agents/${encodeURIComponent(agentId)}/memories/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) }),
  remove: (agentId: string, id: string) => request<{ success: boolean }>(`/agents/${encodeURIComponent(agentId)}/memories/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  extract: (agentId: string, data: { conversationId: string; userMessage: string; assistantMessage: string; localOnly?: boolean; localResponse?: string }) => request<{ suggestions: Array<{ content: string; category: string; factKey?: string; evidenceQuote?: string; sourceMessageId?: string }>; modelMessages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> }>(`/agents/${encodeURIComponent(agentId)}/memories/extract`, { method: 'POST', body: JSON.stringify(data) }),
  context: (agentId: string, conversationId: string, query: string, signal?: AbortSignal) => request<{ context: string; archivedThrough?: { id: string; createdAt: string } | null }>(`/agents/${encodeURIComponent(agentId)}/memories/context`, { method: 'POST', body: JSON.stringify({ conversationId, query }), signal }),
  updateExperience: (agentId: string, id: string, data: { summary?: string; status?: 'ACTIVE' | 'DISABLED' | 'DELETED' }) => request<{ experience: AgentExperience }>(`/agents/${encodeURIComponent(agentId)}/experiences/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) }),
};

export const assistant = {
  get: (agentId?: string) => request<PersonalAssistantBootstrap>(`/assistant${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''}`),
  getMessages: (conversationId: string, options: { before: string; beforeId: string; signal: AbortSignal }) => {
    const query = new URLSearchParams({ before: options.before, beforeId: options.beforeId, limit: '60' });
    return request<{ messages: Message[]; hasMore: boolean }>(`/assistant/conversations/${encodeURIComponent(conversationId)}?${query}`, { signal: options.signal });
  },
  getContextStats: (conversationId?: string) =>
    request<AssistantContextStats>(`/assistant/experiences${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ''}`),
  archiveExperience: (data?: { conversationId?: string; preserveRecent?: number }) =>
    request<{
      experience: AssistantExperience;
      archivedCount: number;
      remainingCount: number;
    }>('/assistant/experiences', {
      method: 'POST',
      body: JSON.stringify(data || {}),
    }),
  getExperience: (experienceId: string) =>
    request<{ experience: { id: string; messages: AssistantExperienceMessage[] } }>(`/assistant/experiences/${experienceId}`),
  deleteExperience: (experienceId: string) =>
    request<{ success: true }>(`/assistant/experiences/${experienceId}`, {
      method: 'DELETE',
    }),
  getQQBinding: () => request<{ binding: AssistantQQBinding | null }>('/assistant/qq'),
  saveQQBinding: (data: { appId: string; appSecret: string }) =>
    request<{ binding: AssistantQQBinding }>('/assistant/qq', { method: 'PUT', body: JSON.stringify(data) }),
  updateQQBinding: (data: { enabled?: boolean; action?: 'reset-peer' | 'generate-webhook' | 'rotate-webhook' | 'revoke-webhook' | 'reveal-webhook'; password?: string }) =>
    request<{ binding: AssistantQQBinding; webhookUrl?: string }>('/assistant/qq', { method: 'PATCH', body: JSON.stringify(data) }),
  deleteQQBinding: () => request<{ success: true }>('/assistant/qq', { method: 'DELETE' }),
  listConversations: () =>
    request<{ conversations: AssistantConversationSummary[]; currentConversationId: string }>('/assistant/conversations'),
  newConversation: (title?: string) =>
    request<{ conversationId: string; conversationMode: 'TEMPORARY'; messages: Message[] }>('/assistant/conversations', {
      method: 'POST',
      body: JSON.stringify({ title }),
    }),
  updateContextLimit: (conversationId: string, contextMessageLimit: number) =>
    request<{ contextMessageLimit: number }>(`/assistant/conversations/${conversationId}`, {
      method: 'PATCH', body: JSON.stringify({ contextMessageLimit }),
    }),
  switchConversation: (conversationId: string) =>
    request<{ conversationId: string; contextMessageLimit: number; conversationMode: 'MAIN' | 'TEMPORARY'; messages: Message[]; hasMore?: boolean }>(`/assistant/conversations/${conversationId}`, {
      method: 'POST',
    }),
  deleteConversation: (conversationId: string) =>
    request<{ success: true; currentConversationId: string; contextMessageLimit: number; messages?: Message[]; hasMore?: boolean }>(`/assistant/conversations/${conversationId}`, {
      method: 'DELETE',
    }),
  updateProfile: (data: Partial<PersonalAssistantProfile>) =>
    request<{ profile: PersonalAssistantProfile }>('/assistant/profile', { method: 'PATCH', body: JSON.stringify(data) }),
  addMemory: (data: { content: string; category?: string; agentId?: string; factKey?: string; evidenceQuote?: string; sourceMessageId?: string }) =>
    request<{ memory: AssistantMemoryItem }>('/assistant/memories', { method: 'POST', body: JSON.stringify(data) }),
  updateMemory: (id: string, data: { content?: string; status?: 'ACTIVE' | 'DISABLED' }) =>
    request<{ memory: AssistantMemoryItem }>(`/assistant/memories/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteMemory: (id: string) =>
    request<{ success: true }>(`/assistant/memories/${id}`, { method: 'DELETE' }),
  clearAllMemories: (agentId?: string) =>
    request<{ success: true }>(`/assistant/memories${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''}`, { method: 'DELETE' }),
  extractMemories: (data: {
    mode: 'single' | 'conversation';
    userMessage?: string;
    assistantMessage?: string;
    sourceMessageId?: string;
    conversationId?: string;
    agentId?: string;
    localOnly?: boolean;
    localResponse?: string;
  }) =>
    request<{
      suggestions: Array<{ content: string; category: string; factKey?: string; evidenceQuote?: string; sourceMessageId?: string }>;
      modelMessages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    }>('/assistant/memories/extract', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getProactiveGreeting: (modelSource: 'ONLINE' | 'OLLAMA' = 'ONLINE', allowNew = true) =>
    request<{
      shouldGreet: boolean;
      recovered?: boolean;
      deliveryId?: string;
      greeting?: string;
      expiresAt?: string;
      modelMessages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      assistantName?: string;
      assistantAvatar?: string;
      hour?: number;
      reason?: string;
      retryAfterMs?: number;
      backoffLevel?: number;
    }>(`/assistant/proactive?modelSource=${modelSource}&allowNew=${allowNew}`),
  completeLocalProactiveGreeting: (deliveryId: string, localResponse: string) =>
    request<{ shouldGreet: boolean; greeting?: string; reason?: string }>('/assistant/proactive', {
      method: 'POST',
      body: JSON.stringify({ deliveryId, localResponse, action: 'complete-local' }),
    }),
  markProactiveGreetingShown: (deliveryId: string) =>
    request<{ success: true }>('/assistant/proactive', {
      method: 'POST',
      body: JSON.stringify({ deliveryId, action: 'shown' }),
    }),
  skipProactiveGreeting: (deliveryId: string) =>
    request<{ success: true }>('/assistant/proactive', {
      method: 'POST',
      body: JSON.stringify({ deliveryId, action: 'skip' }),
    }),
  acceptProactiveGreeting: (deliveryId: string) =>
    request<{ message: Message }>('/assistant/proactive', {
      method: 'POST',
      body: JSON.stringify({ deliveryId }),
    }),
  dismissProactiveGreeting: (deliveryId: string) =>
    request<{ success: true }>('/assistant/proactive', {
      method: 'POST',
      body: JSON.stringify({ deliveryId, action: 'dismiss' }),
    }),
  expireProactiveGreeting: (deliveryId: string) =>
    request<{ success: true }>('/assistant/proactive', {
      method: 'POST',
      body: JSON.stringify({ deliveryId, action: 'expire' }),
    }),
  listReminders: () =>
    request<{ reminders: AssistantReminder[] }>('/assistant/reminders'),
  createReminder: (data: { content: string; dueTime?: string | null }) =>
    request<{ reminder: AssistantReminder }>('/assistant/reminders', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  createReminders: (
    items: AssistantReminderCandidate[],
    source: { sourceMessageId: string; idempotencyKey: string }
  ) =>
    request<{ reminder: AssistantReminder; reminders: AssistantReminder[] }>('/assistant/reminders', {
      method: 'POST',
      body: JSON.stringify({ items, ...source }),
    }),
  updateReminder: (data: { id: string; status?: 'PENDING' | 'COMPLETED' | 'DISMISSED'; snoozeMinutes?: number; dueTime?: string | null; content?: string }) =>
    request<{ reminder: AssistantReminder }>('/assistant/reminders', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteReminder: (id: string) =>
    request<{ success: boolean; id: string }>('/assistant/reminders', {
      method: 'DELETE',
      body: JSON.stringify({ id }),
    }),
  parseReminder: (data: { userMessage: string; localOnly?: boolean; localResponse?: string }) =>
    request<{
      hasReminder: boolean;
      explicit?: boolean;
      candidates?: AssistantReminderCandidate[];
      modelMessages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    }>('/assistant/reminders/parse', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  sendMessage: async (data: {
    message: string;
    conversationId: string;
    userMessageId: string;
    assistantMessageId: string;
    deepThinking?: boolean;
    onStatus?: (label: string) => void;
    onReasoning?: (text: string) => void;
    attachments?: MessageAttachment[];
    signal?: AbortSignal;
  }) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const response = await fetch(`${API_BASE}/assistant/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        message: data.message,
        conversationId: data.conversationId,
        userMessageId: data.userMessageId,
        assistantMessageId: data.assistantMessageId,
        deepThinking: data.deepThinking,
        attachments: data.attachments,
      }),
      signal: data.signal,
    });
    return new Response(decodeChatBody(response, data.onStatus, undefined, data.onReasoning), { status: response.status, statusText: response.statusText, headers: response.headers });
  },
  prepareLocalMessage: (data: {
    message: string;
    conversationId: string;
    userMessageId: string;
    attachments?: MessageAttachment[];
    signal?: AbortSignal;
  }) =>
    request<{
      messages: Array<{ role: 'system' | 'user' | 'assistant'; content: any }>;
      conversationId: string;
      conversationMode: 'MAIN' | 'TEMPORARY';
      contextManifest?: any;
    }>('/assistant/messages', {
      method: 'POST',
      body: JSON.stringify({
        operation: 'prepare-local',
        message: data.message,
        conversationId: data.conversationId,
        userMessageId: data.userMessageId,
        attachments: data.attachments,
      }),
      signal: data.signal,
    }),
  persistLocalMessage: (conversationId: string, content: string, assistantMessageId: string, reasoning?: string) =>
    request<{ message: Message }>('/assistant/messages', {
      method: 'POST',
      body: JSON.stringify({ operation: 'persist-local', conversationId, content, assistantMessageId, reasoning }),
    }),
  deleteMessage: (messageId: string, conversationId: string) =>
    request<{ success: boolean }>('/assistant/messages', {
      method: 'DELETE',
      body: JSON.stringify({ messageId, conversationId }),
    }),
  clearMessages: (conversationId: string) =>
    request<{ success: boolean }>('/assistant/messages', {
      method: 'DELETE',
      body: JSON.stringify({ conversationId }),
    }),
};

export const botBindings = {
  list: () => request<BotBindingListResponse>('/qq/bindings'),
};

// Agents
export const agents = {
  modelSettings: (id: string) => request<AgentModelSettingsResponse>(`/agents/${encodeURIComponent(id)}/model-settings`),
  updateModelSettings: (id: string, data: AgentModelFields) =>
    request<AgentModelSettingsResponse>(`/agents/${encodeURIComponent(id)}/model-settings`, { method: 'PATCH', body: JSON.stringify(data) }),
  list: () => request<{ agents: any[] }>('/agents'),
  mine: () => request<{ agents: any[] }>('/agents?scope=mine'),
  get: (id: string) => request<{ agent: any }>(`/agents/${id}`),
  reset: (id: string) => request<{ success: true }>(`/agents/${encodeURIComponent(id)}/reset`, { method: 'POST' }),
  getMainConversation: (id: string) => request<{ conversation: any; created: boolean }>(`/agents/${id}/main-conversation`, {
    method: 'POST',
  }),
  getQQBinding: (id: string) =>
    request<AgentQQBindingResponse>(`/agents/${encodeURIComponent(id)}/qq`),
  saveQQBinding: (id: string, data: { appId: string; appSecret: string }) =>
    request<AgentQQBindingResponse>(`/agents/${encodeURIComponent(id)}/qq`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  updateQQBinding: (id: string, data: { enabled?: boolean; action?: string; password?: string }) =>
    request<AgentQQBindingResponse>(`/agents/${encodeURIComponent(id)}/qq`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteQQBinding: (id: string) =>
    request<{ success: true }>(`/agents/${encodeURIComponent(id)}/qq`, { method: 'DELETE' }),
  testQQBinding: (id: string) =>
    request<{ sent: boolean; messageId?: string | null }>(`/agents/${encodeURIComponent(id)}/qq/test`, {
      method: 'POST',
    }),
  create: (data: any) =>
    request<{ agent: any }>('/agents', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  update: (id: string, data: any) =>
    request<{ agent: any }>(`/agents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`/agents/${id}`, {
      method: 'DELETE',
    }),
  growth: (id: string) => request<AgentGrowthProfile>(`/agents/${id}/memory`),
  addGrowthRule: (id: string, data: { category: string; title: string; instruction: string; scope?: 'AGENT' | 'SPACE' | 'TASK'; spaceId?: string | null; taskId?: string | null }) =>
    request<AgentGrowthProfile>(`/agents/${id}/memory`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateGrowthRule: (id: string, data: { id: string; action: string; category?: string; title?: string; instruction?: string; scope?: 'AGENT' | 'SPACE' | 'TASK'; spaceId?: string | null; taskId?: string | null }) =>
    request<AgentGrowthProfile>(`/agents/${id}/memory`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteGrowthRule: (id: string, ruleId: string) =>
    request<AgentGrowthProfile>(`/agents/${id}/memory?id=${encodeURIComponent(ruleId)}`, { method: 'DELETE' }),
  knowledge: (id: string) => request<{ documents: any[] }>(`/agents/${id}/knowledge`),
  knowledgeChunks: (id: string, documentId: string) =>
    request<{ document: any; chunks: any[] }>(`/agents/${id}/knowledge?documentId=${encodeURIComponent(documentId)}`),
  knowledgeRaw: (id: string, documentId: string) =>
    request<{ document: any; content: string }>(`/agents/${id}/knowledge?documentId=${encodeURIComponent(documentId)}&raw=1`),
  searchKnowledge: (id: string, query: string, signal?: AbortSignal) =>
    request<{ hits: any[] }>(`/agents/${id}/knowledge?q=${encodeURIComponent(query)}`, { signal }),
  deleteKnowledge: (id: string, documentId: string) =>
    request<{ success: boolean }>(`/agents/${id}/knowledge?documentId=${encodeURIComponent(documentId)}`, {
      method: 'DELETE',
    }),
  uploadKnowledge: async (id: string, file: File) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch(`${API_BASE}/agents/${id}/knowledge`, {
      method: 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    });

    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: 'Upload failed' }));
      throw new Error(error.error || `HTTP ${res.status}`);
    }

    return res.json() as Promise<{ document: any; chunkCount: number }>;
  },
  dailyStudy: (id: string, options?: { refresh?: boolean; date?: string }) => {
    const params = new URLSearchParams();
    if (options?.refresh) params.set('refresh', 'true');
    if (options?.date) params.set('date', options.date);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return request<{ study: AgentDailyStudyRecord | null; enabled: boolean; sourceMode?: 'internal' | 'bilibili' }>(`/agents/${encodeURIComponent(id)}/daily-study${qs}`);
  },
  setDailyStudyEnabled: (id: string, enabled: boolean) =>
    request<{ success: boolean; enabled: boolean; study: AgentDailyStudyRecord | null }>(`/agents/${encodeURIComponent(id)}/daily-study`, {
      method: 'POST',
      body: JSON.stringify({ action: 'set_enabled', enabled }),
    }),
  setDailyStudySourceMode: (id: string, sourceMode: 'internal' | 'bilibili') =>
    request<{ success: boolean; sourceMode: 'internal' | 'bilibili' }>(`/agents/${encodeURIComponent(id)}/daily-study`, {
      method: 'POST',
      body: JSON.stringify({ action: 'set_source_mode', sourceMode }),
    }),
  dailyStudyBilibiliConnection: (id: string) =>
    request<{ connected: boolean; profile?: BilibiliProfile | null; lastCheckedAt?: string | null; lastError?: string | null }>(
      `/agents/${encodeURIComponent(id)}/daily-study/bilibili`,
    ),
  createDailyStudyBilibiliQrCode: (id: string) =>
    request<{ url: string; key: string }>(`/agents/${encodeURIComponent(id)}/daily-study/bilibili`, { method: 'POST' }),
  pollDailyStudyBilibiliQrCode: (id: string, key: string) =>
    request<{ status: string; connected?: boolean; profile?: BilibiliProfile | null; warning?: string }>(
      `/agents/${encodeURIComponent(id)}/daily-study/bilibili?key=${encodeURIComponent(key)}`,
    ),
  disconnectDailyStudyBilibili: (id: string) =>
    request<{ success: true }>(`/agents/${encodeURIComponent(id)}/daily-study/bilibili`, { method: 'DELETE' }),
  markDailyStudyShared: (id: string, date?: string) =>
    request<{ success: boolean; study: AgentDailyStudyRecord }>(`/agents/${encodeURIComponent(id)}/daily-study`, {
      method: 'POST',
      body: JSON.stringify({ action: 'mark_shared', date }),
    }),
};

// Conversations
export const conversations = {
  worldContext: (id: string, query: string, signal?: AbortSignal) =>
    request<{ context: string }>(`/conversations/${encodeURIComponent(id)}/world-context`, {
      method: 'POST', body: JSON.stringify({ query }), signal,
    }),
  list: (options?: { limit?: number; agentId?: string; includeLastMessage?: boolean; includeArchived?: boolean }) => {
    const params = new URLSearchParams();
    if (options?.limit) params.set('limit', String(options.limit));
    if (options?.agentId) params.set('agentId', options.agentId);
    if (options?.includeLastMessage === false) params.set('includeLastMessage', 'false');
    if (options?.includeArchived) params.set('includeArchived', 'true');
    const query = params.toString();
    return request<{ conversations: any[] }>(`/conversations${query ? `?${query}` : ''}`);
  },
  get: (id: string) => request<{ conversation: any }>(`/conversations/${id}`),
  create: (data: {
    agentId: string;
    title?: string;
    agentSnapshot?: {
      name?: string;
      avatar?: string;
      category?: string;
      tone?: string;
      description?: string;
      systemPrompt?: string;
    };
  }) =>
    request<{ conversation: any }>('/conversations', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`/conversations/${id}`, {
      method: 'DELETE',
    }),
  update: (id: string, data: { title?: string; contextMessageLimit?: number; archived?: boolean }) =>
    request<{ conversation: any }>(`/conversations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  getMessages: (id: string, options?: { before?: string; limit?: number }) => {
    const params = new URLSearchParams();
    if (options?.before) params.set('before', options.before);
    if (options?.limit) params.set('limit', String(options.limit));
    const query = params.toString();
    return request<{ messages: any[]; hasMore?: boolean }>(`/conversations/${id}/messages${query ? `?${query}` : ''}`);
  },
  getContextStats: (id: string) => request<ChatContextStats>(`/conversations/${encodeURIComponent(id)}/context`),
  prepareContext: (id: string, data: { requiredSystem: string; optional: Array<{ name: string; content: string }>; currentContent: any; maxMessages: number; currentMessageId?: string; reuseLastUserMessage?: boolean }, signal?: AbortSignal) =>
    request<{ messages: Array<{ role: 'system' | 'user' | 'assistant'; content: any }>; contextManifest: any }>(`/conversations/${encodeURIComponent(id)}/context/prepare`, { method: 'POST', body: JSON.stringify(data), signal }),
  archiveContext: (data: { conversationId: string; preserveRecent: number }) =>
    request<{ experience: AssistantExperience; archivedCount: number; remainingCount: number }>(`/conversations/${encodeURIComponent(data.conversationId)}/context`, { method: 'POST', body: JSON.stringify({ preserveRecent: data.preserveRecent }) }),
  getContextExperience: (id: string, conversationId: string) =>
    request<{ experience: { messages: AssistantExperienceMessage[] } }>(`/conversations/${encodeURIComponent(conversationId)}/context/${encodeURIComponent(id)}`),
  sendMessage: (
    id: string,
    content: string,
    options?: {
      role?: 'user' | 'assistant';
      reasoning?: string;
      attachments?: { type: 'image'; url: string; name?: string; mimeType?: string; size?: number }[];
    }
  ) =>
    request<{ message: any }>(`/conversations/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content, ...options }),
    }),
  deleteMessage: (conversationId: string, messageId: string) =>
    request<{ success: boolean }>(`/conversations/${conversationId}/messages/${messageId}`, {
      method: 'DELETE',
    }),
  clearMessages: (conversationId: string) =>
    request<{ success: boolean }>(`/conversations/${conversationId}/messages`, {
      method: 'DELETE',
    }),
};

// Spaces
export const spaces = {
  list: () => request<{ spaces: any[] }>('/spaces'),
  create: (data: { name: string; description?: string; instructions?: string; workspaceType?: 'GENERAL' | 'WECHAT'; executionEngine?: 'native' | 'pi'; executionMode?: 'AUTO' | 'REVIEW_DISPATCH'; agentIds?: string[]; templateId?: string | null }) =>
    request<{ space: any }>('/spaces', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  get: (id: string) => request<{ space: any }>(`/spaces/${id}`),
  update: (id: string, data: { name?: string; description?: string | null; instructions?: string | null; executionEngine?: 'native' | 'pi'; executionMode?: 'AUTO' | 'REVIEW_DISPATCH'; hostAgentId?: string | null; activeWorkId?: string | null; discussionSettings?: SpaceDiscussionSettings | null }) =>
    request<{ space: any }>(`/spaces/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  delete: (id: string) =>
    request<{ success: boolean }>(`/spaces/${id}`, {
      method: 'DELETE',
    }),
  clearContents: (id: string) =>
    request<{
      success: boolean;
      deleted: { followUps: number; messages: number; files: number; memories: number; sessions: number; discussions: number; relays: number; runs: number; works: number };
    }>(`/spaces/${id}/contents`, { method: 'DELETE' }),
  learning: (id: string) =>
    request<{ learning: import('@/types').SpaceLearning; readme: string }>(`/spaces/${id}/learning`),
  updateLearning: (id: string, data: import('@/types').SpaceLearningCommand) =>
    request<{ learning: import('@/types').SpaceLearning; readme: string }>(`/spaces/${id}/learning`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  members: (id: string) => request<{ members: any[] }>(`/spaces/${id}/members`),
  addMember: (id: string, data: { agentId: string; roleName?: string; modelName?: string; apiBaseUrl?: string; apiKey?: string }) =>
    request<{ member: any }>(`/spaces/${id}/members`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateMember: (
    spaceId: string,
    memberId: string,
    data: { roleName?: string | null; modelName?: string | null; apiBaseUrl?: string | null; apiKey?: string | null }
  ) =>
    request<{ member: any }>(`/spaces/${spaceId}/members/${memberId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  removeMember: (spaceId: string, memberId: string) =>
    request<{ success: boolean }>(`/spaces/${spaceId}/members/${memberId}`, {
      method: 'DELETE',
    }),
  messages: (id: string, options?: { before?: string; beforeId?: string; limit?: number; signal?: AbortSignal }) => {
    const params = new URLSearchParams();
    if (options?.before) params.set('before', options.before);
    if (options?.beforeId) params.set('beforeId', options.beforeId);
    if (options?.limit) params.set('limit', String(options.limit));
    const query = params.toString();
    return request<{ messages: any[]; hasMore?: boolean }>(`/spaces/${id}/messages${query ? `?${query}` : ''}`, { signal: options?.signal });
  },
  cancelPi: (id: string) =>
    request<{ cancelled: boolean }>(`/spaces/${id}/pi/cancel`, { method: 'POST' }),
  resolvePiSkillApproval: (id: string, approvalId: string, approved: boolean) =>
    request<{ resolved: boolean }>(`/spaces/${id}/pi/approval`, {
      method: 'POST',
      body: JSON.stringify({ approvalId, approved }),
    }),
  skills: (id: string) => request<{ skills: SpaceSkill[] }>(`/spaces/${id}/skills`),
  previewSkill: (id: string, sourceUrl: string) =>
    request<{ preview: SpaceSkillPreview }>(`/spaces/${id}/skills`, {
      method: 'POST',
      body: JSON.stringify({ action: 'preview', sourceUrl }),
    }),
  installSkill: (id: string, sourceUrl: string, expectedDigest: string) =>
    request<{ skill: SpaceSkill }>(`/spaces/${id}/skills`, {
      method: 'POST',
      body: JSON.stringify({ action: 'install', sourceUrl, expectedDigest }),
    }),
  previewUploadedSkill: (id: string, file: File) => {
    const formData = new FormData();
    formData.append('action', 'preview');
    formData.append('file', file);
    return uploadRequest<{ preview: SpaceSkillPreview }>(`/spaces/${id}/skills`, formData);
  },
  installUploadedSkill: (id: string, file: File, expectedDigest: string) => {
    const formData = new FormData();
    formData.append('action', 'install');
    formData.append('expectedDigest', expectedDigest);
    formData.append('file', file);
    return uploadRequest<{ skill: SpaceSkill }>(`/spaces/${id}/skills`, formData);
  },
  updateSkillExecution: (id: string, skillId: string, approvedScripts: string[]) =>
    request<{ skill: SpaceSkill }>(`/spaces/${id}/skills`, {
      method: 'PATCH',
      body: JSON.stringify({ skillId, approvedScripts }),
    }),
  removeSkill: (id: string, skillId: string) =>
    request<{ success: boolean }>(`/spaces/${id}/skills?skillId=${encodeURIComponent(skillId)}`, { method: 'DELETE' }),
  discussions: (id: string) =>
    request<{ discussions: SpaceDiscussion[] }>(`/spaces/${id}/discussions`),
  createDiscussion: (id: string, data: { topic: string; participantIds: string[]; allowWeb: boolean; maxRounds?: number }) =>
    request<{ discussion: SpaceDiscussion }>(`/spaces/${id}/discussions`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateDiscussion: (
    spaceId: string,
    discussionId: string,
    data: { action: 'cancel' | 'pause' | 'resume' | 'continue' | 'inject' | 'approve_research' | 'reject_research'; scope?: 'once' | 'discussion'; content?: string }
  ) => request<{ discussion: SpaceDiscussion }>(`/spaces/${spaceId}/discussions/${discussionId}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),
  relays: (id: string) =>
    request<{ relays: SpaceRelay[] }>(`/spaces/${id}/relays`),
  createRelay: (
    id: string,
    data: { kind: 'collaboration' | 'gomoku'; goal: string; participantIds: string[]; approvalMode: 'AUTO' | 'EACH_TURN'; maxTurns: number; completionCriteria?: string[] }
  ) => request<{ relay: SpaceRelay }>(`/spaces/${id}/relays`, {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  updateRelay: (spaceId: string, relayId: string, action: 'cancel' | 'pause' | 'resume' | 'approve' | 'reject' | 'continue' | 'stop') =>
    request<{ relay: SpaceRelay }>(`/spaces/${spaceId}/relays/${relayId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action }),
    }),
  deleteMessage: (spaceId: string, messageId: string) =>
    request<{ success: boolean }>(`/spaces/${spaceId}/messages/${messageId}`, { method: 'DELETE' }),
  postDirectNote: (spaceId: string, data: { message: string; directContent: string; speakerId?: string }) =>
    request<{ ok: boolean; userMessage?: any; message: any }>(`/spaces/${spaceId}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        interactionMode: 'direct_note',
        ...data,
      }),
    }),
  files: (id: string, signal?: AbortSignal) => request<{ files: any[] }>(`/spaces/${id}/files`, { signal }),
  downloadFile: async (spaceId: string, fileId: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const res = await fetch(`${API_BASE}/spaces/${spaceId}/files/${fileId}`, {
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: 'Download failed' }));
      throw new Error(error.error || `HTTP ${res.status}`);
    }
    return res.blob();
  },
  readFileText: (spaceId: string, fileId: string) =>
    request<{ content: string; updatedAt: string | null; readOnlyReason: string | null }>(
      `/spaces/${spaceId}/files/${fileId}?mode=edit`
    ),
  deleteFile: (spaceId: string, fileId: string) =>
    request<{ success: boolean }>(`/spaces/${spaceId}/files/${fileId}`, { method: 'DELETE' }),
  createFilePreview: (spaceId: string, fileId: string, options?: { externalImages?: boolean; externalDependencies?: boolean }) =>
    request<{ url: string; rootUrl: string }>(`/spaces/${spaceId}/files/${fileId}/preview`, {
      method: 'POST',
      body: JSON.stringify(options || {}),
    }),
  getFileShare: (spaceId: string, fileId: string) =>
    request<{ enabled: boolean; url: string | null; externalDependencies: boolean; shareTheme: 'clean' | 'editorial-handwritten' }>(`/spaces/${spaceId}/files/${fileId}/share`),
  enableFileShare: (spaceId: string, fileId: string, options?: { externalDependencies?: boolean; shareTheme?: 'clean' | 'editorial-handwritten' }) =>
    request<{ enabled: boolean; url: string; externalDependencies: boolean; shareTheme: 'clean' | 'editorial-handwritten' }>(`/spaces/${spaceId}/files/${fileId}/share`, {
      method: 'PUT',
      body: JSON.stringify(options || {}),
    }),
  disableFileShare: (spaceId: string, fileId: string) =>
    request<{ enabled: false; url: null; externalDependencies: boolean; shareTheme: 'clean' | 'editorial-handwritten' }>(`/spaces/${spaceId}/files/${fileId}/share`, { method: 'DELETE' }),
  updateFileText: (spaceId: string, fileId: string, content: string, updatedAt: string | null) =>
    request<{ file: any }>(`/spaces/${spaceId}/files/${fileId}`, {
      method: 'PUT',
      body: JSON.stringify({ content, updatedAt }),
    }),
  runs: (id: string) => request<{ runs: AgentRun[] }>(`/spaces/${id}/runs`),
  works: (id: string) => request<{ works: SpaceWork[] }>(`/spaces/${id}/works`),
  openWechatStrategy: (id: string) => request<{ file: SpaceFile }>(`/spaces/${id}/wechat/strategy`, { method: 'POST' }),
  createWork: (spaceId: string, data: { title: string; objective?: string; kind?: string }) =>
    request<{ work: SpaceWork }>(`/spaces/${spaceId}/works`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  renameWork: (spaceId: string, workId: string, title: string) =>
    request<{ work: SpaceWork }>(`/spaces/${spaceId}/works/${workId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }),
  updateWork: (spaceId: string, workId: string, data: { title?: string; objective?: string | null; stage?: string | null; status?: 'ACTIVE' | 'COMPLETED' | 'ARCHIVED'; expectedUpdatedAt?: string; wechatPublishing?: Record<string, unknown> }) =>
    request<{ work: SpaceWork }>(`/spaces/${spaceId}/works/${workId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  workVersions: (spaceId: string, workId: string) =>
    request<{ versions: SpaceWorkVersion[] }>(`/spaces/${spaceId}/works/${workId}/versions`),
  createWorkVersion: (spaceId: string, workId: string, data: { summary?: string; runId?: string; taskId?: string } = {}) =>
    request<{ version: SpaceWorkVersion }>(`/spaces/${spaceId}/works/${workId}/versions`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  restoreWorkVersion: (spaceId: string, workId: string, versionId: string) =>
    request<{ restored: true; version: SpaceWorkVersion }>(`/spaces/${spaceId}/works/${workId}/versions/${versionId}/restore`, {
      method: 'POST',
    }),
  automations: (spaceId: string) =>
    request<{ automations: SpaceAutomation[] }>(`/spaces/${spaceId}/automations`),
  createAutomation: (spaceId: string, data: { name: string; prompt: string; scheduleType: 'INTERVAL' | 'DAILY' | 'WEEKLY'; intervalMinutes: number; timeZone: string; scheduleHour?: number; scheduleMinute?: number; weekdays?: number[]; workStrategy: 'NEW_WORK' | 'ACTIVE_WORK'; executionMode?: 'PROMPT' | 'SCRIPT_ANALYSIS' | 'SCRIPT_DIRECT'; scriptPath?: string | null; networkPolicy: 'forbidden' | 'allowed' | 'required'; completionAction?: 'NONE' | 'WECHAT_CREATE_DRAFT' | 'WEBHOOK_NOTIFY'; completionConfig?: { themeId?: string; target?: 'PERSONAL_QQ' | 'CUSTOM_WEBHOOK'; webhookId?: string } | null; shareTheme?: 'inherit' | 'clean' | 'editorial-handwritten'; enabled: boolean }) =>
    request<{ automation: SpaceAutomation }>(`/spaces/${spaceId}/automations`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateAutomation: (spaceId: string, automationId: string, data: Partial<Pick<SpaceAutomation, 'name' | 'prompt' | 'scheduleType' | 'intervalMinutes' | 'timeZone' | 'scheduleHour' | 'scheduleMinute' | 'weekdays' | 'workStrategy' | 'executionMode' | 'scriptPath' | 'networkPolicy' | 'completionAction' | 'completionConfig' | 'shareTheme' | 'enabled' | 'nextRunAt'>>) =>
    request<{ automation: SpaceAutomation }>(`/spaces/${spaceId}/automations/${automationId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  triggerAutomation: (spaceId: string, automationId: string) =>
    request<{ automation: SpaceAutomation }>(`/spaces/${spaceId}/automations/${automationId}/trigger`, { method: 'POST' }),
  deleteAutomation: (spaceId: string, automationId: string) =>
    request<{ success: true }>(`/spaces/${spaceId}/automations/${automationId}`, { method: 'DELETE' }),
  actions: (spaceId: string) => request<{ actions: SpaceActionRequest[] }>(`/spaces/${spaceId}/actions`),
  operations: (spaceId: string) => request<{ summary: SpaceOperationsSummary; recentOutcomes: SpaceOperationOutcome[] }>(`/spaces/${spaceId}/operations`),
  requestWechatDraft: (spaceId: string, data: { articleFileId: string; coverFileId: string; themeId: string; requestId: string }) =>
    request<{ action: SpaceActionRequest }>(`/spaces/${spaceId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ kind: 'WECHAT_CREATE_DRAFT', ...data }),
    }),
  decideAction: (spaceId: string, actionId: string, decision: 'approve' | 'reject', reason?: string) =>
    request<{ action: SpaceActionRequest; work?: SpaceWork | null; followUpAction?: SpaceActionRequest | null }>(`/spaces/${spaceId}/actions/${actionId}`, {
      method: 'PATCH',
      body: JSON.stringify({ decision, reason }),
    }),
  retryConnectorActionStatus: (spaceId: string, actionId: string) =>
    request<{ action: SpaceActionRequest }>(`/spaces/${spaceId}/actions/${actionId}/retry`, { method: 'POST' }),
  connectors: (spaceId: string) =>
    request<{ connectors: SpaceConnector[] }>(`/spaces/${spaceId}/connectors`),
  mcpServers: (spaceId: string) =>
    request<{ servers: SpaceMcpServer[] }>(`/spaces/${spaceId}/mcp`),
  webhooks: (spaceId: string) =>
    request<{ webhooks: SpaceWebhook[] }>(`/spaces/${spaceId}/webhooks`),
  createWebhook: (spaceId: string, data: { name: string; url: string; bodyTemplate: string; enabled?: boolean }) =>
    request<{ webhook: SpaceWebhook }>(`/spaces/${spaceId}/webhooks`, { method: 'POST', body: JSON.stringify(data) }),
  updateWebhook: (spaceId: string, webhookId: string, data: Partial<{ name: string; url: string; bodyTemplate: string; enabled: boolean }>) =>
    request<{ webhook: SpaceWebhook }>(`/spaces/${spaceId}/webhooks/${webhookId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteWebhook: (spaceId: string, webhookId: string) =>
    request<{ success: true }>(`/spaces/${spaceId}/webhooks/${webhookId}`, { method: 'DELETE' }),
  addMcpServer: (spaceId: string, data: { name: string; url: string; headers?: Record<string, string> }) =>
    request<{ server: SpaceMcpServer }>(`/spaces/${spaceId}/mcp`, { method: 'POST', body: JSON.stringify(data) }),
  setMcpServerEnabled: (spaceId: string, serverId: string, enabled: boolean) =>
    request<{ success: true }>(`/spaces/${spaceId}/mcp/${serverId}`, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
  removeMcpServer: (spaceId: string, serverId: string) =>
    request<{ success: true }>(`/spaces/${spaceId}/mcp/${serverId}`, { method: 'DELETE' }),
  knowledge: (spaceId: string) => request<{ documents: any[] }>(`/spaces/${spaceId}/knowledge`),
  knowledgeChunks: (spaceId: string, documentId: string) =>
    request<{ document: any; chunks: any[] }>(`/spaces/${spaceId}/knowledge?documentId=${encodeURIComponent(documentId)}`),
  knowledgeRaw: (spaceId: string, documentId: string) =>
    request<{ document: any; content: string }>(`/spaces/${spaceId}/knowledge?documentId=${encodeURIComponent(documentId)}&raw=1`),
  searchKnowledge: (spaceId: string, query: string) =>
    request<{ hits: any[] }>(`/spaces/${spaceId}/knowledge?q=${encodeURIComponent(query)}`),
  deleteKnowledge: (spaceId: string, documentId: string) =>
    request<{ success: boolean }>(`/spaces/${spaceId}/knowledge?documentId=${encodeURIComponent(documentId)}`, {
      method: 'DELETE',
    }),
  uploadKnowledge: async (spaceId: string, file: File) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const formData = new FormData();
    formData.append('file', file);
    const res = await fetch(`${API_BASE}/spaces/${spaceId}/knowledge`, {
      method: 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '上传空间知识库失败');
    return data;
  },
  downloadKnowledgeFile: (targetId: string, documentId: string, fileName: string, isSpace: boolean = false) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const path = isSpace ? `/spaces/${targetId}/knowledge` : `/agents/${targetId}/knowledge`;
    fetch(`${API_BASE}${path}?documentId=${encodeURIComponent(documentId)}&download=1`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then(async (res) => {
        if (!res.ok) throw new Error('下载失败');
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
      })
      .catch((err) => {
        alert(err.message || '下载原文件失败');
      });
  },
  configureWechatConnector: (spaceId: string, data: { appId: string; appSecret?: string }) =>
    request<{ connector: SpaceConnector }>(`/spaces/${spaceId}/connectors/wechat`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  validateWechatConnector: (spaceId: string, requestId: string) =>
    request<{ connector: SpaceConnector; action: SpaceActionRequest }>(`/spaces/${spaceId}/connectors/wechat/validate`, {
      method: 'POST',
      body: JSON.stringify({ requestId }),
    }),
  wechatPublications: (spaceId: string) =>
    request<{ actions: SpaceActionRequest[] }>(`/spaces/${spaceId}/connectors/wechat/publications`),
  setWechatConnectorEnabled: (spaceId: string, enabled: boolean) =>
    request<{ connector: SpaceConnector }>(`/spaces/${spaceId}/connectors/wechat`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),
  removeWechatConnector: (spaceId: string) =>
    request<{ success: true }>(`/spaces/${spaceId}/connectors/wechat`, { method: 'DELETE' }),
  bilibiliConnector: (spaceId: string) =>
    request<{ connector: SpaceConnector | null }>(`/spaces/${spaceId}/connectors/bilibili`),
  createBilibiliQrCode: (spaceId: string) =>
    request<{ url: string; key: string }>(`/spaces/${spaceId}/connectors/bilibili/qrcode`, { method: 'POST' }),
  pollBilibiliQrCode: (spaceId: string, key: string) =>
    request<{ status: string; connector?: SpaceConnector; profile?: BilibiliProfile; warning?: string }>(
      `/spaces/${spaceId}/connectors/bilibili/qrcode?key=${encodeURIComponent(key)}`
    ),
  connectBilibiliCookie: (spaceId: string, cookie: string) =>
    request<{ connector: SpaceConnector; profile: BilibiliProfile }>(`/spaces/${spaceId}/connectors/bilibili`, {
      method: 'PUT',
      body: JSON.stringify({ cookie }),
    }),
  validateBilibiliConnector: (spaceId: string) =>
    request<{ connector: SpaceConnector; profile: BilibiliProfile }>(`/spaces/${spaceId}/connectors/bilibili/validate`, {
      method: 'POST',
    }),
  removeBilibiliConnector: (spaceId: string) =>
    request<{ success: true }>(`/spaces/${spaceId}/connectors/bilibili`, { method: 'DELETE' }),
  bilibiliData: (spaceId: string, params: { tab: string; page?: number; mediaId?: string; refresh?: boolean }) => {
    const search = new URLSearchParams({ tab: params.tab });
    if (params.page) search.set('page', String(params.page));
    if (params.mediaId) search.set('mediaId', params.mediaId);
    if (params.refresh) search.set('refresh', '1');
    return request<BilibiliDataResponse>(`/spaces/${spaceId}/bilibili?${search.toString()}`);
  },
  requestBilibiliAction: (
    spaceId: string,
    data: { kind: 'BILIBILI_LIKE' | 'BILIBILI_COIN' | 'BILIBILI_FAVORITE'; bvid: string; title: string; mediaId?: string; count?: number; requestId: string }
  ) =>
    request<{ action: SpaceActionRequest }>(`/spaces/${spaceId}/bilibili/action`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  bilibiliVideo: (spaceId: string, bvid: string) =>
    request<BilibiliVideoResponse>(`/spaces/${spaceId}/bilibili/video?bvid=${encodeURIComponent(bvid)}`),
  searchBilibili: (spaceId: string, query: string) =>
    request<{ query: string; items: BilibiliVideoItem[] }>(
      `/spaces/${spaceId}/bilibili/search?q=${encodeURIComponent(query)}`
    ),
  bilibiliHot: (limit = 20) =>
    request<{ success: boolean; items: BilibiliHotItem[]; updatedAt?: string }>(
      `/trending?source=bilibili&limit=${limit}`
    ),
  createRun: (
    id: string,
    input: string,
    proposalMessageId?: string,
    revisedProposal?: { goal: string; steps: string[]; deliverables: string[]; networkPolicy: 'forbidden' | 'allowed' | 'required' | 'runtime' },
    workId?: string
  ) =>
    request<{ run: AgentRun; proposal?: SpaceTaskProposal }>(`/spaces/${id}/runs`, {
      method: 'POST',
      body: JSON.stringify({ input, proposalMessageId, revisedProposal, workId }),
    }),
  rejectTaskProposal: (spaceId: string, messageId: string) =>
    request<{ message: any }>(`/spaces/${spaceId}/messages/${messageId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action: 'reject_task_proposal' }),
    }),
  uploadFile: async (id: string, file: File, options?: { role?: string; workId?: string }) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const formData = new FormData();
    formData.append('file', file);
    if (options?.role) formData.append('role', options.role);
    if (options?.workId) formData.append('workId', options.workId);

    const res = await fetch(`${API_BASE}/spaces/${id}/files`, {
      method: 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    });

    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: 'Upload failed' }));
      throw new Error(error.error || `HTTP ${res.status}`);
    }

    return res.json() as Promise<{ file: any }>;
  },
  getCompressionStats: (id: string) =>
    request<{
      thresholdTokens: number;
      modelContextWindow: number;
      totalTokens: number;
      activeTokens: number;
      savedTokens: number;
      originalCount: number;
      originalTokens: number;
      compressedCount: number;
      compressedTokens: number;
      reductionPercentage: number;
      compressionLevel: 'none' | 'light' | 'moderate' | 'aggressive';
      budgetExceeded: boolean;
      messageCount: number;
      checkpoint: {
        updatedAt: string;
        sourceMessageCount: number;
        sourceTokenCount: number;
        throughMessageId: string;
      } | null;
      compressionHistory: Array<{
        timestamp: string;
        reductionPercentage: number;
        level: string;
        originalTokens: number;
        compressedTokens: number;
      }>;
      lastCompressedAt: string | null;
    }>(`/spaces/${id}/compression-stats`),
  createCheckpoint: (id: string, options?: { preserveRecent?: number }) =>
    request<{ success: boolean; checkpoint: any; archivedCount: number; preservedCount: number }>(
      `/spaces/${id}/compression-stats`,
      { method: 'POST', body: JSON.stringify(options || {}) }
    ),
  clearCheckpoint: (id: string) =>
    request<{ success: boolean }>(`/spaces/${id}/compression-stats`, { method: 'DELETE' }),

  // 谁是卧底 AI 回合推进
  undercoverAiTurn: (
    spaceId: string,
    data: {
      agentId: string;
      action: 'statement' | 'debate' | 'vote' | 'guess';
      [key: string]: any;
    },
    options?: { signal?: AbortSignal }
  ) =>
    request<{
      ok: boolean;
      statement?: string;
      speech?: string;
      debateText?: string;
      suspect?: { playerId: string; playerName: string };
      targetId?: string;
      guessWord?: string;
      reasoning?: string;
      fromFallback?: boolean;
      error?: string;
    }>(`/spaces/${spaceId}/undercover/ai-turn`, {
      method: 'POST',
      body: JSON.stringify(data),
      signal: options?.signal,
    }),

  // 五子棋 AI 落子与战术分析
  gomokuAiTurn: (
    spaceId: string,
    data: {
      board: number[];
      currentTurn: number;
      agentId: string;
      opponentId?: string;
      moveHistory?: any[];
      engineMode?: string;
      [key: string]: any;
    },
    options?: { signal?: AbortSignal }
  ) =>
    request<{
      success?: boolean;
      ok?: boolean;
      row?: number;
      col?: number;
      move?: { row: number; col: number };
      speech?: string;
      tacticalAdvice?: string;
      model?: string;
      modelUsed?: string;
      engine?: string;
      fromFallback?: boolean;
      error?: string;
    }>(`/spaces/${spaceId}/gomoku/ai-turn`, {
      method: 'POST',
      body: JSON.stringify(data),
      signal: options?.signal,
    }),

  // 沉浸跑团 TRPG AI 守秘人叙事与伴聊
  trpgAiTurn: (
    spaceId: string,
    data: {
      state: any;
      actionText: string;
      checkResult?: any;
      localFallbackNarration?: string;
    },
    options?: { signal?: AbortSignal }
  ) =>
    request<{
      ok: boolean;
      narration?: string;
      suggestions?: string[];
      companionSpeech?: { agentId: import('@/lib/workspace/game/trpg/ai-narrator').TrpgCompanionAgentId; text: string };
      fromFallback?: boolean;
      error?: string;
    }>(`/spaces/${spaceId}/trpg/ai-turn`, {
      method: 'POST',
      body: JSON.stringify(data),
      signal: options?.signal,
    }),

  // 对局结束时把游戏经历写入参与 Agent 的个人记忆（不保存对局状态）
  recordGameExperience: (
    spaceId: string,
    data: {
      gameType: 'gomoku' | 'undercover' | 'trpg' | 'turtlesoup' | 'live';
      sessionId: string;
      topic: string;
      summary: string;
      entries: Array<{ agentId: string; agentName?: string; content: string; result?: 'win' | 'loss' | 'draw' }>;
    }
  ) =>
    request<{ ok: boolean; recorded: number }>(`/spaces/${spaceId}/games/experience`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

export const spaceFollowUps = {
  history: (spaceId: string, options: { status: string; page: number; workId?: string }, signal?: AbortSignal) => request<{
    tasks: import('@/types').SpaceFollowUp[]; total: number; page: number; pageSize: number;
    settings: { maxContinuations: number; maxAllowedContinuations: number };
    contractMode: boolean;
    eagle?: import('@/types').EagleMonitorInfo | null;
  }>(`/spaces/${spaceId}/follow-ups?view=history&status=${encodeURIComponent(options.status)}&page=${options.page}${options.workId ? `&workId=${encodeURIComponent(options.workId)}` : ''}`, { signal, cache: 'no-store' }),
  detail: (spaceId: string, taskId: string, signal?: AbortSignal) => request<{
    task: import('@/types').SpaceFollowUp; report: { content: string; createdAt: string; assessment?: { status: string; reason: string } | null } | null; eagle?: import('@/types').EagleMonitorInfo | null;
  }>(`/spaces/${spaceId}/follow-ups?taskId=${encodeURIComponent(taskId)}`, { signal, cache: 'no-store' }),
  list: (spaceId: string, signal?: AbortSignal) => request<{
    tasks: import('@/types').SpaceFollowUp[]; enabled: boolean; schedulerEnabled: boolean;
    qqEnabled: boolean; qqChannel: { ready: boolean; reason: string; channel?: string };
    settings: { maxContinuations: number; maxAllowedContinuations: number };
    contractMode: boolean;
    eagle?: import('@/types').EagleMonitorInfo | null;
  }>(`/spaces/${spaceId}/follow-ups`, { signal, cache: 'no-store' }),
  setEnabled: (spaceId: string, enabled: boolean) => request<{ success: boolean; enabled: boolean }>(`/spaces/${spaceId}/follow-ups`, {
    method: 'PATCH', body: JSON.stringify({ enabled }),
  }),
  setQQEnabled: (spaceId: string, qqEnabled: boolean) => request<{ success: boolean; qqEnabled: boolean }>(`/spaces/${spaceId}/follow-ups`, {
    method: 'PATCH', body: JSON.stringify({ qqEnabled }),
  }),
  setMaxContinuations: (spaceId: string, maxContinuations: number) => request<{ success: boolean; maxContinuations: number }>(`/spaces/${spaceId}/follow-ups`, {
    method: 'PATCH', body: JSON.stringify({ maxContinuations }),
  }),
  cancel: (spaceId: string, id: string) => request<{ success: boolean }>(`/spaces/${spaceId}/follow-ups`, {
    method: 'PATCH', body: JSON.stringify({ id }),
  }),
};

export const cryptoSentinel = {
  get: (spaceId: string) =>
    request<{ success: boolean; data: any }>(`/crypto/sentinel?spaceId=${encodeURIComponent(spaceId)}`),
  save: (data: {
    spaceId: string;
    ambushPlans: any[];
    activePositions: any[];
    reviews?: any[];
    serverSentinelEnabled: boolean;
    autoSyncChatPlans?: boolean;
    deletedSignatures?: string[];
    decisionStatuses?: Record<string, 'accepted' | 'rejected'>;
    handledDecisionIds?: string[];
  }) => request<{ success: boolean; data: any }>('/crypto/sentinel', {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  check: (spaceId: string) =>
    request<{ success: boolean; checkResult?: { lastCheckedAt?: string; alerts?: any[] } }>('/crypto/sentinel', {
      method: 'POST',
      body: JSON.stringify({ spaceId, action: 'check' }),
    }),
  applyDecision: (spaceId: string, messageId: string) =>
    request<{ success: boolean; data: any; plan: any }>('/crypto/sentinel', {
      method: 'POST',
      body: JSON.stringify({ spaceId, action: 'apply-decision', messageId }),
    }),
  rejectDecision: (spaceId: string, messageId: string) =>
    request<{ success: boolean; data: any }>('/crypto/sentinel', {
      method: 'POST',
      body: JSON.stringify({ spaceId, action: 'reject-decision', messageId }),
    }),
};

export interface CryptoEventsData {
  upcoming: EvaluatedEvent[];
  historical: EvaluatedEvent[];
  activeAlerts: EvaluatedEvent[];
  total: number;
}

export const cryptoEvents = {
  collectRelease: (eventId: string) =>
    request<{ success: boolean; data: { status: 'published' | 'pending' | 'retry' | 'idle' | 'busy'; saved?: number; published?: number } }>('/crypto/events/release', {
      method: 'POST', body: JSON.stringify({ eventId }),
    }),
  collectMarket: (eventId: string) =>
    request<{ success: boolean; data: { status: 'complete' | 'retry' | 'idle' | 'busy' | 'rescheduled' } }>('/crypto/events/market', {
      method: 'POST', body: JSON.stringify({ eventId }),
    }),
  list: (params?: { category?: string; symbol?: string }) => {
    const q = new URLSearchParams();
    if (params?.category) q.set('category', params.category);
    if (params?.symbol) q.set('symbol', params.symbol);
    const qs = q.toString();
    return request<{ success: boolean; data: CryptoEventsData }>(`/crypto/events${qs ? `?${qs}` : ''}`, { cache: 'no-store' });
  },
  sync: () =>
    request<{ success: boolean; message: string; data: any }>('/crypto/events', {
      method: 'POST',
    }),
  saveImpact: (eventId: string, impact: Record<string, unknown>) =>
    request<{ success: boolean; data?: { eventId: string; lifecycleState: string }; error?: string }>('/crypto/events', {
      method: 'PUT',
      body: JSON.stringify({ eventId, impact }),
    }),
};

export const downloadKnowledgeFile = spaces.downloadKnowledgeFile;

export const spaceShares = {
  list: () => request<{ shares: SpaceFileShare[] }>('/shares'),
};

export const agentRuns = {
  get: (id: string, afterSequence = 0, signal?: AbortSignal) => request<{ run: AgentRun }>(
    `/runs/${id}${afterSequence > 0 ? `?afterSequence=${afterSequence}` : ''}`, { signal }
  ),
  cancel: (id: string) =>
    request<{ run: AgentRun }>(`/runs/${id}/cancel`, { method: 'POST' }),
  cancelTask: (runId: string, taskId: string) =>
    request<{ run: AgentRun }>(`/runs/${runId}/tasks/${taskId}/cancel`, { method: 'POST' }),
  approveNetwork: (runId: string, approved: boolean) =>
    request<{ run: AgentRun }>(`/runs/${runId}/network-approval`, {
      method: 'POST',
      body: JSON.stringify({ approved }),
    }),
  reviewDispatch: (
    runId: string,
    taskId: string,
    action: 'approve' | 'reject',
    revision?: { agentId: string; title: string; instruction: string; acceptanceCriteria: string },
    feedback?: string
  ) => request<{ run: AgentRun }>(`/runs/${runId}/tasks/${taskId}/dispatch`, {
    method: 'POST',
    body: JSON.stringify({ action, revision, feedback }),
  }),
  reviewTask: (runId: string, taskId: string, action: 'approve' | 'retry' | 'skip', feedback?: string) =>
    request<{ run: AgentRun }>(`/runs/${runId}/tasks/${taskId}/review`, {
      method: 'POST',
      body: JSON.stringify({ action, feedback }),
    }),
  resume: (id: string, answer = '', iterations?: number) =>
    request<{ run: AgentRun }>(`/runs/${id}/resume`, {
      method: 'POST',
      body: JSON.stringify({ answer, iterations }),
    }),
  retry: (id: string) =>
    request<{ run: AgentRun }>(`/runs/${id}/retry`, { method: 'POST' }),
  complete: (id: string) =>
    request<{ run: AgentRun }>(`/runs/${id}/complete`, { method: 'POST' }),
  retryTask: (runId: string, taskId: string) =>
    request<{ run: AgentRun; inheritedWorkspace: boolean }>(`/runs/${runId}/tasks/${taskId}/retry`, { method: 'POST' }),
};

// Favorites
export const favorites = {
  list: () => request<{ favorites: any[] }>('/favorites'),
  add: (agentId: string, source: 'builtin' | 'custom' = 'custom') =>
    request<{ favorite: any }>('/favorites', {
      method: 'POST',
      body: JSON.stringify({ agentId, source }),
    }),
  remove: (agentId: string, source: 'builtin' | 'custom' = 'custom') =>
    request<{ success: boolean }>(`/favorites/${agentId}?source=${source}`, {
      method: 'DELETE',
    }),
};

// Admin
export const admin = {
  dashboard: () => request<{ admin: any; stats: any; recentUsers: any[]; recentAgents: any[] }>('/admin'),
  users: (query?: string) => request<{ users: any[] }>(`/admin/users${query ? `?q=${encodeURIComponent(query)}` : ''}`),
  createUser: (data: { email: string; password: string; name: string; dailyChatLimit?: number | null }) =>
    request<{ user: any }>('/admin/users', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  user: (id: string) => request<{ user: any }>(`/admin/users/${id}`),
  updateUser: (id: string, data: { password?: string; dailyChatLimit?: number | null }) =>
    request<{ success: boolean }>(`/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  resetUserPassword: (id: string, password: string) => admin.updateUser(id, { password }),
  deleteUser: (id: string) =>
    request<{ success: boolean }>(`/admin/users/${id}`, {
      method: 'DELETE',
    }),
  agents: (query?: string) => request<{ agents: any[] }>(`/admin/agents${query ? `?q=${encodeURIComponent(query)}` : ''}`),
  updateAgent: (id: string, data: { isPublic: boolean }) =>
    request<{ agent: any }>(`/admin/agents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteAgent: (id: string) =>
    request<{ success: boolean }>(`/admin/agents/${id}`, {
      method: 'DELETE',
    }),
};

// AI Chat (streaming)
export async function streamChat(data: {
  deepThinking?: boolean;
  message: string;
  history: { role: string; content: string }[];
  attachments?: { type: 'image'; url: string; name?: string; mimeType?: string; size?: number }[];
  context?: string;
  apiBaseUrl?: string;
  apiKey?: string;
  modelName?: string;
  agentSnapshot?: {
    name?: string;
    avatar?: string;
    category?: string;
    tone?: string;
    description?: string;
    systemPrompt?: string;
  };
  conversationId?: string;
  agentId?: string;
  contextMessageLimit?: number;
  skipPersistUserMessage?: boolean;
  onStatus?: (label: string) => void;
  knowledgeEnabled?: boolean;
  companionMode?: boolean;
  onCompanionCue?: (emotion: string) => void;
  onReasoning?: (text: string) => void;
  signal?: AbortSignal;
}): Promise<{ stream: ReadableStream<Uint8Array>; conversationId?: string }> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;

  const res = await fetch(`${API_BASE}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(data),
    signal: data.signal,
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: `Chat request failed: ${res.status}` }));
    throw new Error(error.error || `Chat request failed: ${res.status}`);
  }

  const conversationId = res.headers.get('x-conversation-id') || undefined;
  return { stream: decodeChatBody(res, data.onStatus, data.onCompanionCue, data.onReasoning)!, conversationId };
}

export async function generateConversationImage(data: {
  conversationId: string;
  prompt: string;
  size?: '1024x1024' | '1536x1024' | '1024x1536';
  skipPersistUserMessage?: boolean;
  signal?: AbortSignal;
}) {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  const res = await fetch(`${API_BASE}/conversations/${data.conversationId}/images`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      prompt: data.prompt,
      size: data.size,
      skipPersistUserMessage: data.skipPersistUserMessage,
    }),
    signal: data.signal,
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: `Image generation failed: ${res.status}` }));
    throw new Error(error.error || `Image generation failed: ${res.status}`);
  }
  return res.json() as Promise<{ userMessage?: any; message: any }>;
}

export async function streamSpaceMessage(data: {
  spaceId: string;
  message: string;
  deepThinking?: boolean;
  history: { role: string; content: string; speakerAgentId?: string | null; replyKind?: 'background' | 'awaiting_user' }[];
  targetAgentId?: string;
  interactionMode?: 'chat' | 'multi_reply' | 'coordinated_turn' | 'coordination_summary';
  coordinationScope?: {
    scopeId: string;
    mode: 'broadcast' | 'discussion' | 'review' | 'decision' | 'relay';
    topic: string;
    participantIds: string[];
  };
  multiReplyIndex?: number;
  imageGenerationRequested?: boolean;
  skipPersistUserMessage?: boolean;
  persistMessages?: boolean;
  isolatedContext?: boolean;
  contextAgentIds?: string[];
  skillId?: string;
  workId?: string;
  peerRelayTargets?: string[];
  hasQueuedReply?: boolean;
  isHandoffTurn?: boolean;
  signal?: AbortSignal;
}): Promise<{ stream: ReadableStream<Uint8Array>; speakerAgentId?: string; speakerAgentName?: string; workspaceFilesChanged: number; streamFormat?: 'pi-ndjson' }> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
  const requestId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const res = await fetch(`${API_BASE}/spaces/${data.spaceId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'X-Space-Message-Request-Id': requestId,
    },
    body: JSON.stringify({
      message: data.message,
      history: data.history,
      deepThinking: data.deepThinking,
      targetAgentId: data.targetAgentId,
      interactionMode: data.interactionMode,
      coordinationScope: data.coordinationScope,
      multiReplyIndex: data.multiReplyIndex,
      imageGenerationRequested: data.imageGenerationRequested,
      skipPersistUserMessage: data.skipPersistUserMessage,
      persistMessages: data.persistMessages,
      isolatedContext: data.isolatedContext,
      contextAgentIds: data.contextAgentIds,
      skillId: data.skillId,
      workId: data.workId,
      peerRelayTargets: data.peerRelayTargets,
      hasQueuedReply: data.hasQueuedReply,
      isHandoffTurn: data.isHandoffTurn,
    }),
    signal: data.signal,
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: `Space message failed: ${res.status}` }));
    throw new Error(error.error || `Space message failed: ${res.status}`);
  }

  return {
    stream: res.body!,
    speakerAgentId: res.headers.get('x-speaker-agent-id') || undefined,
    speakerAgentName: decodeURIComponent(res.headers.get('x-speaker-agent-name') || ''),
    workspaceFilesChanged: Number.parseInt(res.headers.get('x-workspace-files-changed') || '0', 10) || 0,
    streamFormat: res.headers.get('x-space-stream-format') === 'pi-ndjson' ? 'pi-ndjson' : undefined,
  };
}

// User
export const weather = {
  locations: (location: string) => request<{ locations: Array<{ id: string; name: string; city?: string; province?: string; country?: string }> }>(`/weather?kind=locations&location=${encodeURIComponent(location)}`),
};

export const user = {
  get: () => request<{ user: any }>('/user'),
  update: (data: {
    name?: string | null;
    avatar?: string | null;
    apiBaseUrl?: string | null;
    apiKey?: string | null;
    modelName?: string | null;
    modelContextWindow?: number;
    customModelEnabled?: boolean;
    imageModelEnabled?: boolean;
    imageModelName?: string | null;
    imageModelSize?: string | null;
    imageModelProtocol?: 'OPENAI_IMAGES' | 'OPENAI_CHAT';
    imageApiBaseUrl?: string | null;
    imageApiKey?: string | null;
    tavilyApiKey?: string | null;
    defaultWeatherLocation?: { id: string; name: string } | null;
    assistantMcpServers?: AssistantMcpServer[];
    defaultStyle?: string | null;
    contextMessageLimit?: number;
  }) =>
    request<{ user: any }>('/user', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  testModel: (data: { apiBaseUrl: string; apiKey: string; modelName: string; agentId?: string; inheritAgentModel?: boolean }) =>
    request<{ ok: boolean; message: string }>('/user/test-model', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  models: (data: { apiBaseUrl: string; apiKey: string; agentId?: string; inheritAgentModel?: boolean }, signal?: AbortSignal) =>
    request<{ models: string[] }>('/user/models', {
      method: 'POST',
      body: JSON.stringify(data),
      signal,
    }),
};

// MCP Tools
export const mcp = {
  test: (data: { url: string; headers?: Record<string, string>; id?: string }) =>
    request<McpProbeResult>('/mcp/test', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

// Uploads
export const uploads = {
  image: async (file: File) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch(`${API_BASE}/uploads/images`, {
      method: 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    });

    if (!res.ok) {
      const error = await res.json().catch(() => ({ error: 'Upload failed' }));
      throw new Error(error.error || `HTTP ${res.status}`);
    }

    return res.json() as Promise<{ attachment: { type: 'image'; url: string; name?: string; mimeType?: string; size?: number } }>;
  },
};

// TTS
export const tts = {
  getVoices: () => request<{ ok: boolean; voices: any[] }>('/tts'),
  synthesizeBlob: async (text: string, options?: { voice?: string; rate?: string; pitch?: string; cacheNamespace?: 'gomoku' }, signal?: AbortSignal) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const res = await fetch(`${API_BASE}/tts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ text, ...options }),
      signal,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'TTS request failed' }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    return res.blob();
  },
  stream: async (text: string, options?: { voice?: string }, signal?: AbortSignal) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const res = await fetch(`${API_BASE}/tts/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ text, ...options }),
      signal,
    });
    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({ error: 'Streaming TTS request failed' }));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    return res.body;
  },
  getAudioUrl: (text: string, options?: { voice?: string; rate?: string; pitch?: string }) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    const params = new URLSearchParams({ text });
    if (options?.voice) params.set('voice', options.voice);
    if (options?.rate) params.set('rate', options.rate);
    if (options?.pitch) params.set('pitch', options.pitch);
    if (token) params.set('token', token);
    return `${API_BASE}/tts?${params.toString()}`;
  },
};

export interface PersonalConnector {
  id: string; toolId: string; name: string; url: string;
  catalogId?: string | null; hasHeaders: boolean; createdAt: string; updatedAt: string;
}
export type ConnectorScope = 'assistant' | 'agent' | 'space';
export interface ConnectorTarget { scope: ConnectorScope; scopeId: string; name: string; connectorIds: string[] }
export interface FeishuRuntime {
  ready: boolean; platform: string; expectedVersion: string;
  cli: { status: string; message: string; version: string | null };
  sandbox: { status: string; message: string };
}
export type ConnectorInput = { toolId: string; name: string; url: string; headers?: Record<string, string>; catalogId?: string };
export const connectors = {
  mailStatus: (id: string) => request<{ provider: string; email: string }>('/connectors/' + encodeURIComponent(id) + '/mail'),
  feishuRuntime: () => request<FeishuRuntime>('/connectors/feishu/runtime'),
  targets: () => request<{ targets: ConnectorTarget[] }>('/connectors/targets'),
  feishuStatus: (id: string) => request<any>('/connectors/' + encodeURIComponent(id) + '/feishu'),
  feishuAction: (id: string, data: Record<string, any>) => request<any>('/connectors/' + encodeURIComponent(id) + '/feishu', { method: 'POST', body: JSON.stringify(data) }),
  feishuFiles: (id: string, scope: string, scopeId: string, file?: string) => request<any>('/connectors/' + encodeURIComponent(id) + '/feishu?' + new URLSearchParams({ action: 'files', scope, scopeId, ...(file ? { file } : {}) })),
  list: () => request<{ connectors: PersonalConnector[] }>('/connectors'),
  save: (data: ConnectorInput, id?: string) => request<{ connector: PersonalConnector }>(id ? '/connectors/' + encodeURIComponent(id) : '/connectors', { method: id ? 'PATCH' : 'POST', body: JSON.stringify(data) }),
  delete: (id: string) => request<{ ok: boolean }>('/connectors/' + encodeURIComponent(id), { method: 'DELETE' }),
  test: (id: string) => request<McpProbeResult>('/connectors/' + encodeURIComponent(id) + '/test', { method: 'POST' }),
  bindings: (scope: ConnectorScope, scopeId?: string) => request<{ connectorIds: string[] }>('/connectors/bindings?' + new URLSearchParams({ scope, ...(scopeId ? { scopeId } : {}) })),
  bind: (scope: ConnectorScope, scopeId: string | undefined, connectorId: string, enabled: boolean) => request<{ ok: boolean }>('/connectors/bindings', { method: 'PATCH', body: JSON.stringify({ scope, scopeId, connectorId, enabled }) }),
};

export interface PlatformNotificationConfig {
  baseUrl: string;
  targetType: 'PRIVATE' | 'GROUP';
  targetId: string;
  enabled: boolean;
  tokenConfigured?: boolean;
}
export const platformNotifications = {
  get: () => request<{ config: PlatformNotificationConfig | null }>('/platform-notifications'),
  save: (data: PlatformNotificationConfig & { token: string }) => request<{ config: PlatformNotificationConfig }>('/platform-notifications', { method: 'PUT', body: JSON.stringify(data) }),
  test: () => request<{ success: boolean }>('/platform-notifications', { method: 'POST' }),
  remove: () => request<{ success: boolean }>('/platform-notifications', { method: 'DELETE' }),
};

export interface InboxNotification {
  id: string; kind: string; title: string; content: string; sourceHref: string | null; readAt: string | null; createdAt: string;
  deliveries: { channel: string; status: string; error: string | null; sentAt: string | null }[];
}
export const notifications = {
  list: (filter = 'ALL', page = 1, signal?: AbortSignal) => request<{ notifications: InboxNotification[]; unread: number; total: number; page: number; pageSize: number }>(`/notifications?${new URLSearchParams({ filter, page: String(page) })}`, { signal }),
  read: (id: string) => request('/notifications', { method: 'PATCH', body: JSON.stringify({ action: 'read', id }) }),
  readAll: () => request('/notifications', { method: 'PATCH', body: JSON.stringify({ action: 'read-all' }) }),
};
