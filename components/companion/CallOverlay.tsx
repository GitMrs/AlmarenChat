'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Phone, PhoneCall, PhoneOff, Mic, MicOff, ChevronDown, MessageSquare } from 'lucide-react';
import type { CompanionCharacter } from '@/lib/companion/catalog';
import type { CallActivity } from './useCompanionCall';

export type CallPhase = 'idle' | 'dialing' | 'answering' | 'connected' | 'ended';
export interface CallOverlayProps {
  character: CompanionCharacter;
  phase: CallPhase;
  duration: number;
  isMuted: boolean;
  onToggleMute: () => void;
  onHangUp: () => void;
  onInterrupt: () => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  hearingText: string;
  userText: string;
  subtitleText: string;
  isReplying: boolean;
  isSpeaking: boolean;
  isPreparingAudio: boolean;
  activity: CallActivity;
  error?: string;
  onRetry: () => void;
  showInput: boolean;
  onTypingChange: (value: boolean) => void;
  onManualSend: (text: string) => boolean;
  onUseText: () => void;
}

export function formatCallDuration(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export default function CallOverlay(props: CallOverlayProps) {
  const { character, phase, duration, isMuted, onToggleMute, onHangUp, onInterrupt, isCollapsed,
    onToggleCollapse, hearingText, userText, subtitleText, isReplying, isSpeaking, isPreparingAudio,
    activity, error, onRetry, showInput, onTypingChange, onManualSend, onUseText } = props;
  const [inputText, setInputText] = useState('');
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (phase === 'idle') { setInputText(''); composing.current = false; } }, [phase]);
  useEffect(() => { if (showInput && !isCollapsed && phase === 'connected') input.current?.focus(); }, [showInput, isCollapsed, phase]);
  const canInterrupt = isReplying || isSpeaking || isPreparingAudio;
  const labels: Record<CallActivity, string> = {
    permission: '正在准备麦克风…', ready: '准备收音…', listening: `${character.name}在听`,
    recognizing: '正在识别你说的话…', thinking: `${character.name}正在回复…`, preparing: '正在准备语音…',
    speaking: '点按打断', muted: '麦克风已静音', paused: showInput ? '正在打字，收音已暂停' : '收音已暂停', error: '通话需要处理',
  };
  if (phase === 'idle') return null;

  if (isCollapsed && phase === 'connected') return (
    <aside aria-label="通话进行中" className="companion-call-minipill">
      <button type="button" className="companion-call-minipill-expand" onClick={onToggleCollapse} aria-label="展开通话界面">
        <span className="companion-call-minipill-dot" /><PhoneCall size={14} />
        <span className="companion-call-minipill-time">{formatCallDuration(duration)}</span>
        <span className="companion-call-minipill-name">{error ? '通话异常' : character.name}</span><ChevronDown size={14} />
      </button>
      <button type="button" className="companion-call-minipill-hangup" onClick={onHangUp} aria-label="挂断"><PhoneOff size={16} /></button>
    </aside>
  );

  return (
    <div className="companion-call-layer" data-character={character.id} data-phase={phase} role="group" aria-label={`与${character.name}语音通话`}>
      <div className="companion-call-backdrop" />
      {(phase === 'dialing' || phase === 'answering') ? (
        <div className="companion-call-modal companion-call-dialing">
          <div className="companion-call-dial-center" role="status" aria-live="polite">
            <div className="companion-call-dial-emblem" aria-hidden="true"><Phone size={34} /></div>
            <p className="companion-call-dial-caption">{phase === 'answering' ? '准备好了' : `正在呼叫${character.name}`}</p>
            <p className="companion-call-setup-note">{error || (activity === 'permission' ? '请允许麦克风与语音识别权限' : '正在准备通话…')}</p>
            <button type="button" className="companion-call-fallback" onClick={onUseText}>先用打字</button>
          </div>
          <div className="companion-call-dial-actions"><button type="button" className="companion-call-dial-cancel" onClick={onHangUp} aria-label="取消呼叫"><PhoneOff size={26} /></button></div>
        </div>
      ) : (
        <div className="companion-call-modal companion-call-connected">
          <div className="companion-call-header">
            <div className="companion-call-header-pill">
              <span className="companion-call-connected-dot" /><PhoneCall size={14} />
              <span className="companion-call-peer-name">{character.name}</span>
              <span className="companion-call-timer" role="timer">{formatCallDuration(duration)}</span>
            </div>
            <button type="button" className="companion-call-collapse-btn" onClick={onToggleCollapse} aria-label="收起"><ChevronDown size={20} /></button>
          </div>
          <div className="companion-call-bottom">
          <div className={`companion-call-body${showInput ? ' has-input' : ''}${error ? ' has-error' : ''}`} aria-label="当前通话字幕">
            {(hearingText || userText) && <p className="companion-call-caption companion-call-caption--user"><span className="sr-only">你：</span>{hearingText || userText}</p>}
            {subtitleText && <p className="companion-call-caption companion-call-caption--companion" aria-live="polite"><span className="sr-only">{character.name}：</span>{subtitleText}</p>}
            {isReplying && !subtitleText && <span className="companion-call-thinking" role="status">正在回复…</span>}
          </div>
          {error && <div className="companion-call-recovery" role="status">
            <p>{error}</p><div><button type="button" onClick={onRetry}>重试</button><button type="button" onClick={onUseText}>改用打字</button></div>
          </div>}
          <div className="companion-call-statusrow">
            {!error && (canInterrupt ? <button type="button" className="companion-call-activity" onClick={onInterrupt} aria-label="打断当前回复">
              <span className="companion-call-activity-icon" aria-hidden="true"><span /><span /><span /><span /><span /></span>
              <span>{isSpeaking ? '点按打断' : isPreparingAudio ? '准备语音中 · 点按打断' : '回复中 · 点按打断'}</span>
            </button> : <div className="companion-call-activity" role="status" data-active={activity === 'listening' || activity === 'recognizing'}>
              <span className="companion-call-activity-icon" aria-hidden="true"><span /><span /><span /><span /><span /></span><span>{labels[activity]}</span>
            </div>)}
          </div>
          {showInput && <form className="companion-call-text-tray" onSubmit={event => {
            event.preventDefault();
            if (composing.current || isReplying) return;
            if (onManualSend(inputText.trim())) setInputText('');
          }}>
            <input ref={input} type="text" className="companion-call-text-input" aria-label="电话文字消息" placeholder={isReplying ? '可以先写下一句…' : `给${character.name}说句话…`}
              value={inputText} onChange={event => setInputText(event.target.value)}
              onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
              onKeyDown={event => { if (event.key === 'Enter' && (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault(); }} />
            <button type="submit" className="companion-call-text-send" disabled={!inputText.trim() || isReplying}>发送</button>
          </form>}
          <div className="companion-call-footer">
            <button type="button" className={`companion-call-circle-btn ${isMuted ? 'is-muted' : ''}`} onClick={onToggleMute} aria-label={isMuted ? '开麦' : '静音'} aria-pressed={isMuted}><MicOff size={20} style={{ display: isMuted ? undefined : 'none' }} /><Mic size={20} style={{ display: isMuted ? 'none' : undefined }} /><span className="companion-call-btn-label">静音</span></button>
            <button type="button" className="companion-call-circle-btn companion-call-btn--hangup" onClick={onHangUp} aria-label="挂断电话"><PhoneOff size={26} /></button>
            <button type="button" className={`companion-call-circle-btn ${showInput ? 'is-active' : ''}`} onClick={() => onTypingChange(!showInput)} aria-label="切换打字" aria-pressed={showInput}><MessageSquare size={20} /></button>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}
