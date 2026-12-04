import type { Article } from '../types';
import { LEGACY_REMOVED_ARTICLE_IDS } from '../data/articles';

export type EffectiveArticleStatus = 'PUBLISHED' | 'DRAFT' | 'SCHEDULED' | 'ARCHIVED' | 'DELETED';

const LEGACY_REMOVED_SET = new Set(LEGACY_REMOVED_ARTICLE_IDS);

export function isArticleExcluded(article: Partial<Article> | null | undefined): boolean {
  if (!article) return true;
  if (article.id && LEGACY_REMOVED_SET.has(article.id)) return true;
  const rawStatus = String(article.status || '').trim().toUpperCase();
  return rawStatus === 'DELETED';
}

function parseTimestampMs(raw?: string | number | null): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (!raw || typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Computes a consistent chronological timestamp (in ms) so newly published articles
 * always appear first, followed strictly by older articles in descending date order.
 */
export function getArticlePublishMs(article: Partial<Article> | null | undefined): number {
  if (!article) return 0;

  const statusUpper = String(article.status || 'PUBLISHED').trim().toUpperCase();
  const primaryDateStr =
    statusUpper === 'SCHEDULED' && article.scheduledAt
      ? article.scheduledAt
      : article.publishedAt || article.scheduledAt || article.createdAt || article.updatedAt;
  const primaryDayMs = parseTimestampMs(primaryDateStr);

  const explicitPublishMs = parseTimestampMs(article.publishedTimestamp || article.scheduledAt);
  if (explicitPublishMs > 0) {
    if (primaryDayMs === 0 || Math.abs(explicitPublishMs - primaryDayMs) < 36 * 60 * 60 * 1000) {
      return explicitPublishMs;
    }
  }

  const createdMs = parseTimestampMs(article.createdAt);
  if (createdMs > 0) {
    if (primaryDayMs === 0 || Math.abs(createdMs - primaryDayMs) < 36 * 60 * 60 * 1000) {
      return Math.max(primaryDayMs, createdMs);
    }
  }

  const updatedMs = parseTimestampMs(article.updatedAt);
  if (updatedMs > 0 && primaryDayMs > 0 && Math.abs(updatedMs - primaryDayMs) < 36 * 60 * 60 * 1000) {
    return Math.max(primaryDayMs, updatedMs);
  }

  return primaryDayMs;
}

export function sortArticlesNewestFirst<T extends Partial<Article>>(items: T[]): T[] {
  return [...items]
    .filter((item) => !isArticleExcluded(item))
    .sort((a, b) => {
      const msA = getArticlePublishMs(a);
      const msB = getArticlePublishMs(b);
      if (msB !== msA) return msB - msA;

      const updatedDiff = parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt);
      if (updatedDiff !== 0) return updatedDiff;

      return String(b.id || '').localeCompare(String(a.id || ''));
    });
}

/**
 * Evaluates whether an article should currently be visible to public visitors,
 * search results, XML sitemaps, and Generative AI feeds.
 */
export function isArticleLive(
  article: Partial<Article> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!article || isArticleExcluded(article)) return false;
  const rawStatus = String(article.status || 'PUBLISHED').trim().toUpperCase();

  if (rawStatus === 'DRAFT' || rawStatus === 'ARCHIVED' || rawStatus === 'DELETED') {
    return false;
  }

  if (rawStatus === 'SCHEDULED') {
    if (!article.scheduledAt) return false;
    const scheduledMs = Date.parse(article.scheduledAt);
    return !Number.isNaN(scheduledMs) && scheduledMs <= nowMs;
  }

  return rawStatus === 'PUBLISHED' || rawStatus === 'ACTIVE';
}

/**
 * Computes effective editorial status (automatically reflecting SCHEDULED -> PUBLISHED once due).
 */
export function getEffectiveArticleStatus(
  article: Partial<Article> | null | undefined,
  nowMs: number = Date.now()
): EffectiveArticleStatus {
  const rawStatus = String(article?.status || 'PUBLISHED').trim().toUpperCase();
  if (rawStatus === 'DELETED' || (article?.id && LEGACY_REMOVED_SET.has(article.id))) return 'DELETED';
  if (rawStatus === 'DRAFT') return 'DRAFT';
  if (rawStatus === 'ARCHIVED') return 'ARCHIVED';
  if (rawStatus === 'SCHEDULED') {
    if (article?.scheduledAt) {
      const scheduledMs = Date.parse(article.scheduledAt);
      if (!Number.isNaN(scheduledMs) && scheduledMs <= nowMs) {
        return 'PUBLISHED';
      }
    }
    return 'SCHEDULED';
  }
  return 'PUBLISHED';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function getTomorrowDateStr(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Converts an ISO timestamp into local YYYY-MM-DD and HH:MM inputs for form controls.
 */
export function toLocalDateTimeParts(isoString?: string): { date: string; time: string } {
  if (isoString) {
    const parsed = new Date(isoString);
    if (!Number.isNaN(parsed.getTime())) {
      return {
        date: `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}`,
        time: `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}`
      };
    }
  }
  return {
    date: getTomorrowDateStr(),
    time: '09:00'
  };
}

/**
 * Combines local YYYY-MM-DD date and HH:MM time into a UTC ISO string.
 */
export function fromLocalDateAndTime(dateStr: string, timeStr: string): string {
  const [yStr, mStr, dStr] = (dateStr || '').split('-');
  const [hhStr, mmStr] = (timeStr || '09:00').split(':');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const hh = Number(hhStr);
  const mm = Number(mmStr);

  if (
    Number.isFinite(y) &&
    Number.isFinite(m) &&
    Number.isFinite(d) &&
    y >= 2020 &&
    m >= 1 &&
    m <= 12 &&
    d >= 1 &&
    d <= 31
  ) {
    const localDate = new Date(
      y,
      m - 1,
      d,
      Number.isFinite(hh) ? hh : 9,
      Number.isFinite(mm) ? mm : 0,
      0,
      0
    );
    if (!Number.isNaN(localDate.getTime())) {
      return localDate.toISOString();
    }
  }

  const fallback = new Date();
  fallback.setDate(fallback.getDate() + 1);
  fallback.setHours(9, 0, 0, 0);
  return fallback.toISOString();
}

/**
 * Builds N consecutive publish slots starting at startDateStr at the exact same local daily time.
 */
export function buildConsecutiveScheduleSlots(
  startDateStr: string,
  timeStr: string,
  count: number,
  intervalDays: number = 1
): Array<{ iso: string; dateStr: string; display: string }> {
  const safeCount = Math.max(0, Math.min(count, 60));
  const safeInterval = Math.max(1, Math.min(intervalDays, 30));

  const [yStr, mStr, dStr] = (startDateStr || getTomorrowDateStr()).split('-');
  const [hhStr, mmStr] = (timeStr || '09:00').split(':');
  const baseYear = Number(yStr) || new Date().getFullYear();
  const baseMonth = (Number(mStr) || new Date().getMonth() + 1) - 1;
  const baseDay = Number(dStr) || new Date().getDate() + 1;
  const hour = Number.isFinite(Number(hhStr)) ? Number(hhStr) : 9;
  const minute = Number.isFinite(Number(mmStr)) ? Number(mmStr) : 0;

  const slots: Array<{ iso: string; dateStr: string; display: string }> = [];
  for (let i = 0; i < safeCount; i++) {
    const slotDate = new Date(baseYear, baseMonth, baseDay + i * safeInterval, hour, minute, 0, 0);
    const localDateStr = `${slotDate.getFullYear()}-${pad2(slotDate.getMonth() + 1)}-${pad2(slotDate.getDate())}`;
    const display = slotDate.toLocaleString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
    slots.push({
      iso: slotDate.toISOString(),
      dateStr: localDateStr,
      display
    });
  }
  return slots;
}

export function formatScheduledDisplay(
  isoString?: string,
  nowMs: number = Date.now()
): { label: string; countdown: string; isDue: boolean } {
  if (!isoString) {
    return { label: 'Not scheduled', countdown: '', isDue: false };
  }
  const ts = Date.parse(isoString);
  if (Number.isNaN(ts)) {
    return { label: isoString, countdown: '', isDue: false };
  }
  const dt = new Date(ts);
  const label = dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
  const diffMs = ts - nowMs;
  if (diffMs <= 0) {
    return { label, countdown: 'Publishing now', isDue: true };
  }
  const totalMins = Math.ceil(diffMs / 60000);
  if (totalMins < 60) {
    return { label, countdown: `in ${totalMins}m`, isDue: false };
  }
  const totalHours = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  if (totalHours < 24) {
    return { label, countdown: remMins > 0 ? `in ${totalHours}h ${remMins}m` : `in ${totalHours}h`, isDue: false };
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return {
    label,
    countdown: remHours > 0 ? `in ${days}d ${remHours}h` : `in ${days}d`,
    isDue: false
  };
}
