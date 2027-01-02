import { normalizeFollowUpWatches, preserveFollowUpWatchConditions } from './follow-up-watch.mjs';

const DAY_MS = 86_400_000;

export const FOLLOW_UP_MAX_ATTEMPTS = 3;
export const FOLLOW_UP_LEASE_MS = 5 * 60_000;
export const FOLLOW_UP_ACTIVE_LIMIT = 12;
export const FOLLOW_UP_DEFAULT_MAX_CONTINUATIONS = 3;
export const FOLLOW_UP_MAX_CONTINUATIONS_SETTING = 24;
export const FOLLOW_UP_CHAIN_WINDOW_MS = DAY_MS;
export const FOLLOW_UP_MIN_CONTINUATION_MS = 15 * 60_000;

export function supportsSpaceFollowUps(space) {
  return Boolean(space && space.runtimeType !== 'PI_CODING');
}

export function followUpSummary(content) {
  const paragraphs = String(content || '').replace(/^【自主(?:复查|跟进)[^\n]*】\s*/u, '').split(/\n\s*\n/u);
  const paragraph = paragraphs.find(value => value.trim() && !/^\s*#{1,6}\s/u.test(value)) || paragraphs[0] || '';
  const text = paragraph.replace(/[*_`]/gu, '').trim();
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}

export function normalizeFollowUpLimit(value) {
  if (!Number.isInteger(value) || value < 0 || value > FOLLOW_UP_MAX_CONTINUATIONS_SETTING) {
    throw new Error(`自动续查上限必须是 0 到 ${FOLLOW_UP_MAX_CONTINUATIONS_SETTING} 之间的整数`);
  }
  return value;
}

export function followUpMaxChainDepth(task) {
  return task.maxChainDepth == null ? FOLLOW_UP_DEFAULT_MAX_CONTINUATIONS : normalizeFollowUpLimit(task.maxChainDepth);
}

// 普通临时看盘不授予后台跟进权限；是否需要续查由后台复查轮次单独决定。
export function isExplicitFollowUpRequest(text) {
  const message = String(text || '').trim();
  if (/(?:不要|不用|无需|不需要|别|取消|停止|暂停).{0,12}(?:跟进|复查|再看|盯盘|盯着|盯住|盯一下|监控|提醒|定时|继续看|查询|查看|关注|留意|观察|观测|复核|核验|核对|检查|跟踪)/u.test(message)) return false;
  if (/(?:解释|介绍|什么是|怎么用|如何使用|支持|机制|逻辑|有没有|怎么决定|如何决定)/u.test(message)
    && /(?:定时|自主|自动).{0,8}(?:复查|跟进|提醒|观测|观察|复核|核验|核对|检查|跟踪)|(?:怎么决定|如何决定).{0,20}(?:复查|再次查询|再查|再看|观测|观察)/u.test(message)
    && !/(?:帮我|替我|请你|继续跟进)/u.test(message)) return false;
  // “持续”要修饰观察动作，不能把“BTC 持续上涨”或用户自己的计划当成委托。
  if (/(?:^|[\s，,。！!；;：:]|你|请|帮我|替我|麻烦)(?:持续|继续|后续)\s*(?:帮我|替我|请你|你)?\s*(?:关注|观察|观测|跟踪|留意)/u.test(message)
    || /(?:帮我|替我)\s*留意|(?:你|请)\s*盯着点/u.test(message)) {
    return !/(?:关注|观察|观测|跟踪|留意)\s*(?:的?(?:功能|机制)|是?怎么用|如何使用|是?什么意思|是什么|有什么用)/u.test(message);
  }
  // “什么时候再次查询”与“几点再看一次”表达同一后续意图；不能只开放查询任务列表。
  if (/(?:几点|什么时候|多久|多长时间).{0,12}(?:复查|再(?:次)?(?:看|查(?:询|看)?|观[察测]))/u.test(message)) return true;
  return /(?:持续|继续|后续|自动|定时|帮我|替我).{0,8}(?:跟进|复查|盯盘|盯着|监控)|(?:持续|后续|自动|定时).{0,8}(?:复核|核验|核对|检查|跟踪)|(?:帮我|替我).{0,12}(?:盯一下|盯住)|(?:稍后|一会[儿]?|过会[儿]?|晚[点些]|明[天早晚]|今晚|\d{1,2}[:：点时]|半[个]?小时|[一二两三四五六七八九十\d]+\s*(?:分钟|个?小时)).{0,20}(?:再(?:次)?(?:看|查(?:询|看)?|观[察测])|看看|看一下|复查|复核|核验|核对|检查|跟进)|提醒我.{0,12}(?:看|查|跟进|复核|核验|核对|检查)|到时.{0,8}(?:再(?:次)?(?:看|查(?:询|看)?|观[察测])|复查|复核|核验|核对|检查)/u.test(message);
}

export function followUpChainEndsAt(task) {
  return task.chainEndsAt ? new Date(task.chainEndsAt) : new Date(new Date(task.runAt).getTime() + FOLLOW_UP_CHAIN_WINDOW_MS);
}

export function canContinueFollowUp(task, now = new Date()) {
  return (task.chainDepth || 0) < followUpMaxChainDepth(task)
    && followUpChainEndsAt(task).getTime() >= new Date(now).getTime() + FOLLOW_UP_MIN_CONTINUATION_MS;
}

export function followUpProgress(task, now = new Date()) {
  const depth = task.chainDepth || 0;
  const max = followUpMaxChainDepth(task);
  const remaining = Math.max(0, max - depth);
  const stopReason = remaining === 0 ? 'LIMIT_REACHED'
    : !canContinueFollowUp(task, now) ? 'DEADLINE' : null;
  return { depth, max, remaining, stopReason };
}

export function formatFollowUpProgress(task, now = new Date()) {
  const { depth, max, remaining, stopReason } = followUpProgress(task, now);
  const label = task.domain === 'GENERAL' ? '跟进' : '复查';
  const round = depth === 0 ? `首次${label}` : `第 ${depth}/${max} 次自动续查`;
  const state = stopReason === 'LIMIT_REACHED' ? '已达到自动续查次数上限，本轮跟进结束。'
    : stopReason === 'DEADLINE' ? '已无满足最小间隔的剩余时间，本轮跟进结束。'
      : `自动续查额度剩余 ${remaining}/${max} 次，是否继续以实际保存结果为准。`;
  return `${label}进度：${round}；${state}`;
}

export const FOLLOW_UP_REVIEW_GUIDANCE = [
  '这是已约定的自主跟进。对照原始目标和上次结果，用你的口吻先说结论，再说明变化、依据和用户需要做的事。没有实质变化就简短说明，不重复背景。',
  '区分已核实的事实、推测和暂时无法核实的内容。时效信息须用本轮新资料并注明数据时间，缺少时先查询。查不到就说明缺口，不能当成没有变化。',
  '若关联成果，先读取最新内容再评价。系统保存完整报告，关联成果的聊天只展示首段简报。仅查询和汇报，不执行外部操作。',
  '只在原目标仍有必要核验时续查，说明下一步要验证什么。目标完成、判断失效或无需继续时说明结束原因。次数、下次时间和保存结果由系统附上，正文不预告安排。',
].join('\n');

export function normalizeFollowUpContinuation(task, input, now = new Date()) {
  if (!canContinueFollowUp(task, now)) throw new Error('本轮跟进已达到自动续查次数或时间上限');
  const { watchConditions, ...schedule } = normalizeFollowUp(input, now);
  const watches = preserveFollowUpWatchConditions(task, watchConditions);
  if (watches.watchConditions && (task.domain !== 'CRYPTO' || !task.networkAllowed)) throw new Error('鹰眼条件仅支持已授权联网的合约跟进');
  // 提议和保存时分别校正，避免生成报告的耗时挤占最小间隔。
  const earliest = new Date(now).getTime() + FOLLOW_UP_MIN_CONTINUATION_MS;
  if (schedule.runAt.getTime() < earliest) schedule.runAt = new Date(earliest);
  const chainEndsAt = followUpChainEndsAt(task);
  if (schedule.runAt > chainEndsAt) throw new Error('自动续查必须在本轮跟进的24小时期限内');
  const reason = String(input?.reason || '').trim();
  if (!reason || reason.length > 500) throw new Error('自动续查需要说明具体原因，最多500字');
  return { ...schedule, ...watches, reason, origin: 'AI_FOLLOW_UP', parentId: task.id, chainDepth: (task.chainDepth || 0) + 1, maxChainDepth: followUpMaxChainDepth(task), chainEndsAt };
}

export function normalizeFollowUp(input, now = new Date()) {
  const title = String(input?.title || '').trim();
  const prompt = String(input?.prompt || '').trim();
  const rawTime = input?.runAt instanceof Date ? input.runAt.toISOString() : String(input?.runAt || '').trim();
  if (!title || title.length > 100) throw new Error('跟进标题必须为 1 到 100 字');
  if (!prompt || prompt.length > 4000) throw new Error('跟进要求必须为 1 到 4000 字');
  if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(rawTime)) throw new Error('执行时间必须包含时区，例如 2026-11-14T21:00:00+08:00');
  const runAt = new Date(rawTime);
  const delta = runAt.getTime() - new Date(now).getTime();
  if (!Number.isFinite(delta) || delta <= 0 || delta > 7 * DAY_MS) throw new Error('跟进时间必须在未来 7 天内');
  const watches = normalizeFollowUpWatches(input?.watchConditions);
  return { title, prompt, runAt, ...(watches.length ? { watchConditions: watches } : {}) };
}

export function followUpContext(messages = []) {
  return messages.slice(-8).map(message => {
    const role = message.role === 'user' ? '用户' : message.speakerAgentId || '成员';
    return `${role}：${String(message.content || '').slice(0, 1500)}`;
  }).join('\n\n').slice(-8000);
}

export const SPACE_FOLLOW_UP_GUIDANCE = [
  '【空间自主跟进】后台只读核验并回到本空间汇报，关闭浏览器后仍可执行。已选成果时默认关联它，完整报告保存在跟进记录，不另建成果。外部操作另行授权。',
  '按用户时区理解时间，已过的时点不要擅自顺延。仅在保存成功后告知准确日期、时间和事项，失败如实说明。首次复查后最多在24小时内按工具返回的 maxChainDepth 续查，不承诺无限跟进。',
].join('\n');
