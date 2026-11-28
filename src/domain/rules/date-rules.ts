import { DEFAULT_TIMEZONE } from '../../constants';
import type { DateRangeConfig } from '../entities';
import { DateConfidence } from '../enums';

export interface ParsedDateResult {
  publishedAt?: string; // ISO 8601 UTC
  confidence: DateConfidence;
  reason?: string;
}

export function isValidTimezone(timezone: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes the UTC offset in milliseconds for a given UTC instant in an IANA timezone.
 * Positive offset means the timezone is ahead of UTC (e.g., Asia/Ho_Chi_Minh = +7h = +25200000ms).
 */
export function getTimezoneOffsetMs(utcDate: Date, timezone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  const parts = dtf.formatToParts(utcDate);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value);
    }
  }
  const hour = map.hour === 24 ? 0 : (map.hour ?? 0);
  const asUtc = Date.UTC(
    map.year ?? 1970,
    (map.month ?? 1) - 1,
    map.day ?? 1,
    hour,
    map.minute ?? 0,
    map.second ?? 0,
    0,
  );
  // Strip sub-second from utcDate for exact offset
  const baseUtc = Math.floor(utcDate.getTime() / 1000) * 1000;
  return asUtc - baseUtc;
}

/**
 * Converts a local wall-clock date/time in the given IANA timezone to a UTC Date.
 */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  ms: number,
  timezone: string,
): Date {
  const approxUtc = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
  const offset1 = getTimezoneOffsetMs(approxUtc, timezone);
  const adjusted1 = new Date(approxUtc.getTime() - offset1);
  // Re-evaluate offset for DST transitions
  const offset2 = getTimezoneOffsetMs(adjusted1, timezone);
  if (offset2 !== offset1) {
    return new Date(approxUtc.getTime() - offset2);
  }
  return adjusted1;
}

export function getZonedDateParts(
  utcDate: Date,
  timezone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = dtf.formatToParts(utcDate);
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = Number(p.value);
  }
  return {
    year: map.year ?? 1970,
    month: map.month ?? 1,
    day: map.day ?? 1,
    hour: map.hour === 24 ? 0 : (map.hour ?? 0),
    minute: map.minute ?? 0,
    second: map.second ?? 0,
  };
}

export function validateDateRangeStrings(startDate: string, endDate: string): {
  valid: boolean;
  error?: string;
} {
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRe.test(startDate) || !dateRe.test(endDate)) {
    return { valid: false, error: 'Định dạng ngày không hợp lệ (YYYY-MM-DD).' };
  }
  const [sy, sm, sd] = startDate.split('-').map(Number) as [number, number, number];
  const [ey, em, ed] = endDate.split('-').map(Number) as [number, number, number];
  const sCheck = new Date(Date.UTC(sy, sm - 1, sd));
  const eCheck = new Date(Date.UTC(ey, em - 1, ed));

  if (
    sCheck.getUTCFullYear() !== sy ||
    sCheck.getUTCMonth() !== sm - 1 ||
    sCheck.getUTCDate() !== sd ||
    eCheck.getUTCFullYear() !== ey ||
    eCheck.getUTCMonth() !== em - 1 ||
    eCheck.getUTCDate() !== ed
  ) {
    return { valid: false, error: 'Ngày chọn không tồn tại trên lịch.' };
  }

  if (startDate > endDate) {
    return { valid: false, error: 'Ngày bắt đầu không được lớn hơn ngày kết thúc.' };
  }

  return { valid: true };
}

export function buildDateRangeConfig(
  startDate: string,
  endDate: string,
  timezone = DEFAULT_TIMEZONE,
): DateRangeConfig {
  const check = validateDateRangeStrings(startDate, endDate);
  if (!check.valid) {
    throw new Error(check.error ?? 'Khoảng thời gian không hợp lệ.');
  }
  const tz = isValidTimezone(timezone) ? timezone : DEFAULT_TIMEZONE;
  const [sy, sm, sd] = startDate.split('-').map(Number) as [number, number, number];
  const [ey, em, ed] = endDate.split('-').map(Number) as [number, number, number];

  const startUtc = zonedWallTimeToUtc(sy, sm, sd, 0, 0, 0, 0, tz);
  const endUtc = zonedWallTimeToUtc(ey, em, ed, 23, 59, 59, 999, tz);

  return {
    startDate,
    endDate,
    timezone: tz,
    startUtc: startUtc.toISOString(),
    endUtc: endUtc.toISOString(),
  };
}

export function isPublishedAtInDateRange(
  publishedAtIso: string | undefined,
  dateRange: DateRangeConfig,
): boolean {
  if (!publishedAtIso) return false;
  const ts = Date.parse(publishedAtIso);
  const start = Date.parse(dateRange.startUtc);
  const end = Date.parse(dateRange.endUtc);
  if (Number.isNaN(ts) || Number.isNaN(start) || Number.isNaN(end)) {
    return false;
  }
  return ts >= start && ts <= end;
}

const ENGLISH_MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function parseTimePart(hourStr?: string, minStr?: string, meridiem?: string): { hour: number; minute: number } {
  if (!hourStr) return { hour: 12, minute: 0 };
  let hour = Number(hourStr);
  const minute = minStr ? Number(minStr) : 0;
  if (meridiem) {
    const m = meridiem.toLowerCase();
    if (m === 'pm' && hour < 12) hour += 12;
    if (m === 'am' && hour === 12) hour = 0;
  }
  return { hour: Math.min(23, Math.max(0, hour)), minute: Math.min(59, Math.max(0, minute)) };
}

/**
 * Parses Facebook date text in Vietnamese and English into a UTC ISO timestamp
 * with explicit DateConfidence. Never guesses if data is unreliable.
 */
export function parseFacebookDateText(
  rawText: string | null | undefined,
  referenceNowUtc: Date = new Date(),
  timezone = DEFAULT_TIMEZONE,
): ParsedDateResult {
  if (!rawText || !rawText.trim()) {
    return { confidence: DateConfidence.UNKNOWN, reason: 'Thiếu dữ liệu thời gian đăng bài.' };
  }

  const tz = isValidTimezone(timezone) ? timezone : DEFAULT_TIMEZONE;
  const cleaned = rawText
    .replace(/\u00A0/g, ' ')
    .replace(/[·•].*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Reject edit-only markers so we never confuse edit date with publish date
  if (/^(đã chỉnh sửa|edited)\b/i.test(cleaned)) {
    return {
      confidence: DateConfidence.UNKNOWN,
      reason: 'Chuỗi thời gian là thời điểm chỉnh sửa, không phải ngày đăng gốc.',
    };
  }

  const lower = cleaned.toLowerCase();
  const refParts = getZonedDateParts(referenceNowUtc, tz);

  // 1. ISO 8601 direct timestamp
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(cleaned)) {
    const parsed = Date.parse(cleaned);
    if (!Number.isNaN(parsed)) {
      return { publishedAt: new Date(parsed).toISOString(), confidence: DateConfidence.EXACT };
    }
  }

  // 2. "Vừa xong" / "Just now"
  if (/^(vừa xong|just now|now)$/i.test(lower)) {
    return { publishedAt: referenceNowUtc.toISOString(), confidence: DateConfidence.RELATIVE };
  }

  // 3. Relative minutes: "5 phút trước", "5 phút", "5m", "5 mins ago", "5 minutes ago"
  const minMatch = lower.match(/^(\d+)\s*(phút trước|phút|p|m|min|mins|minute|minutes)(\s+ago)?$/i);
  if (minMatch) {
    const mins = Number(minMatch[1]);
    return {
      publishedAt: new Date(referenceNowUtc.getTime() - mins * 60_000).toISOString(),
      confidence: DateConfidence.RELATIVE,
    };
  }

  // 4. Relative hours: "2 giờ trước", "2 giờ", "2h", "2 hrs ago", "2 hours ago"
  const hourMatch = lower.match(/^(\d+)\s*(giờ trước|giờ|g|h|hr|hrs|hour|hours)(\s+ago)?$/i);
  if (hourMatch) {
    const hrs = Number(hourMatch[1]);
    return {
      publishedAt: new Date(referenceNowUtc.getTime() - hrs * 3_600_000).toISOString(),
      confidence: DateConfidence.RELATIVE,
    };
  }

  // 5. Relative days: "3 ngày trước", "3 ngày", "3d", "3 days ago"
  const dayMatch = lower.match(/^(\d+)\s*(ngày trước|ngày|d|day|days)(\s+ago)?$/i);
  if (dayMatch) {
    const days = Number(dayMatch[1]);
    return {
      publishedAt: new Date(referenceNowUtc.getTime() - days * 86_400_000).toISOString(),
      confidence: DateConfidence.RELATIVE,
    };
  }

  // 5b. Relative weeks: "2 tuần trước", "2 tuần", "2w", "2 weeks ago"
  const weekMatch = lower.match(/^(\d+)\s*(tuần trước|tuần|w|wk|wks|week|weeks)(\s+ago)?$/i);
  if (weekMatch) {
    const weeks = Number(weekMatch[1]);
    return {
      publishedAt: new Date(referenceNowUtc.getTime() - weeks * 7 * 86_400_000).toISOString(),
      confidence: DateConfidence.RELATIVE,
    };
  }

  // 6. "Hôm qua" / "Yesterday" (with optional time)
  const yesterdayMatch = lower.match(
    /^(hôm qua|yesterday)(?:\s+(?:lúc|at)\s+(\d{1,2}):(\d{2})(?:\s*(am|pm))?)?$/i,
  );
  if (yesterdayMatch) {
    const yestApprox = new Date(referenceNowUtc.getTime() - 86_400_000);
    const yParts = getZonedDateParts(yestApprox, tz);
    const { hour, minute } = parseTimePart(yesterdayMatch[2], yesterdayMatch[3], yesterdayMatch[4]);
    const utc = zonedWallTimeToUtc(yParts.year, yParts.month, yParts.day, hour, minute, 0, 0, tz);
    return {
      publishedAt: utc.toISOString(),
      confidence: yesterdayMatch[2] ? DateConfidence.EXACT : DateConfidence.RELATIVE,
    };
  }

  // 7. Vietnamese absolute: "Thứ Sáu, 27 Tháng 11, 2026 lúc 09:52" | "15 tháng 11, 2026 lúc 14:30" | "15 tháng 11" | "15 Thg 11, 2026"
  const viMatch = lower.match(
    /^(?:(?:thứ\s+[a-z0-9à-ỹ]+|chủ\s+nhật),?\s+)?(\d{1,2})\s+(?:tháng|thg)\s+(\d{1,2})(?:[,\s]+(?:năm\s+)?(\d{4}))?(?:\s+lúc\s+(\d{1,2}):(\d{2}))?$/i,
  );
  if (viMatch) {
    const day = Number(viMatch[1]);
    const month = Number(viMatch[2]);
    const explicitYear = viMatch[3] ? Number(viMatch[3]) : undefined;
    const { hour, minute } = parseTimePart(viMatch[4], viMatch[5]);

    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return { confidence: DateConfidence.UNKNOWN, reason: 'Ngày tháng tiếng Việt không hợp lệ.' };
    }

    // If year omitted, infer current year (or previous year if date is in the future relative to referenceNowUtc)
    let year = explicitYear ?? refParts.year;
    let candidate = zonedWallTimeToUtc(year, month, day, hour, minute, 0, 0, tz);
    if (!explicitYear && candidate.getTime() > referenceNowUtc.getTime() + 86_400_000) {
      year = refParts.year - 1;
      candidate = zonedWallTimeToUtc(year, month, day, hour, minute, 0, 0, tz);
    }
    return {
      publishedAt: candidate.toISOString(),
      confidence: explicitYear ? DateConfidence.EXACT : DateConfidence.APPROXIMATE,
    };
  }

  // 8. English absolute: "Friday, November 15, 2026 at 2:30 PM" | "November 15, 2026" | "Nov 15"
  const enMatch1 = lower.match(
    /^(?:[a-z]+,?\s+)?([a-z]+)\s+(\d{1,2})(?:,?\s+(\d{4}))?(?:\s+at\s+(\d{1,2}):(\d{2})(?:\s*(am|pm))?)?$/i,
  );
  if (enMatch1 && ENGLISH_MONTHS[enMatch1[1]!]) {
    const month = ENGLISH_MONTHS[enMatch1[1]!]!;
    const day = Number(enMatch1[2]);
    const explicitYear = enMatch1[3] ? Number(enMatch1[3]) : undefined;
    const { hour, minute } = parseTimePart(enMatch1[4], enMatch1[5], enMatch1[6]);

    let year = explicitYear ?? refParts.year;
    let candidate = zonedWallTimeToUtc(year, month, day, hour, minute, 0, 0, tz);
    if (!explicitYear && candidate.getTime() > referenceNowUtc.getTime() + 86_400_000) {
      year = refParts.year - 1;
      candidate = zonedWallTimeToUtc(year, month, day, hour, minute, 0, 0, tz);
    }
    return {
      publishedAt: candidate.toISOString(),
      confidence: explicitYear ? DateConfidence.EXACT : DateConfidence.APPROXIMATE,
    };
  }

  // 9. English day-first: "Friday 27 November 2026 at 09:52" | "15 November 2026 at 14:30" | "15 Nov 2026" | "15 November"
  const enMatch2 = lower.match(
    /^(?:[a-z]+,?\s+)?(\d{1,2})\s+([a-z]+)(?:,?\s+(\d{4}))?(?:\s+at\s+(\d{1,2}):(\d{2})(?:\s*(am|pm))?)?$/i,
  );
  if (enMatch2 && ENGLISH_MONTHS[enMatch2[2]!]) {
    const day = Number(enMatch2[1]);
    const month = ENGLISH_MONTHS[enMatch2[2]!]!;
    const explicitYear = enMatch2[3] ? Number(enMatch2[3]) : undefined;
    const { hour, minute } = parseTimePart(enMatch2[4], enMatch2[5], enMatch2[6]);

    let year = explicitYear ?? refParts.year;
    let candidate = zonedWallTimeToUtc(year, month, day, hour, minute, 0, 0, tz);
    if (!explicitYear && candidate.getTime() > referenceNowUtc.getTime() + 86_400_000) {
      year = refParts.year - 1;
      candidate = zonedWallTimeToUtc(year, month, day, hour, minute, 0, 0, tz);
    }
    return {
      publishedAt: candidate.toISOString(),
      confidence: explicitYear ? DateConfidence.EXACT : DateConfidence.APPROXIMATE,
    };
  }

  // 10. Numeric DD/MM/YYYY [HH:mm]
  const numericMatch = cleaned.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/);
  if (numericMatch) {
    const day = Number(numericMatch[1]);
    const month = Number(numericMatch[2]);
    const year = Number(numericMatch[3]);
    const { hour, minute } = parseTimePart(numericMatch[4], numericMatch[5]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const utc = zonedWallTimeToUtc(year, month, day, hour, minute, 0, 0, tz);
      return { publishedAt: utc.toISOString(), confidence: DateConfidence.EXACT };
    }
  }

  return {
    confidence: DateConfidence.UNKNOWN,
    reason: `Không nhận diện được định dạng thời gian đáng tin cậy: "${cleaned}"`,
  };
}

export function formatDateInTimezone(
  isoUtc: string | undefined,
  timezone = DEFAULT_TIMEZONE,
  locale: 'vi' | 'en' = 'vi',
): string {
  if (!isoUtc) return '—';
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return '—';
  const tz = isValidTimezone(timezone) ? timezone : DEFAULT_TIMEZONE;
  return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function getTodayDateString(timezone = DEFAULT_TIMEZONE, now = new Date()): string {
  const tz = isValidTimezone(timezone) ? timezone : DEFAULT_TIMEZONE;
  const parts = getZonedDateParts(now, tz);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

export function getFirstDayOfMonthString(timezone = DEFAULT_TIMEZONE, now = new Date()): string {
  const tz = isValidTimezone(timezone) ? timezone : DEFAULT_TIMEZONE;
  const parts = getZonedDateParts(now, tz);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-01`;
}
