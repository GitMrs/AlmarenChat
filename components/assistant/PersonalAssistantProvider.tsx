'use client';

import { ASSISTANT_RECENT_MESSAGE_LIMIT, estimateRequestTokens } from '@/lib/memory/conversation-context-policy.mjs';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, ArrowLeft, Bell, Check, CheckSquare, ChevronDown, ChevronUp, Clock, History, ImagePlus, Loader2, MessageCircleHeart, PanelRightClose, Pin, Plus, Send, Settings2, Sparkles, Square, Trash2, X } from 'lucide-react';
import ComposerModelOptions, { ComposerModelSourceSwitch } from '@/components/chat/ComposerModelOptions';
import ComposerShell from '@/components/chat/ComposerShell';
import MessageActions from '@/components/chat/MessageActions';
import MessageBubbleFrame from '@/components/chat/MessageBubbleFrame';
import MessageContent from '@/components/chat/MessageContent';
import MessageReasoning from '@/components/chat/MessageReasoning';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import { AssistantContextModal } from '@/components/assistant/AssistantContextModal';
import { assistant, uploads } from '@/lib/client/api';
import { completeBrowserModel, readBrowserModelConfigForScope, streamBrowserModel } from '@/lib/web/browser-model';
import type { BrowserModelSource } from '@/lib/web/browser-model';
import { cn } from '@/lib/client/utils';
import { getMessageReasoning, withMessageReasoning } from '@/lib/chat/reasoning.mjs';
import { shouldExtractMemorySuggestion } from '@/lib/personal-assistant/memory-intent.mjs';
import type { AssistantConversationSummary, AssistantExperience, AssistantReminder, AssistantReminderCandidate, Message, MessageAttachment, PersonalAssistantBootstrap } from '@/types';
import { createClientId } from '@/lib/client/client-id';
import { useMessageHistory } from '@/hooks/useMessageHistory';

const HIDDEN_PATHS = ['/login'];

function formatTime(dateStr: string) {
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} 天前`;
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit' }).format(date);
}

function isProactive(val: unknown): boolean {
  if (val === false || val === 0 || val === '0' || val === 'false') return false;
  return true;
}

function playGentleReminderChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    // 温和自然的三度大调和弦轻音：E5, G#5, B5
    const notes = [659.25, 830.61, 987.77];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0, now + idx * 0.14);
      gain.gain.linearRampToValueAtTime(0.12, now + idx * 0.14 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 1.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 1.3);
    });
  } catch {}
}

function formatReminderDue(dueTimeStr: string | null) {
  if (!dueTimeStr) return '随手便签';
  const due = new Date(dueTimeStr);
  const now = new Date();
  const isToday = due.toDateString() === now.toDateString();
  const tomorrow = new Date(now.getTime() + 86400000);
  const isTomorrow = due.toDateString() === tomorrow.toDateString();
  const timeStr = `${String(due.getHours()).padStart(2, '0')}:${String(due.getMinutes()).padStart(2, '0')}`;
  if (isToday) return `今天 ${timeStr}`;
  if (isTomorrow) return `明天 ${timeStr}`;
  return `${due.getMonth() + 1}/${due.getDate()} ${timeStr}`;
}

const LAUNCHER_STORAGE_KEY = 'almaren_assistant_launcher_pos_v1';
const BUTTON_SIZE = 44;
const EDGE_MARGIN_DESKTOP = 24;
const EDGE_MARGIN_MOBILE = 16;
const TOP_MARGIN = 64;

interface LauncherPos {
  x: number;
  y: number;
  side: 'left' | 'right';
}

function AssistantLauncher({
  open,
  onClick,
  proactiveGreeting,
  proactiveGreetingCollapsed = false,
  onDismissGreeting,
  onAcceptGreeting,
  proactiveEnabled = true,
  activeReminderAlert,
  onCompleteReminder,
  onSnoozeReminder,
  onDismissReminderAlert,
  pendingCount = 0,
}: {
  open: boolean;
  onClick: () => void;
  proactiveGreeting?: { deliveryId: string; text: string; name?: string; avatar?: string } | null;
  proactiveGreetingCollapsed?: boolean;
  onDismissGreeting?: () => void;
  onAcceptGreeting?: (text: string, deliveryId: string) => void;
  proactiveEnabled?: boolean;
  activeReminderAlert?: AssistantReminder | null;
  onCompleteReminder?: (id: string) => void;
  onSnoozeReminder?: (id: string) => void;
  onDismissReminderAlert?: () => void;
  pendingCount?: number;
}) {
  const [mobile, setMobile] = useState(false);
  const [pos, setPos] = useState<LauncherPos | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hasMoved, setHasMoved] = useState(false);

  const dragRef = useRef<{
    startX: number;
    startY: number;
    startPosX: number;
    startPosY: number;
    active: boolean;
    moved: boolean;
  }>({
    startX: 0,
    startY: 0,
    startPosX: 0,
    startPosY: 0,
    active: false,
    moved: false,
  });

  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const isMobileNow = query.matches;
    setMobile(isMobileNow);

    const margin = isMobileNow ? EDGE_MARGIN_MOBILE : EDGE_MARGIN_DESKTOP;
    const bottomMargin = isMobileNow ? 80 : 24;
    const minY = TOP_MARGIN;
    const maxY = typeof window !== 'undefined' ? window.innerHeight - BUTTON_SIZE - bottomMargin : 600;

    try {
      const saved = localStorage.getItem(LAUNCHER_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.y === 'number' && (parsed.side === 'left' || parsed.side === 'right')) {
          const x = parsed.side === 'left' ? margin : window.innerWidth - BUTTON_SIZE - margin;
          const y = Math.max(minY, Math.min(maxY, parsed.y));
          setPos({ x, y, side: parsed.side });
          return;
        }
      }
    } catch {}

    if (typeof window !== 'undefined') {
      setPos({
        x: window.innerWidth - BUTTON_SIZE - margin,
        y: Math.max(minY, window.innerHeight - BUTTON_SIZE - bottomMargin),
        side: 'right',
      });
    }

    const handleResize = () => {
      const currentIsMobile = query.matches;
      setMobile(currentIsMobile);
      setPos((prev) => {
        if (!prev) return prev;
        const currentMargin = currentIsMobile ? EDGE_MARGIN_MOBILE : EDGE_MARGIN_DESKTOP;
        const currentBottomMargin = currentIsMobile ? 80 : 24;
        const currentMaxY = window.innerHeight - BUTTON_SIZE - currentBottomMargin;
        const newX = prev.side === 'left' ? currentMargin : window.innerWidth - BUTTON_SIZE - currentMargin;
        const newY = Math.max(TOP_MARGIN, Math.min(currentMaxY, prev.y));
        return { x: newX, y: newY, side: prev.side };
      });
    };

    window.addEventListener('resize', handleResize);
    query.addEventListener('change', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
      query.removeEventListener('change', handleResize);
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const margin = mobile ? EDGE_MARGIN_MOBILE : EDGE_MARGIN_DESKTOP;
    const bottomMargin = mobile ? 80 : 24;
    const currentPos = pos || {
      x: window.innerWidth - BUTTON_SIZE - margin,
      y: window.innerHeight - BUTTON_SIZE - bottomMargin,
      side: 'right' as const,
    };
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startPosX: currentPos.x,
      startPosY: currentPos.y,
      active: true,
      moved: false,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > 4) {
      dragRef.current.moved = true;
      setHasMoved(true);
    }

    const margin = mobile ? EDGE_MARGIN_MOBILE : EDGE_MARGIN_DESKTOP;
    const bottomMargin = mobile ? 80 : 24;
    const minX = margin;
    const maxX = window.innerWidth - BUTTON_SIZE - margin;
    const minY = TOP_MARGIN;
    const maxY = window.innerHeight - BUTTON_SIZE - bottomMargin;

    const newX = Math.max(minX, Math.min(maxX, dragRef.current.startPosX + dx));
    const newY = Math.max(minY, Math.min(maxY, dragRef.current.startPosY + dy));
    const side = newX < window.innerWidth / 2 ? 'left' : 'right';

    setPos({ x: newX, y: newY, side });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    setIsDragging(false);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}

    if (dragRef.current.moved) {
      const margin = mobile ? EDGE_MARGIN_MOBILE : EDGE_MARGIN_DESKTOP;
      const bottomMargin = mobile ? 80 : 24;
      const minY = TOP_MARGIN;
      const maxY = window.innerHeight - BUTTON_SIZE - bottomMargin;

      const currentPos = pos || {
        x: window.innerWidth - BUTTON_SIZE - margin,
        y: window.innerHeight - BUTTON_SIZE - bottomMargin,
        side: 'right' as const,
      };

      const isLeft = currentPos.x < window.innerWidth / 2;
      const snappedX = isLeft ? margin : window.innerWidth - BUTTON_SIZE - margin;
      const clampedY = Math.max(minY, Math.min(maxY, currentPos.y));
      const side = isLeft ? 'left' : 'right';

      const finalPos: LauncherPos = { x: snappedX, y: clampedY, side };
      setPos(finalPos);
      try {
        localStorage.setItem(LAUNCHER_STORAGE_KEY, JSON.stringify(finalPos));
      } catch {}

      setTimeout(() => {
        setHasMoved(false);
        dragRef.current.moved = false;
      }, 60);
    } else {
      setHasMoved(false);
      dragRef.current.moved = false;
      if (proactiveGreeting && proactiveGreetingCollapsed && !activeReminderAlert) {
        onAcceptGreeting?.(proactiveGreeting.text, proactiveGreeting.deliveryId);
      } else {
        onClick();
      }
    }
  };

  const isLeft = pos?.side === 'left';
  const isNearTop = (pos?.y ?? 999) < 200;

  return (
    <div
      style={{
        position: 'fixed',
        left: pos ? `${pos.x}px` : undefined,
        top: pos ? `${pos.y}px` : undefined,
        right: pos ? undefined : (mobile ? '16px' : '24px'),
        bottom: pos ? undefined : (mobile ? 'calc(80px + env(safe-area-inset-bottom, 0px))' : '24px'),
        zIndex: 65,
        touchAction: 'none',
        transition: isDragging
          ? 'none'
          : 'left 0.3s cubic-bezier(0.2, 0.8, 0.2, 1), top 0.3s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.2s, transform 0.2s',
      }}
      data-assistant-launcher
      className={cn('fixed z-[65] select-none', open && 'pointer-events-none scale-90 opacity-0')}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {/* 待办闹钟专属微光弹窗（优先级最高） */}
      {activeReminderAlert ? (
        <div
          role="alert"
          aria-live="assertive"
          onPointerDown={(e) => e.stopPropagation()}
          className={cn(
            'absolute w-76 rounded-2xl border border-orange-300 bg-white/98 p-3.5 shadow-2xl backdrop-blur-md transition animate-in fade-in duration-300 text-left z-10 cursor-default',
            isNearTop ? 'top-14 slide-in-from-top-2' : 'bottom-14 slide-in-from-bottom-2',
            isLeft ? 'left-0' : 'right-0'
          )}
        >
          <div className="flex items-center justify-between gap-1.5 pb-1 text-[11px] font-black text-orange-950">
            <div className="flex items-center gap-1.5">
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-orange-400 opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-orange-500" />
              </span>
              <span>⏰ 小伴提醒到啦</span>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDismissReminderAlert?.();
              }}
              aria-label="关闭提醒"
              className="flex h-5 w-5 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer transition"
            >
              <X size={12} />
            </button>
          </div>
          <p className="mt-1 text-xs font-black leading-5 text-slate-900">
            {activeReminderAlert.content}
          </p>
          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              onClick={() => onCompleteReminder?.(activeReminderAlert.id)}
              className="flex-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-black text-white hover:bg-emerald-700 transition active:scale-95 cursor-pointer text-center"
            >
              ✓ 知道了 / 完成
            </button>
            <button
              type="button"
              onClick={() => onSnoozeReminder?.(activeReminderAlert.id)}
              className="rounded-lg border border-black/10 bg-slate-100 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-200 transition active:scale-95 cursor-pointer text-center"
            >
              💤 延后10分钟
            </button>
          </div>
          <div
            className={cn(
              'absolute h-3 w-3 rotate-45 border-orange-300 bg-white',
              isNearTop ? '-top-1.5 border-t border-l' : '-bottom-1.5 border-b border-r',
              isLeft ? 'left-4' : 'right-4'
            )}
          />
        </div>
      ) : proactiveGreeting && !proactiveGreetingCollapsed ? (
        /* 柔和微光的主动关怀悬浮气泡 */
        <div
          role="status"
          aria-live="polite"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => onAcceptGreeting?.(proactiveGreeting.text, proactiveGreeting.deliveryId)}
          className={cn(
            'absolute w-72 rounded-2xl border border-amber-200/90 bg-white/95 p-3.5 shadow-xl backdrop-blur-md transition animate-in fade-in duration-300 text-left cursor-pointer group hover:border-amber-300',
            isNearTop ? 'top-14 slide-in-from-top-2' : 'bottom-14 slide-in-from-bottom-2',
            isLeft ? 'left-0' : 'right-0'
          )}
        >
          <div className="flex items-center justify-between gap-1.5 pb-1 text-[11px] font-black text-amber-900">
            <div className="flex items-center gap-1.5">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              </span>
              <span>{proactiveGreeting.name || '小伴'} · 轻声问候</span>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDismissGreeting?.();
              }}
              aria-label="关闭问候"
              className="flex h-5 w-5 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer transition"
            >
              <X size={12} />
            </button>
          </div>
          <p className="mt-1 text-xs font-semibold leading-5 text-slate-800">
            {proactiveGreeting.text}
          </p>
          <div className="mt-2.5 flex items-center justify-between text-[10px] font-bold text-slate-400">
            <span className="text-amber-800/80 group-hover:text-amber-950 transition flex items-center gap-1">
              点击与小伴聊聊 →
            </span>
            <span className="text-slate-300">8s 后自动收起</span>
          </div>
          {/* 小气泡尖角 */}
          <div
            className={cn(
              'absolute h-3 w-3 rotate-45 border-amber-200/90 bg-white',
              isNearTop ? '-top-1.5 border-t border-l' : '-bottom-1.5 border-b border-r',
              isLeft ? 'left-4' : 'right-4'
            )}
          />
        </div>
      ) : null}

      <button
        type="button"
        onClick={(e) => {
          if (hasMoved || dragRef.current.moved) {
            e.stopPropagation();
            return;
          }
          if (proactiveGreeting && proactiveGreetingCollapsed && !activeReminderAlert) {
            onAcceptGreeting?.(proactiveGreeting.text, proactiveGreeting.deliveryId);
            return;
          }
          onClick();
        }}
        aria-label="打开个人助理"
        title={activeReminderAlert
          ? `⏰ 提醒：${activeReminderAlert.content}`
          : proactiveGreeting && proactiveGreetingCollapsed
            ? '有一条未读问候'
            : proactiveEnabled ? '小伴在线陪伴中（按住可拖动位置）' : '小伴待命中（按住可拖动位置）'}
        className={cn(
          'flex h-11 w-11 items-center justify-center rounded-full border bg-white text-slate-700 shadow-lg transition hover:-translate-y-0.5 hover:text-slate-950',
          isDragging ? 'cursor-grabbing scale-105 shadow-2xl' : 'cursor-grab',
          activeReminderAlert ? 'border-orange-400 ring-4 ring-orange-200 animate-bounce' : 'border-black/10'
        )}
      >
        <div className="relative flex items-center justify-center pointer-events-none">
          {activeReminderAlert ? (
            <Bell size={21} className="text-orange-600 animate-pulse" />
          ) : (
            <MessageCircleHeart size={21} />
          )}
          {activeReminderAlert ? (
            <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-orange-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full border-2 border-white bg-orange-500" />
            </span>
          ) : proactiveGreeting && proactiveGreetingCollapsed ? (
            <span className="absolute -top-2 -right-2 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-amber-500 px-1 text-[10px] font-black text-white shadow-sm">
              1
            </span>
          ) : pendingCount > 0 ? (
            <span className="absolute -top-1.5 -right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-black text-white shadow-xs">
              {pendingCount}
            </span>
          ) : proactiveEnabled ? (
            <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-40" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full border-2 border-white bg-emerald-500" />
            </span>
          ) : null}
        </div>
      </button>
    </div>
  );
}

export default function PersonalAssistantProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<PersonalAssistantBootstrap | null>(null);
  const [loading, setLoading] = useState(false);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState('');
  const [webStatus, setWebStatus] = useState('');
  const [loggedIn, setLoggedIn] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [conversations, setConversations] = useState<AssistantConversationSummary[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [busyConversationId, setBusyConversationId] = useState<string | null>(null);
  const [pendingDeleteConversation, setPendingDeleteConversation] = useState<AssistantConversationSummary | null>(null);
  const [deletingConversation, setDeletingConversation] = useState(false);
  const [bubbleSuggestions, setBubbleSuggestions] = useState<Record<string, Array<{ content: string; category: string; factKey?: string; evidenceQuote?: string; sourceMessageId?: string }>>>({});
  const [savedTips, setSavedTips] = useState<Record<string, string>>({});
  const [topicSummaryModal, setTopicSummaryModal] = useState<{
    suggestions: Array<{ content: string; category: string; factKey?: string; evidenceQuote?: string; sourceMessageId?: string }>;
    selected: Set<number>;
  } | null>(null);
  const [extractingSummary, setExtractingSummary] = useState(false);
  const [confirmClearAssistantOpen, setConfirmClearAssistantOpen] = useState(false);
  const [clearingAssistantMessages, setClearingAssistantMessages] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [activeActionMessageId, setActiveActionMessageId] = useState<string | null>(null);
  const [pendingDeleteMessage, setPendingDeleteMessage] = useState<Message | null>(null);
  const [deletingMessageId, setDeletingMessageId] = useState<string | null>(null);
  const [contextModalOpen, setContextModalOpen] = useState(false);

  const contextLimit = data?.contextMessageLimit ?? ASSISTANT_RECENT_MESSAGE_LIMIT;
  const recentCandidates = (data?.messages || []).filter(m => (m.role === 'user' || m.role === 'assistant') && m.content.trim()).slice(-contextLimit);
  const activeMessageCount = recentCandidates.length;
  const estimatedActiveTokens = estimateRequestTokens(recentCandidates);
  const estimatedTokensText = estimatedActiveTokens >= 1000
    ? `${(estimatedActiveTokens / 1000).toFixed(1)}k`
    : `${estimatedActiveTokens}`;

  const handleExperienceArchived = (exp: AssistantExperience) => {
    setData((prev) => {
      if (!prev) return prev;
      const endAtTime = new Date(exp.endAt).getTime();
      const updatedMessages = prev.messages.map((m) => {
        if (!m.assistantExperienceId && new Date(m.createdAt).getTime() <= endAtTime) {
          return { ...m, assistantExperienceId: exp.id };
        }
        return m;
      });
      const updatedExperiences = [exp, ...(prev.experiences || [])];
      return {
        ...prev,
        messages: updatedMessages,
        experiences: updatedExperiences,
      };
    });
  };

  const handleExperienceDeleted = (deletedId: string) => {
    setData((prev) => {
      if (!prev) return prev;
      const updatedMessages = prev.messages.map((m) => {
        if (m.assistantExperienceId === deletedId) {
          return { ...m, assistantExperienceId: null };
        }
        return m;
      });
      const updatedExperiences = (prev.experiences || []).filter((e) => e.id !== deletedId);
      return {
        ...prev,
        messages: updatedMessages,
        experiences: updatedExperiences,
      };
    });
  };

  const handleClearAssistantMessages = async () => {
    setClearingAssistantMessages(true);
    try {
      if (!data) return;
      await assistant.clearMessages(data.conversationId);
      resetHistory({ messages: [], hasMore: false });
      setData((prev) => (prev ? { ...prev, hasMore: false } : prev));
      setConfirmClearAssistantOpen(false);
    } catch (e) {
      console.error('Failed to clear assistant messages:', e);
    } finally {
      setClearingAssistantMessages(false);
    }
  };
  const [proactiveGreeting, setProactiveGreeting] = useState<{
    deliveryId: string;
    text: string;
    expiresAt?: string;
    name?: string;
    avatar?: string;
  } | null>(null);
  const [proactiveGreetingCollapsed, setProactiveGreetingCollapsed] = useState(false);
  const [localProactive, setLocalProactive] = useState<boolean | null>(() => {
    if (typeof window === 'undefined') return null;
    const saved = localStorage.getItem('almaren_assistant_proactive_enabled');
    if (saved === 'false' || saved === '0') return false;
    if (saved === 'true' || saved === '1') return true;
    return null;
  });
  const [toolsOpen, setToolsOpen] = useState(false);
  const [deepThinking, setDeepThinking] = useState(false);
  const [reminders, setReminders] = useState<AssistantReminder[]>([]);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [activeReminderAlert, setActiveReminderAlert] = useState<AssistantReminder | null>(null);
  const [remindToast, setRemindToast] = useState<string | null>(null);
  const [newNoteText, setNewNoteText] = useState('');
  const [addingNote, setAddingNote] = useState(false);
  const [pendingReminderCandidates, setPendingReminderCandidates] = useState<{
    candidates: AssistantReminderCandidate[];
    sourceMessageId: string;
  } | null>(null);
  const [creatingReminderCandidates, setCreatingReminderCandidates] = useState(false);
  const [modelSource, setModelSource] = useState<BrowserModelSource>('ONLINE');
  const [ollamaAvailable, setOllamaAvailable] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<MessageAttachment | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const followMessagesRef = useRef(true);
  const { hasMoreMessages, loadingMoreMessages, historyError, loadMoreMessages, resetHistory } = useMessageHistory<Message>({
    scopeId: data?.conversationId || '',
    scrollRef: listRef,
    initialHasMore: Boolean(data?.hasMore),
    controlledState: {
      messages: data?.messages || [],
      setMessages: update => setData(current => current && current.conversationId === data?.conversationId ? {
        ...current, messages: typeof update === 'function' ? update(current.messages) : update,
      } : current),
    },
    fetchPage: options => assistant.getMessages(data!.conversationId, options),
    onBeforePrepend: () => { followMessagesRef.current = false; },
  });
  const abortRef = useRef<AbortController | null>(null);
  const proactiveNextCheckAtRef = useRef(0);
  const toolsRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const hidden = HIDDEN_PATHS.some((path) => pathname.startsWith(path));

  useEffect(() => {
    if (!open) return;
    const scrollY = window.scrollY;
    const bodyStyle = document.body.style;
    const rootStyle = document.documentElement.style;
    const previous = {
      bodyOverflow: bodyStyle.overflow,
      bodyPosition: bodyStyle.position,
      bodyTop: bodyStyle.top,
      bodyWidth: bodyStyle.width,
      rootOverflow: rootStyle.overflow,
      rootOverscrollBehavior: rootStyle.overscrollBehavior,
    };

    rootStyle.overflow = 'hidden';
    rootStyle.overscrollBehavior = 'none';
    bodyStyle.overflow = 'hidden';
    bodyStyle.position = 'fixed';
    bodyStyle.top = `-${scrollY}px`;
    bodyStyle.width = '100%';

    return () => {
      bodyStyle.overflow = previous.bodyOverflow;
      bodyStyle.position = previous.bodyPosition;
      bodyStyle.top = previous.bodyTop;
      bodyStyle.width = previous.bodyWidth;
      rootStyle.overflow = previous.rootOverflow;
      rootStyle.overscrollBehavior = previous.rootOverscrollBehavior;
      window.scrollTo(0, scrollY);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const config = readBrowserModelConfigForScope('GLOBAL');
    const local = config.source === 'OLLAMA';
    setModelSource(config.source);
    setOllamaAvailable(Boolean(config.baseUrl && config.model));
  }, [data?.conversationId, open]);

  useEffect(() => {
    if (!toolsOpen) return;
    const close = (event: PointerEvent) => {
      if (!toolsRef.current?.contains(event.target as Node)) setToolsOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [toolsOpen]);

  useEffect(() => {
    const syncAuth = () => {
      setLoggedIn(Boolean(localStorage.getItem('token')));
    };
    syncAuth();
    window.addEventListener('storage', syncAuth);
    window.addEventListener('almaren-auth-change', syncAuth);
    return () => {
      window.removeEventListener('storage', syncAuth);
      window.removeEventListener('almaren-auth-change', syncAuth);
    };
  }, [pathname]);

  useEffect(() => {
    const invalidate = () => {
      failedAtRef.current = 0;
      setData(null);
    };
    const handleOpen = () => {
      setLoggedIn(Boolean(localStorage.getItem('token')));
      setOpen(true);
    };
    window.addEventListener('personal-assistant-updated', invalidate);
    window.addEventListener('open-personal-assistant', handleOpen);
    return () => {
      window.removeEventListener('personal-assistant-updated', invalidate);
      window.removeEventListener('open-personal-assistant', handleOpen);
    };
  }, []);
  useEffect(() => {
    const onProactiveChanged = (event: Event) => {
      const customEvent = event as CustomEvent<{ enabled: boolean }>;
      if (typeof customEvent.detail?.enabled === 'boolean') {
        const val = customEvent.detail.enabled;
        setLocalProactive(val);
        setData((current) => current ? {
          ...current,
          profile: { ...current.profile, proactiveEnabled: val },
        } : current);
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'almaren_assistant_proactive_enabled' && event.newValue) {
        const val = event.newValue === 'true' || event.newValue === '1';
        setLocalProactive(val);
        setData((current) => current ? {
          ...current,
          profile: { ...current.profile, proactiveEnabled: val },
        } : current);
      }
    };
    window.addEventListener('personal-assistant-proactive-changed', onProactiveChanged);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('personal-assistant-proactive-changed', onProactiveChanged);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const loadingRef = useRef(false);
  const failedAtRef = useRef(0);

  const load = useCallback(async () => {
    if (typeof window === 'undefined' || !localStorage.getItem('token') || data || loadingRef.current) return;
    // 防御死循环重试：若上一次请求失败，10 秒内禁止静默重发
    if (Date.now() - failedAtRef.current < 10000) return;

    loadingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const res = await assistant.get();
      setData(res);
      if (res?.reminders) setReminders(res.reminders);
      const isEnabled = isProactive(res?.profile?.proactiveEnabled);
      setLocalProactive(isEnabled);
      localStorage.setItem('almaren_assistant_proactive_enabled', String(isEnabled));
      failedAtRef.current = 0;
    } catch (err: any) {
      failedAtRef.current = Date.now();
      if (err.message !== 'Unauthorized') setError(err.message || '助理加载失败');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [data]);

  useEffect(() => {
    if (loggedIn && !hidden) load();
    else if (open) load();
  }, [loggedIn, hidden, open, pathname, load]);

  // 定时提醒巡检调度器：每 6 秒检查是否有到期的待办事项
  useEffect(() => {
    if (!loggedIn || hidden) return;

    const checkReminders = () => {
      const now = Date.now();
      const due = reminders.find((r) => {
        if (r.status !== 'PENDING' || !r.dueTime) return false;
        const dueTimestamp = new Date(r.dueTime).getTime();
        return dueTimestamp <= now;
      });

      if (due) {
        const alertKey = `almaren_alerted_${due.id}`;
        const lastAlert = parseInt(localStorage.getItem(alertKey) || '0', 10);
        // 若此提醒在 10 分钟内已经响过，则暂缓避免重复响铃
        if (now - lastAlert > 10 * 60 * 1000) {
          localStorage.setItem(alertKey, String(now));
          playGentleReminderChime();
          setActiveReminderAlert(due);
        }
      }
    };

    checkReminders();
    const timer = setInterval(checkReminders, 6000);
    return () => clearInterval(timer);
  }, [loggedIn, hidden, reminders]);

  const handleToggleReminder = async (item: AssistantReminder) => {
    const nextStatus = item.status === 'PENDING' ? 'COMPLETED' : 'PENDING';
    setReminders((prev) => prev.map((r) => r.id === item.id ? { ...r, status: nextStatus } : r));
    try {
      await assistant.updateReminder({ id: item.id, status: nextStatus });
    } catch (err: any) {
      setReminders((prev) => prev.map((r) => r.id === item.id ? { ...r, status: item.status } : r));
      setError(err.message || '更新待办失败');
    }
  };

  const handleDeleteReminder = async (item: AssistantReminder) => {
    const wasActive = activeReminderAlert?.id === item.id;
    setReminders((prev) => prev.filter((r) => r.id !== item.id));
    if (wasActive) setActiveReminderAlert(null);
    try {
      await assistant.deleteReminder(item.id);
    } catch (err: any) {
      setReminders((prev) => prev.some((r) => r.id === item.id) ? prev : [item, ...prev]);
      if (wasActive) setActiveReminderAlert(item);
      setError(err.message || '删除待办失败');
    }
  };

  const handleCreateManualNote = async () => {
    const text = newNoteText.trim();
    if (!text || addingNote) return;
    setAddingNote(true);
    try {
      const res = await assistant.createReminder({ content: text });
      setReminders((prev) => [res.reminder, ...prev]);
      setNewNoteText('');
      setRemindToast(`便签已保存：「${res.reminder.content}」📌`);
      setTimeout(() => setRemindToast(null), 4000);
    } catch (err: any) {
      setError(err.message || '创建便签失败');
    } finally {
      setAddingNote(false);
    }
  };

  const handleSnoozeReminder = async (id: string, minutes = 10) => {
    const previousAlert = activeReminderAlert?.id === id ? activeReminderAlert : null;
    setActiveReminderAlert(null);
    try {
      const res = await assistant.updateReminder({ id, snoozeMinutes: minutes });
      setReminders((prev) => prev.map((r) => r.id === id ? res.reminder : r));
      setRemindToast(`已为你推迟 ${minutes} 分钟后再提醒 ⏰`);
      setTimeout(() => setRemindToast(null), 3500);
    } catch (err: any) {
      if (previousAlert) setActiveReminderAlert(previousAlert);
      setError(err.message || '推迟提醒失败');
    }
  };

  const handleCompleteReminderAlert = async (id: string) => {
    const previousAlert = activeReminderAlert?.id === id ? activeReminderAlert : null;
    setActiveReminderAlert(null);
    setReminders((prev) => prev.map((r) => r.id === id ? { ...r, status: 'COMPLETED' } : r));
    try {
      await assistant.updateReminder({ id, status: 'COMPLETED' });
      setRemindToast('太棒了，又完成了一项待办！✨');
      setTimeout(() => setRemindToast(null), 3500);
    } catch (err: any) {
      setReminders((prev) => prev.map((r) => r.id === id ? { ...r, status: previousAlert?.status || 'PENDING' } : r));
      if (previousAlert) setActiveReminderAlert(previousAlert);
      setError(err.message || '完成提醒失败');
    }
  };
  useEffect(() => {
    if (followMessagesRef.current) listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [data?.messages, streaming, open]);
  useEffect(() => {
    if (!open || view !== 'chat') return;
    followMessagesRef.current = true;
    const frame = requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight }));
    return () => cancelAnimationFrame(frame);
  }, [data?.conversationId, open, view]);
  // 主动关怀：仅在网页前台且抽屉收起时检查，频率由服务端统一限制。
  useEffect(() => {
    if (!loggedIn || open || hidden || proactiveGreeting) return;

    const checkProactive = async () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      if (Date.now() < proactiveNextCheckAtRef.current) return;

      try {
        const modelConfig = readBrowserModelConfigForScope('GLOBAL');
        const res = await assistant.getProactiveGreeting(modelConfig.source);
        proactiveNextCheckAtRef.current = res.retryAfterMs
          ? Date.now() + res.retryAfterMs
          : 0;
        let greeting = res.greeting;
        if (modelConfig.source === 'OLLAMA' && res.deliveryId && res.modelMessages?.length) {
          try {
            const localResponse = await completeBrowserModel({ config: modelConfig, messages: res.modelMessages });
            const completed = await assistant.completeLocalProactiveGreeting(res.deliveryId, localResponse);
            if (!completed.shouldGreet) return;
            greeting = completed.greeting || greeting;
          } catch {
            await assistant.skipProactiveGreeting(res.deliveryId).catch(() => {});
            return;
          }
        }
        if (res.shouldGreet && res.deliveryId && greeting) {
          setProactiveGreeting({
            deliveryId: res.deliveryId,
            text: greeting,
            expiresAt: res.expiresAt,
            name: res.assistantName,
            avatar: res.assistantAvatar,
          });
          setProactiveGreetingCollapsed(false);
        }
      } catch {
        // Silently fail
      }
    };

    const initialTimer = setTimeout(checkProactive, 3200);
    const intervalTimer = setInterval(checkProactive, 180000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(intervalTimer);
    };
  }, [loggedIn, open, hidden, data?.conversationId, proactiveGreeting]);

  useEffect(() => {
    if (!proactiveGreeting || activeReminderAlert || open || hidden || !loggedIn) return;
    assistant.markProactiveGreetingShown(proactiveGreeting.deliveryId).catch(() => {});
  }, [activeReminderAlert, hidden, loggedIn, open, proactiveGreeting]);

  // 问候气泡 8 秒后收起为未读标记，直到用户打开或明确关闭
  useEffect(() => {
    if (!proactiveGreeting || activeReminderAlert || open || hidden || !loggedIn) return;
    const timer = setTimeout(() => {
      setProactiveGreetingCollapsed(true);
    }, 8000);
    return () => clearTimeout(timer);
  }, [activeReminderAlert, hidden, loggedIn, open, proactiveGreeting]);

  useEffect(() => {
    if (!proactiveGreeting?.expiresAt) return;
    const deliveryId = proactiveGreeting.deliveryId;
    const remaining = new Date(proactiveGreeting.expiresAt).getTime() - Date.now();
    const expire = () => {
      setProactiveGreeting((current) => current?.deliveryId === deliveryId ? null : current);
      setProactiveGreetingCollapsed(false);
      assistant.expireProactiveGreeting(deliveryId).catch(() => {});
    };
    if (!Number.isFinite(remaining) || remaining <= 0) {
      expire();
      return;
    }
    const timer = setTimeout(expire, remaining);
    return () => clearTimeout(timer);
  }, [proactiveGreeting]);

  const handleAcceptGreeting = async (greetingText?: string, deliveryId?: string) => {
    setProactiveGreeting(null);
    setProactiveGreetingCollapsed(false);
    setOpen(true);
    if (!greetingText || !deliveryId) return;

    // 检查是否已有重复项，并先在前端呈现这条问候消息
    const now = new Date().toISOString();
    const tempId = `greeting-${Date.now()}`;
    const showingMainChat = data?.conversationMode === 'MAIN';
    const optimisticMessage: Message = {
      id: tempId,
      conversationId: data?.mainConversationId || 'current',
      role: 'assistant',
      source: 'SYSTEM',
      content: greetingText,
      createdAt: now,
    };

    setData((prev) => {
      if (!prev || !showingMainChat) return prev;
      const lastMsg = prev.messages[prev.messages.length - 1];
      if (lastMsg?.content === greetingText && lastMsg.role === 'assistant') {
        return prev;
      }
      return {
        ...prev,
        messages: [...prev.messages, optimisticMessage],
      };
    });

    try {
      const res = await assistant.acceptProactiveGreeting(deliveryId);
      if (res?.message) {
        if (showingMainChat) {
          setData((prev) => prev ? {
            ...prev,
            messages: prev.messages.map((m) => m.id === tempId ? res.message : m),
          } : prev);
        } else if (data) {
          const main = await assistant.switchConversation(data.mainConversationId);
          setData((prev) => prev ? {
            ...prev,
            conversationId: main.conversationId,
            contextMessageLimit: main.contextMessageLimit,
            conversationMode: main.conversationMode,
            messages: main.messages,
            hasMore: main.hasMore,
          } : prev);
        }
      }
    } catch {
      // 保留前端乐观展示
    }
  };

  const toggleProactive = async () => {
    const currentVal = localProactive !== null ? localProactive : isProactive(data?.profile.proactiveEnabled);
    const nextVal = !currentVal;
    setLocalProactive(nextVal);
    localStorage.setItem('almaren_assistant_proactive_enabled', String(nextVal));
    window.dispatchEvent(new CustomEvent('personal-assistant-proactive-changed', { detail: { enabled: nextVal } }));

    if (data) {
      setData((current) => current ? {
        ...current,
        profile: {
          ...current.profile,
          proactiveEnabled: nextVal,
        },
      } : current);
    }
    try {
      const res = await assistant.updateProfile({ proactiveEnabled: nextVal });
      if (res?.profile) {
        const confirmedVal = isProactive(res.profile.proactiveEnabled);
        setLocalProactive(confirmedVal);
        localStorage.setItem('almaren_assistant_proactive_enabled', String(confirmedVal));
        setData((current) => current ? {
          ...current,
          profile: {
            ...current.profile,
            proactiveEnabled: confirmedVal,
          },
        } : current);
      }
    } catch (err: any) {
      setLocalProactive(currentVal);
      localStorage.setItem('almaren_assistant_proactive_enabled', String(currentVal));
      setData((current) => current ? {
        ...current,
        profile: {
          ...current.profile,
          proactiveEnabled: currentVal,
        },
      } : current);
      setError(err.message || '更新在线陪伴状态失败');
    }
  };

  const handleCopyMessage = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMessageId(id);
      setTimeout(() => setCopiedMessageId(null), 1800);
    } catch {
      setError('复制失败，请稍后重试');
    }
  };

  const handleDeleteMessage = async () => {
    if (!pendingDeleteMessage || deletingMessageId) return;
    const target = pendingDeleteMessage;
    setDeletingMessageId(target.id);
    try {
      await assistant.deleteMessage(target.id, target.conversationId);
      setData((current) => current ? {
        ...current,
        messages: current.messages.filter((message) => message.id !== target.id),
      } : current);
      setBubbleSuggestions((current) => {
        const next = { ...current };
        delete next[target.id];
        return next;
      });
      setSavedTips((current) => {
        const next = { ...current };
        delete next[target.id];
        return next;
      });
      setActiveActionMessageId(null);
      setPendingDeleteMessage(null);
    } catch (err: any) {
      setError(err.message || '删除消息失败');
    } finally {
      setDeletingMessageId(null);
    }
  };

  const handleDismissGreeting = async () => {
    const delivery = proactiveGreeting;
    setProactiveGreeting(null);
    setProactiveGreetingCollapsed(false);
    if (!delivery) return;
    try {
      await assistant.dismissProactiveGreeting(delivery.deliveryId);
    } catch {
      // The unread delivery will be recovered on the next page load if dismissal was not saved.
    }
  };

  const createReminderCandidates = async (candidates: AssistantReminderCandidate[], sourceMessageId: string) => {
    if (!candidates.length || creatingReminderCandidates) return;
    setCreatingReminderCandidates(true);
    try {
      const created = await assistant.createReminders(candidates, {
        sourceMessageId,
        idempotencyKey: `assistant-reminders:${sourceMessageId}`,
      });
      const newItems = created.reminders;
      const newIds = new Set(newItems.map((item) => item.id));
      setReminders((current) => [...newItems, ...current.filter((item) => !newIds.has(item.id))]);
      setPendingReminderCandidates(null);
      setRemindToast(newItems.length === 1
        ? `小伴已记下待办：「${newItems[0].content}」⏰`
        : `小伴已为你记下 ${newItems.length} 项日程待办 ⏰`);
      setTimeout(() => setRemindToast(null), 4500);
    } catch (err: any) {
      setError(err.message || '创建提醒失败');
    } finally {
      setCreatingReminderCandidates(false);
    }
  };

  const extractMemoriesWithCurrentModel = async (payload: {
    mode: 'single' | 'conversation';
    userMessage?: string;
    assistantMessage?: string;
    conversationId?: string;
    sourceMessageId?: string;
  }) => {
    const modelConfig = { ...readBrowserModelConfigForScope('GLOBAL'), source: modelSource };
    if (modelSource !== 'OLLAMA') return assistant.extractMemories(payload);

    const prepared = await assistant.extractMemories({ ...payload, localOnly: true });
    if (!prepared.modelMessages?.length) return prepared;
    const localResponse = await completeBrowserModel({ config: modelConfig, messages: prepared.modelMessages });
    return assistant.extractMemories({ ...payload, localResponse });
  };

  const parseReminderWithCurrentModel = async (userMessage: string) => {
    const modelConfig = { ...readBrowserModelConfigForScope('GLOBAL'), source: modelSource };
    if (modelSource !== 'OLLAMA') return assistant.parseReminder({ userMessage });

    const prepared = await assistant.parseReminder({ userMessage, localOnly: true });
    if (!prepared.modelMessages?.length) return prepared;
    const localResponse = await completeBrowserModel({ config: modelConfig, messages: prepared.modelMessages });
    return assistant.parseReminder({ userMessage, localResponse });
  };

  const uploadImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setError('请选择图片文件');
      return;
    }
    setError('');
    setUploadingImage(true);
    try {
      const { attachment } = await uploads.image(file);
      setPendingAttachment(attachment);
    } catch (err: any) {
      setError(err.message || '图片上传失败');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleImageSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || uploadingImage || streaming) return;
    await uploadImageFile(file);
  };

  const handleImagePaste = async (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const file = Array.from(event.clipboardData.files).find((item) => item.type.startsWith('image/'));
    if (!file) return;
    event.preventDefault();
    if (uploadingImage || streaming) return;
    await uploadImageFile(file);
  };

  const send = async () => {
    const content = input.trim();
    const attachment = pendingAttachment;
    if ((!content && !attachment) || streaming || uploadingImage || !data) return;
    const modelContent = content || '请分析这张图片。';
    proactiveNextCheckAtRef.current = 0;
    const now = new Date().toISOString();
    const userMessage: Message = {
      id: createClientId(),
      conversationId: data.conversationId,
      role: 'user',
      content: modelContent,
      attachments: attachment ? [attachment] : undefined,
      createdAt: now,
    };
    const assistantMessage: Message = { id: createClientId(), conversationId: data.conversationId, role: 'assistant', content: '', createdAt: now };
    followMessagesRef.current = true;
    setData({ ...data, messages: [...data.messages, userMessage, assistantMessage] });
    setInput('');
    setPendingAttachment(null);
    setError('');
    setWebStatus('');
    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let usesLocalModel = false;
    let localConversationId = '';
    let answer = '';
    let reasoning = '';
    const onReasoning = (delta: string) => {
      if (controller.signal.aborted) return;
      reasoning += delta;
      const content = reasoning;
      setData((current) => current ? {
        ...current,
        messages: current.messages.map((message) => message.id === assistantMessage.id
          ? { ...message, attachments: withMessageReasoning(message.attachments, content) }
          : message),
      } : current);
    };
    try {
      const modelConfig = { ...readBrowserModelConfigForScope('GLOBAL'), source: modelSource };
      usesLocalModel = modelSource === 'OLLAMA';

      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      if (usesLocalModel) {
        const prepared = await assistant.prepareLocalMessage({
          message: modelContent,
          conversationId: data.conversationId,
          userMessageId: userMessage.id,
          attachments: attachment ? [attachment] : undefined,
          signal: controller.signal,
        });
        localConversationId = prepared.conversationId;
        const stream = await streamBrowserModel({
          config: modelConfig,
          deepThinking,
          messages: prepared.messages,
          contextBudget: prepared.contextManifest?.hardInputBudget,
          timeSource: 'server-clock',
          entry: 'browser-personal-assistant',
          onReasoning,
          signal: controller.signal,
        });
        reader = stream.getReader();
      } else {
        const response = await assistant.sendMessage({
          message: modelContent,
          deepThinking: deepThinking || undefined,
          conversationId: data.conversationId,
          userMessageId: userMessage.id,
          assistantMessageId: assistantMessage.id,
          onStatus: setWebStatus,
          onReasoning,
          attachments: attachment ? [attachment] : undefined,
          signal: controller.signal,
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
          throw new Error(payload.error || `HTTP ${response.status}`);
        }
        reader = response.body?.getReader();
      }
      const decoder = new TextDecoder();
      if (!reader) throw new Error('模型没有返回内容');
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        answer += decoder.decode(value, { stream: true });
        setData((current) => current ? {
          ...current,
          messages: current.messages.map((message) => message.id === assistantMessage.id ? { ...message, content: answer } : message),
        } : current);
      }

      if (usesLocalModel) {
        if (!answer.trim()) throw new Error('Ollama 没有返回可展示的正文');
        await assistant.persistLocalMessage(localConversationId, answer, assistantMessage.id, reasoning);
      }

      // 方案 A：流式结束后异步轻量提取长期记忆建议
      if (data.conversationMode === 'MAIN' && answer && shouldExtractMemorySuggestion(modelContent)) {
        extractMemoriesWithCurrentModel({
          mode: 'single',
          userMessage: content,
          assistantMessage: answer,
          conversationId: data.conversationId,
          sourceMessageId: userMessage.id,
        }).then((extractRes) => {
          if (extractRes?.suggestions && extractRes.suggestions.length > 0) {
            setBubbleSuggestions((prev) => ({
              ...prev,
              [assistantMessage.id]: extractRes.suggestions,
            }));
          }
        }).catch(() => {});
      }

      // 自然语言待办提醒与多日程智能识别
      if (content.length >= 2) {
        parseReminderWithCurrentModel(content).then((remRes) => {
          const candidates = remRes?.candidates || [];
          if (remRes?.hasReminder && candidates.length > 0) {
            if (remRes.explicit) createReminderCandidates(candidates, userMessage.id);
            else setPendingReminderCandidates({ candidates, sourceMessageId: userMessage.id });
          }
        }).catch(() => {});
      }
    } catch (err: any) {
      if (answer.trim()) {
        const interruptedAnswer = `${answer.trimEnd()}\n\n_回复已中止_`;
        let keepPartial = !usesLocalModel;
        if (usesLocalModel && localConversationId) {
          try {
            await assistant.persistLocalMessage(localConversationId, interruptedAnswer, assistantMessage.id, reasoning);
            keepPartial = true;
          } catch {
            keepPartial = false;
          }
        }
        setData((current) => current ? {
          ...current,
          messages: current.messages
            .filter((message) => keepPartial || message.id !== assistantMessage.id)
            .map((message) => message.id === assistantMessage.id ? { ...message, content: interruptedAnswer } : message),
        } : current);
      } else {
        setData((current) => current ? {
          ...current,
          messages: current.messages.filter((message) => message.id !== assistantMessage.id),
        } : current);
      }
      if (err.name !== 'AbortError') setError(err.message || '发送失败');
    } finally {
      setStreaming(false);
      setWebStatus('');
      abortRef.current = null;
    }
  };

  const acceptBubbleSuggestion = async (msgId: string, sug: { content: string; category: string; factKey?: string; evidenceQuote?: string; sourceMessageId?: string }, index: number) => {
    try {
      await assistant.addMemory({ content: sug.content, category: sug.category, factKey: sug.factKey, evidenceQuote: sug.evidenceQuote, sourceMessageId: sug.sourceMessageId });
      window.dispatchEvent(new Event('personal-assistant-updated'));
      setBubbleSuggestions((prev) => {
        const next = { ...prev };
        const list = (next[msgId] || []).filter((_, i) => i !== index);
        if (list.length === 0) delete next[msgId];
        else next[msgId] = list;
        return next;
      });
      setSavedTips((prev) => ({ ...prev, [msgId]: `小伴已记下：“${sug.content}”` }));
      setTimeout(() => {
        setSavedTips((prev) => {
          const next = { ...prev };
          delete next[msgId];
          return next;
        });
      }, 3500);
    } catch (err: any) {
      setError(err.message || '存入记忆失败');
    }
  };

  const dismissBubbleSuggestion = (msgId: string, index: number) => {
    setBubbleSuggestions((prev) => {
      const next = { ...prev };
      const list = (next[msgId] || []).filter((_, i) => i !== index);
      if (list.length === 0) delete next[msgId];
      else next[msgId] = list;
      return next;
    });
  };

  const handleNewConversation = async (title?: string) => {
    if (streaming) abortRef.current?.abort();
    setError('');
    setBusyConversationId('new');
    try {
      const res = await assistant.newConversation(title);
      setData((current) => current ? {
        ...current,
        conversationId: res.conversationId,
        conversationMode: res.conversationMode,
        messages: [],
        contextMessageLimit: ASSISTANT_RECENT_MESSAGE_LIMIT,
        hasMore: false,
      } : current);
      setView('chat');
    } catch (err: any) {
      setError(err.message || '创建临时聊天失败');
    } finally {
      setBusyConversationId(null);
    }
  };

  const onRequestNewConversation = async (title?: string) => {
    if (!data) return;
    if (streaming) abortRef.current?.abort();

    if (data.conversationMode === 'TEMPORARY') {
      handleNewConversation(title);
      return;
    }

    // 消息少于 2 条直接重开，不弹出打扰
    if (data.messages.length < 2) {
      handleNewConversation(title);
      return;
    }

    setExtractingSummary(true);
    try {
      const res = await extractMemoriesWithCurrentModel({
        mode: 'conversation',
        conversationId: data.conversationId,
      });
      if (res?.suggestions && res.suggestions.length > 0) {
        setTopicSummaryModal({
          suggestions: res.suggestions,
          selected: new Set(res.suggestions.map((_, i) => i)),
        });
      } else {
        handleNewConversation(title);
      }
    } catch {
      handleNewConversation(title);
    } finally {
      setExtractingSummary(false);
    }
  };

  const commitSummaryAndNewTopic = async () => {
    if (topicSummaryModal && topicSummaryModal.selected.size > 0) {
      const toSave = topicSummaryModal.suggestions.filter((_, i) => topicSummaryModal.selected.has(i));
      await Promise.allSettled(
        toSave.map((item) => assistant.addMemory({ content: item.content, category: item.category, factKey: item.factKey, evidenceQuote: item.evidenceQuote, sourceMessageId: item.sourceMessageId }))
      );
      window.dispatchEvent(new Event('personal-assistant-updated'));
    }
    setTopicSummaryModal(null);
    handleNewConversation();
  };

  const openHistory = async () => {
    setView('history');
    setLoadingConversations(true);
    setError('');
    try {
      const res = await assistant.listConversations();
      setConversations(res.conversations);
    } catch (err: any) {
      setError(err.message || '加载聊天记录失败');
    } finally {
      setLoadingConversations(false);
    }
  };

  const handleSwitchConversation = async (targetId: string) => {
    if (!data || targetId === data.conversationId) {
      setView('chat');
      return;
    }
    if (streaming) abortRef.current?.abort();
    setBusyConversationId(targetId);
    setError('');
    try {
      const res = await assistant.switchConversation(targetId);
      setData((current) => current ? {
        ...current,
        conversationId: res.conversationId,
        conversationMode: res.conversationMode,
        contextMessageLimit: res.contextMessageLimit,
        messages: res.messages,
        hasMore: res.hasMore,
      } : current);
      setView('chat');
    } catch (err: any) {
      setError(err.message || '切换话题失败');
    } finally {
      setBusyConversationId(null);
    }
  };

  const handleDeleteConversation = (conv: AssistantConversationSummary, event: React.MouseEvent) => {
    event.stopPropagation();
    setPendingDeleteConversation(conv);
  };

  const confirmDeleteConversation = async () => {
    if (!pendingDeleteConversation) return;
    const targetId = pendingDeleteConversation.id;
    setDeletingConversation(true);
    setBusyConversationId(targetId);
    setError('');
    try {
      const res = await assistant.deleteConversation(targetId);
      setConversations((prev) => prev.filter((c) => c.id !== targetId));
      if (data && targetId === data.conversationId) {
        setData({
          ...data,
          conversationId: res.currentConversationId,
          contextMessageLimit: res.contextMessageLimit,
          conversationMode: 'MAIN',
          messages: res.messages || [],
          hasMore: res.hasMore,
        });
      }
      setPendingDeleteConversation(null);
    } catch (err: any) {
      setError(err.message || '删除话题失败');
    } finally {
      setDeletingConversation(false);
      setBusyConversationId(null);
    }
  };

  return (
    <>
      {children}
      {!hidden && loggedIn && (
        <AssistantLauncher
          open={open}
          onClick={() => setOpen(true)}
          proactiveGreeting={proactiveGreeting}
          proactiveGreetingCollapsed={proactiveGreetingCollapsed}
          onDismissGreeting={handleDismissGreeting}
          onAcceptGreeting={handleAcceptGreeting}
          proactiveEnabled={localProactive !== null ? localProactive : isProactive(data?.profile.proactiveEnabled)}
          activeReminderAlert={activeReminderAlert}
          onCompleteReminder={handleCompleteReminderAlert}
          onSnoozeReminder={handleSnoozeReminder}
          onDismissReminderAlert={() => setActiveReminderAlert(null)}
          pendingCount={reminders.filter((r) => r.status === 'PENDING').length}
        />
      )}
      {!hidden && loggedIn && open && (
        <div className="fixed inset-0 z-[70] md:pointer-events-none" style={{ position: 'fixed', inset: 0, zIndex: 70 }}>
          <button type="button" aria-label="关闭个人助理" onClick={() => setOpen(false)} className="absolute inset-0 bg-black/20 backdrop-blur-[2px] md:pointer-events-auto md:bg-black/10" />
          <aside
            className="pointer-events-auto absolute flex flex-col overflow-hidden bg-[#fbfaf7] shadow-2xl md:rounded-lg md:border md:border-black/10"
            style={mobile
              ? { inset: 0 }
              : { top: 12, right: 12, bottom: 12, width: 430, borderRadius: 8, border: '1px solid rgb(0 0 0 / 0.1)' }}
          >
            {view === 'history' ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <header className="flex h-16 shrink-0 items-center gap-3 border-b border-black/[0.06] bg-white/80 px-4 backdrop-blur">
                  <button
                    type="button"
                    onClick={() => setView('chat')}
                    aria-label="返回对话"
                    title="返回对话"
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-sm font-black text-slate-900">聊天记录</h2>
                    <p className="truncate text-[11px] font-semibold text-slate-400">主聊天长期连续，临时聊天互相独立</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRequestNewConversation()}
                    disabled={Boolean(busyConversationId) || extractingSummary}
                    aria-label="开启临时聊天"
                    title={extractingSummary ? '正在整理主聊天...' : '开启临时聊天'}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-950 text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                  >
                    {extractingSummary ? <Loader2 size={13} className="animate-spin text-amber-400" /> : <Plus size={14} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setOpen(false); router.push('/me?tab=assistant'); }}
                    aria-label="助理设置"
                    title="助理设置"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                  >
                    <Settings2 size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="关闭个人助理"
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                  >
                    <PanelRightClose size={18} />
                  </button>
                </header>

                <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-3">
                  {loadingConversations ? (
                    <div className="flex h-48 items-center justify-center text-slate-400">
                      <Loader2 size={22} className="animate-spin" />
                    </div>
                  ) : conversations.length === 0 ? (
                    <div className="py-16 text-center text-sm font-semibold text-slate-400">
                      暂无聊天记录
                    </div>
                  ) : (
                    conversations.map((item) => {
                      const isActive = item.id === data?.conversationId;
                      const isBusy = busyConversationId === item.id;
                      return (
                        <div
                          key={item.id}
                          onClick={() => handleSwitchConversation(item.id)}
                          role="button"
                          tabIndex={0}
                          className={cn(
                            'group relative rounded-xl border p-3.5 transition cursor-pointer text-left',
                            isActive
                              ? 'border-emerald-400/80 bg-emerald-50/40 shadow-xs'
                              : 'border-black/[0.08] bg-white hover:border-black/20 hover:shadow-sm'
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="min-w-0 flex-1 truncate text-sm font-black text-slate-900">
                              {item.title || (item.mode === 'MAIN' ? '主聊天' : '临时聊天')}
                            </h3>
                            <div className="flex items-center gap-1.5">
                              {isActive && (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black text-emerald-700">
                                  进行中
                                </span>
                              )}
                              <span className={cn(
                                'rounded-full px-2 py-0.5 text-[10px] font-black',
                                item.mode === 'MAIN' ? 'bg-slate-950 text-white' : 'bg-slate-100 text-slate-500'
                              )}>
                                {item.mode === 'MAIN' ? '主聊天' : '临时'}
                              </span>
                              {item.mode === 'TEMPORARY' && (
                                <button
                                  type="button"
                                  onClick={(e) => handleDeleteConversation(item, e)}
                                  disabled={isBusy}
                                  aria-label="删除临时聊天"
                                  title="删除临时聊天"
                                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 opacity-80 hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100"
                                >
                                  {isBusy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="mt-1 line-clamp-1 text-xs text-slate-500 font-medium">
                            {item.lastMessageSnippet || '（无消息）'}
                          </p>
                          <div className="mt-2.5 flex items-center justify-between text-[11px] font-semibold text-slate-400">
                            <span>{formatTime(item.updatedAt)}</span>
                            <span>{item.messageCount} 条消息</span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              <>
                <header className="flex h-16 shrink-0 items-center gap-2 border-b border-black/[0.06] bg-white/80 px-4 backdrop-blur">
                  {data?.conversationMode === 'TEMPORARY' ? (
                    <button
                      type="button"
                      onClick={() => handleSwitchConversation(data.mainConversationId)}
                      disabled={Boolean(busyConversationId)}
                      aria-label="返回主聊天"
                      title="返回长期连续的主聊天"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-700 hover:bg-slate-950 hover:text-white transition cursor-pointer active:scale-95 disabled:opacity-40"
                    >
                      <ArrowLeft size={17} />
                    </button>
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-950 text-white">
                      <MessageCircleHeart size={18} />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h1 className="truncate text-sm font-black text-slate-900">{data?.profile.name || '个人助理'}</h1>
                      {data?.conversationMode === 'TEMPORARY' ? (
                        <button
                          type="button"
                          onClick={() => handleSwitchConversation(data.mainConversationId)}
                          disabled={Boolean(busyConversationId)}
                          title="返回长期连续的主聊天"
                          className="shrink-0 rounded-full bg-amber-100 hover:bg-amber-200 px-2 py-0.5 text-[10px] font-black text-amber-800 transition cursor-pointer"
                        >
                          临时 · 返回 ↩
                        </button>
                      ) : (
                        (() => {
                          const active = localProactive !== null ? localProactive : isProactive(data?.profile.proactiveEnabled);
                          return (
                            <button
                              type="button"
                              onClick={toggleProactive}
                              title={active ? '当前为在线陪伴，点击切换为仅待命' : '当前为仅待命，点击切换为在线陪伴'}
                              className={cn(
                                'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-black transition cursor-pointer select-none active:scale-95',
                                active
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                  : 'border-slate-200 bg-slate-100 text-slate-500 hover:bg-slate-200'
                              )}
                            >
                              <span className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400')} />
                              <span>{active ? '在线' : '待命'}</span>
                            </button>
                          );
                        })()
                      )}
                    </div>
                    <p className="truncate text-[11px] font-semibold text-slate-400">
                      {data?.conversationMode === 'TEMPORARY' ? '临时对话不沉淀为长期经历' : '陪你聊天，也帮你看清平台里的事'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRemindersOpen((prev) => !prev)}
                    aria-label="待办与便签"
                    title={remindersOpen ? '收起便签与待办' : '查看便签与待办'}
                    className={cn(
                      'relative flex h-9 w-9 items-center justify-center rounded-lg transition cursor-pointer',
                      remindersOpen
                        ? 'bg-amber-100 text-amber-900 font-bold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                    )}
                  >
                    <Pin size={16} />
                    {reminders.filter((r) => r.status === 'PENDING').length > 0 && (
                      <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-black text-white shadow-xs">
                        {reminders.filter((r) => r.status === 'PENDING').length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={openHistory}
                    aria-label="聊天记录"
                    title="聊天记录"
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-950 cursor-pointer"
                  >
                    <History size={17} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="收起"
                    title="收起"
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                  >
                    <PanelRightClose size={18} />
                  </button>
                </header>

                {/* 随手记与待办便签折叠托盘 */}
                {remindersOpen && (
                  <div className="border-b border-black/[0.06] bg-amber-50/50 p-3.5 space-y-2.5 transition animate-in slide-in-from-top-2 duration-200">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-xs font-black text-amber-950">
                        <Pin size={13} className="text-amber-600" />
                        <span>随手记与待办提醒</span>
                        <span className="rounded-full bg-amber-200/80 px-1.5 py-0.2 text-[10px] text-amber-900 font-bold">
                          {reminders.filter((r) => r.status === 'PENDING').length} 待办
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRemindersOpen(false)}
                        className="text-slate-400 hover:text-slate-700 text-xs cursor-pointer p-0.5"
                      >
                        <X size={13} />
                      </button>
                    </div>

                    {/* 快速加一条便签 */}
                    <div className="flex items-center gap-1.5">
                      <input
                        value={newNoteText}
                        onChange={(e) => setNewNoteText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleCreateManualNote();
                        }}
                        placeholder="随手记便签（聊天中说“下午3点提醒我...”也会自动记下）"
                        className="h-8 flex-1 rounded-lg border border-black/10 bg-white px-2.5 text-xs font-semibold outline-none transition focus:border-amber-400"
                      />
                      <button
                        type="button"
                        onClick={handleCreateManualNote}
                        disabled={!newNoteText.trim() || addingNote}
                        className="h-8 rounded-lg bg-amber-600 px-2.5 text-xs font-bold text-white hover:bg-amber-700 transition disabled:opacity-40 cursor-pointer"
                      >
                        + 记下
                      </button>
                    </div>

                    {/* 便签列表 */}
                    <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                      {reminders.length === 0 ? (
                        <div className="py-3 text-center text-xs text-slate-400 font-medium">
                          暂无待办事项，聊天中随口说“下午3点提醒我...”试试~
                        </div>
                      ) : (
                        reminders.map((item) => {
                          const isPending = item.status === 'PENDING';
                          return (
                            <div
                              key={item.id}
                              className={cn(
                                'group flex items-center justify-between gap-2 rounded-lg border p-2 text-xs transition',
                                isPending
                                  ? 'border-black/[0.06] bg-white shadow-xs'
                                  : 'border-transparent bg-slate-100/60 opacity-60'
                              )}
                            >
                              <div
                                onClick={() => handleToggleReminder(item)}
                                className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer"
                              >
                                <button
                                  type="button"
                                  className={cn(
                                    'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition',
                                    isPending
                                      ? 'border-slate-300 text-transparent hover:border-amber-500'
                                      : 'border-emerald-600 bg-emerald-600 text-white'
                                  )}
                                >
                                  {!isPending && <Check size={11} strokeWidth={3} />}
                                </button>
                                <span
                                  className={cn(
                                    'truncate font-semibold text-slate-800',
                                    !isPending && 'line-through text-slate-400'
                                  )}
                                >
                                  {item.content}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={cn(
                                    'inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold',
                                    item.dueTime
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-100 text-slate-500'
                                  )}
                                >
                                  {item.dueTime && <Clock size={10} />}
                                  {formatReminderDue(item.dueTime)}
                                </span>
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    handleDeleteReminder(item);
                                  }}
                                  className="text-slate-300 hover:text-rose-600 p-0.5 cursor-pointer opacity-0 group-hover:opacity-100 transition"
                                  title="删除"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
                <div ref={listRef} onScroll={() => {
                  const container = listRef.current;
                  if (!container) return;
                  followMessagesRef.current = container.scrollHeight - container.scrollTop - container.clientHeight <= 80;
                  if (container.scrollTop <= 80 && !historyError) void loadMoreMessages();
                }} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5">
                  {loading && <div className="flex h-full items-center justify-center"><Loader2 size={20} className="animate-spin text-slate-400" /></div>}
                  {!loading && (hasMoreMessages || historyError) && (
                    <div className="flex flex-col items-center gap-2">
                      <button type="button" disabled={loadingMoreMessages} onClick={() => void loadMoreMessages()}
                        className="inline-flex h-9 items-center gap-2 rounded-full border border-black/[0.06] bg-white px-4 text-xs font-black text-slate-500 shadow-sm disabled:text-slate-300">
                        {loadingMoreMessages && <Loader2 size={14} className="animate-spin" />}
                        {historyError ? '重试加载更早消息' : '加载更早消息'}
                      </button>
                      {historyError && <p role="alert" className="text-xs text-rose-600">{historyError}</p>}
                    </div>
                  )}
                  {!loading && data && data.messages.length === 0 && (
                    <div className="mx-auto flex min-h-full max-w-xs flex-col items-center justify-center pb-16 text-center">
                      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-black/[0.08] bg-white shadow-sm"><MessageCircleHeart size={25} /></div>
                      <p className="text-base font-black text-slate-800">{data.profile.greeting || '我在，今天想聊什么？'}</p>
                    </div>
                  )}
                  {data?.messages.map((message, index) => (
                    <div key={message.id} data-history-message-id={message.id} className="space-y-2">
                      {index > 0 && data.messages[index - 1]?.assistantExperienceId && !message.assistantExperienceId && (
                        <div className="flex items-center gap-2 py-2 text-[10px] font-bold text-slate-400 select-none">
                          <div className="h-px flex-1 bg-slate-200" />
                          <button
                            type="button"
                            onClick={() => setContextModalOpen(true)}
                            className="flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-emerald-700 hover:bg-emerald-100 transition cursor-pointer"
                          >
                            <Sparkles size={10} />
                            <span>以上早期对话已沉淀为经历记忆 · 查看记忆</span>
                          </button>
                          <div className="h-px flex-1 bg-slate-200" />
                        </div>
                      )}
                      <MessageBubbleFrame
                        role={message.role}
                        avatar={data.profile.avatar || '🌿'}
                        agentName={data.profile.name}
                        userColor="#0f172a"
                        showAgentName={false}
                        onActivate={() => setActiveActionMessageId((current) => current === message.id ? null : message.id)}
                        footer={message.content && !streaming ? (
                          <MessageActions
                            role={message.role}
                            createdAt={message.createdAt}
                            copied={copiedMessageId === message.id}
                            active={activeActionMessageId === message.id}
                            canRegenerate={false}
                            onCopy={() => handleCopyMessage(message.id, message.content)}
                            onRegenerate={() => {}}
                            onDelete={() => setPendingDeleteMessage(message)}
                          />
                        ) : null}
                      >
                        {message.source === 'QQ' && (
                          <div className={cn(
                            'mb-1.5 text-[10px] font-black',
                            message.role === 'user' ? 'text-white/60' : 'text-slate-400'
                          )}>
                            来自 QQ
                          </div>
                        )}
                        {streaming && message.role === 'assistant' && index === data.messages.length - 1 && webStatus && <div className="mb-2 text-xs text-slate-500" role="status">{webStatus}</div>}
                        {message.role === 'assistant' && (
                          <MessageReasoning
                            reasoning={getMessageReasoning(message.attachments)}
                            thinking={streaming && !message.content && index === data.messages.length - 1}
                          />
                        )}
                        {message.content ? (
                          <MessageContent role={message.role} content={message.content} attachments={message.attachments?.filter((attachment) => attachment.type !== 'reasoning')} />
                        ) : !getMessageReasoning(message.attachments) && (
                          <span className="inline-flex gap-1 py-1"><i className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-300" /><i className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-300 [animation-delay:120ms]" /><i className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-300 [animation-delay:240ms]" /></span>
                        )}
                      </MessageBubbleFrame>

                      {/* 方案 A：建议记忆提示卡片 */}
                      {message.role === 'assistant' && bubbleSuggestions[message.id]?.map((sug, idx) => (
                        <div
                          key={idx}
                          className="ml-10 flex items-start gap-2.5 rounded-2xl border border-amber-200/80 bg-gradient-to-r from-amber-50/90 to-orange-50/70 p-3 text-xs shadow-2xs animate-in fade-in slide-in-from-top-1 duration-200"
                        >
                          <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
                            <Sparkles size={12} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="font-black text-amber-950">小伴想记下这件小事：</div>
                            <p className="mt-0.5 font-semibold text-amber-900 leading-5">“{sug.content}”</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 ml-1 mt-0.5">
                            <button
                              type="button"
                              onClick={() => acceptBubbleSuggestion(message.id, sug, idx)}
                              className="inline-flex items-center gap-1 rounded-lg bg-amber-950 px-2.5 py-1 text-[11px] font-black text-white hover:bg-slate-900 cursor-pointer shadow-xs transition"
                            >
                              <Check size={12} />
                              <span>存入记忆</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => dismissBubbleSuggestion(message.id, idx)}
                              className="flex h-6 w-6 items-center justify-center rounded-lg text-amber-800/60 hover:bg-amber-100 hover:text-amber-950 cursor-pointer transition"
                              title="忽略"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        </div>
                      ))}

                      {/* 存入成功反馈提示 */}
                      {savedTips[message.id] && (
                        <div className="ml-10 flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 bg-emerald-50/80 border border-emerald-200/60 rounded-xl px-3 py-1.5 w-fit animate-in fade-in duration-200">
                          <Check size={12} className="text-emerald-600" />
                          <span>{savedTips[message.id]}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <div className="shrink-0 border-t border-black/[0.06] bg-white/90 px-3 pb-[calc(.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur">
                  {remindToast && (
                    <div className="mb-2 flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/95 px-3 py-1.5 text-xs font-bold text-amber-900 shadow-xs animate-in fade-in duration-200">
                      <span className="flex items-center gap-1.5 truncate">
                        <Sparkles size={13} className="text-amber-600 shrink-0" />
                        <span className="truncate">{remindToast}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setRemindToast(null)}
                        className="text-amber-500 hover:text-amber-800 ml-2 cursor-pointer shrink-0"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )}
                  {error && <p className="mb-2 px-1 text-xs font-bold text-rose-600">{error}</p>}
                  {pendingAttachment && (
                    <div className="mb-2 flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white px-3 py-2 shadow-sm">
                      <div className="flex min-w-0 items-center gap-2">
                        <img
                          src={pendingAttachment.url}
                          alt={pendingAttachment.name || '待发送图片'}
                          className="h-12 w-12 shrink-0 rounded-lg object-cover"
                        />
                        <span className="truncate text-xs font-bold text-slate-600">{pendingAttachment.name || '已选择图片'}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPendingAttachment(null)}
                        aria-label="移除图片"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  )}
                  <ComposerShell
                    rowClassName="gap-2"
                    toolbar={data ? (
                      <div className="flex flex-wrap items-center gap-1.5 pb-1 pt-0.5">
                        {ollamaAvailable && (
                          <ComposerModelSourceSwitch modelSource={modelSource} onModelSourceChange={setModelSource} disabled={streaming} />
                        )}
                          <button
                            type="button"
                            onClick={() => setContextModalOpen(true)}
                            title="近期原文候选；点击查看最近一次请求的实际组成"
                            className={cn(
                              'inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-bold transition cursor-pointer select-none active:scale-95 shadow-2xs',
                              'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100'
                            )}
                          >
                            <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                            <span>{activeMessageCount ? `上下文与记忆 · 已载入 ${activeMessageCount} 条候选原文 · ~${estimatedTokensText} Tokens` : '上下文与记忆'}</span>
                          </button>
                      </div>
                    ) : undefined}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="hidden"
                      onChange={handleImageSelect}
                    />
                    <div ref={toolsRef} className="relative mb-0.5 shrink-0">
                      {toolsOpen && (
                        <div className="absolute bottom-[calc(100%+8px)] left-0 z-30 w-56 rounded-xl border border-black/[0.08] bg-white p-1.5 shadow-xl">
                          <ComposerModelOptions
                            deepThinking={deepThinking}
                            onToggleThinking={() => {
                              setDeepThinking((enabled) => !enabled);
                              setToolsOpen(false);
                            }}
                            thinkingDisabled={streaming}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setToolsOpen(false);
                              window.requestAnimationFrame(() => fileInputRef.current?.click());
                            }}
                            disabled={streaming || uploadingImage}
                            className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs font-black text-slate-600 transition hover:bg-slate-50 hover:text-slate-950 disabled:opacity-40"
                          >
                            {uploadingImage ? <Loader2 size={16} className="animate-spin" /> : <ImagePlus size={16} />}
                            <span className="min-w-0 flex-1">上传图片</span>
                          </button>

                          <div className="my-1 h-[1px] bg-black/[0.06]" />
                          <button
                            type="button"
                            disabled={!data?.messages?.length || streaming}
                            onClick={() => {
                              setToolsOpen(false);
                              setConfirmClearAssistantOpen(true);
                            }}
                            className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs font-black text-rose-600 transition hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40 cursor-pointer"
                          >
                            <Trash2 size={16} />
                            <span className="min-w-0 flex-1">清空当前对话</span>
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setToolsOpen((open) => !open)}
                        disabled={streaming}
                        aria-label={toolsOpen ? '关闭工具菜单' : '打开工具菜单'}
                        aria-expanded={toolsOpen}
                        title={deepThinking ? '工具选项 · 深度思考已开启' : '工具选项'}
                        className={cn(
                          'relative flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 transition hover:bg-white hover:text-slate-950 disabled:text-slate-300',
                          toolsOpen && 'bg-white text-slate-950 shadow-sm'
                        )}
                      >
                        <Plus size={18} className={cn('transition-transform duration-200', toolsOpen && 'rotate-45')} />
                        {deepThinking && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-indigo-500 ring-2 ring-white" />}
                      </button>
                    </div>

                    <textarea
                      value={input}
                      onChange={(event) => setInput(event.target.value)}
                      onPaste={handleImagePaste}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          send();
                        }
                      }}
                      rows={1}
                      className="max-h-32 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-sm font-medium leading-6 text-slate-800 outline-none placeholder:text-slate-400"
                      placeholder="和我说点什么..."
                    />

                    {streaming ? (
                      <button
                        onClick={() => abortRef.current?.abort()}
                        aria-label="停止生成"
                        className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500 text-white shadow-sm"
                      >
                        <Square size={15} />
                      </button>
                    ) : (
                      <button
                        onClick={send}
                        disabled={(!input.trim() && !pendingAttachment) || uploadingImage || !data}
                        aria-label="发送"
                        className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-950 text-white shadow-sm transition disabled:opacity-30"
                      >
                        <Send size={16} />
                      </button>
                    )}
                  </ComposerShell>
                </div>
              </>
            )}
          </aside>
        </div>
      )}

      {pendingReminderCandidates && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/30 px-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="assistant-reminder-confirm-title"
        >
          <div className="w-full max-w-sm rounded-lg border border-black/[0.08] bg-white p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                <Clock size={18} />
              </div>
              <div className="min-w-0">
                <h3 id="assistant-reminder-confirm-title" className="text-base font-black text-slate-950">要添加提醒吗？</h3>
                <p className="mt-1 text-xs font-semibold leading-5 text-slate-500">你提到了日程，但没有明确要求小伴设置提醒。</p>
              </div>
            </div>
            <div className="my-4 space-y-2">
              {pendingReminderCandidates.candidates.map((candidate, index) => (
                <div key={`${candidate.content}-${index}`} className="rounded-lg border border-black/[0.06] bg-slate-50 px-3 py-2.5">
                  <p className="text-sm font-bold text-slate-800">{candidate.content}</p>
                  <p className="mt-1 text-xs font-semibold text-slate-400">{formatReminderDue(candidate.dueTime)}</p>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPendingReminderCandidates(null)}
                disabled={creatingReminderCandidates}
                className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg border border-black/10 text-xs font-black text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              >
                <X size={14} />暂不添加
              </button>
              <button
                type="button"
                onClick={() => createReminderCandidates(
                  pendingReminderCandidates.candidates,
                  pendingReminderCandidates.sourceMessageId
                )}
                disabled={creatingReminderCandidates}
                className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-950 text-xs font-black text-white disabled:opacity-40"
              >
                {creatingReminderCandidates ? <Loader2 className="animate-spin" size={14} /> : <Check size={14} />}添加提醒
              </button>
            </div>
          </div>
        </div>
      )}

      {topicSummaryModal && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/30 px-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-[28px] border border-black/[0.08] bg-white p-6 shadow-2xl animate-in zoom-in-95 duration-150">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
              <Sparkles size={20} />
            </div>
            <h3 className="text-lg font-black text-slate-950">开启临时聊天前的小结</h3>
            <p className="mt-1 text-xs font-semibold leading-5 text-slate-500">
              在这段聊天中，小伴为你梳理了以下习惯与偏好，是否存入长期记忆库？
            </p>
            <div className="my-4 space-y-2 max-h-48 overflow-y-auto">
              {topicSummaryModal.suggestions.map((sug, idx) => {
                const checked = topicSummaryModal.selected.has(idx);
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setTopicSummaryModal((prev) => {
                        if (!prev) return prev;
                        const nextSelected = new Set(prev.selected);
                        if (checked) nextSelected.delete(idx);
                        else nextSelected.add(idx);
                        return { ...prev, selected: nextSelected };
                      });
                    }}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-xl border p-2.5 text-left text-xs font-semibold transition cursor-pointer',
                      checked
                        ? 'border-amber-300 bg-amber-50/60 text-amber-950'
                        : 'border-black/[0.06] bg-slate-50 text-slate-400'
                    )}
                  >
                    <div
                      className={cn(
                        'flex h-4 w-4 shrink-0 items-center justify-center rounded border transition',
                        checked ? 'border-amber-600 bg-amber-600 text-white' : 'border-slate-300 bg-white'
                      )}
                    >
                      {checked && <Check size={11} />}
                    </div>
                    <span className="min-w-0 flex-1 leading-5">{sug.content}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={commitSummaryAndNewTopic}
                disabled={topicSummaryModal.selected.size === 0}
                className="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-950 text-xs font-black text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                <Check size={14} />
                <span>存入已选记忆并开启临时聊天</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTopicSummaryModal(null);
                  handleNewConversation();
                }}
                className="flex h-9 w-full items-center justify-center text-xs font-bold text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                直接开启临时聊天（不存记忆）
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteMessage)}
        title="删除这条消息？"
        description="删除后不会再出现在当前助理对话中。"
        icon={<Trash2 size={20} />}
        confirmText="确认删除"
        cancelText="先保留"
        destructive
        loading={Boolean(pendingDeleteMessage && deletingMessageId === pendingDeleteMessage.id)}
        onCancel={() => {
          if (!deletingMessageId) setPendingDeleteMessage(null);
        }}
        onConfirm={handleDeleteMessage}
      />
      <ConfirmDialog
        open={confirmClearAssistantOpen}
        title="清空小伴当前对话？"
        description="清空后将删除当前聊天的原始消息；如果是主聊天，也会删除由这些消息生成的自动经历。已确认的长期记忆与便签提醒不受影响。"
        icon={<Trash2 size={20} />}
        confirmText="确认清空"
        cancelText="先保留"
        destructive
        loading={clearingAssistantMessages}
        onCancel={() => {
          if (!clearingAssistantMessages) setConfirmClearAssistantOpen(false);
        }}
        onConfirm={handleClearAssistantMessages}
      />
      <ConfirmDialog
        open={Boolean(pendingDeleteConversation)}
        title="删除这个临时聊天？"
        description={`确定要删除「${pendingDeleteConversation?.title || '临时聊天'}」吗？删除后聊天记录将无法找回。`}
        icon={<Trash2 size={20} />}
        confirmText="确认删除"
        cancelText="先保留"
        destructive
        loading={deletingConversation}
        onCancel={() => {
          if (!deletingConversation) setPendingDeleteConversation(null);
        }}
        onConfirm={confirmDeleteConversation}
      />
      <AssistantContextModal
        key={data?.conversationId}
        contextMessageLimit={contextLimit}
        onContextMessageLimitChange={async value => {
          if (!data) throw new Error('会话尚未加载');
          const id = data.conversationId;
          const saved = await assistant.updateContextLimit(id, value);
          setData(current => current?.conversationId === id ? { ...current, contextMessageLimit: saved.contextMessageLimit } : current);
        }}
        open={contextModalOpen}
        onClose={() => setContextModalOpen(false)}
        conversationId={data?.conversationId || ''}
        conversationMode={data?.conversationMode || 'MAIN'}
        onArchived={handleExperienceArchived}
        onDeleted={handleExperienceDeleted}
      />
    </>
  );
}
