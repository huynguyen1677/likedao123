import { describe, expect, it } from 'vitest';
import {
  buildDateRangeConfig,
  isPublishedAtInDateRange,
  parseFacebookDateText,
  validateDateRangeStrings,
} from '@/domain/rules/date-rules';
import { DateConfidence } from '@/domain/enums';

describe('Date & Timezone Rules', () => {
  const refNow = new Date('2026-11-28T05:00:00.000Z'); // 12:00:00 in Asia/Ho_Chi_Minh (+07:00)

  it('validates date ranges and rejects startDate > endDate', () => {
    expect(validateDateRangeStrings('2026-11-01', '2026-11-28').valid).toBe(true);
    expect(validateDateRangeStrings('2026-11-28', '2026-11-28').valid).toBe(true);
    expect(validateDateRangeStrings('2026-11-29', '2026-11-28').valid).toBe(false);
    expect(() => buildDateRangeConfig('2026-11-29', '2026-11-28', 'Asia/Ho_Chi_Minh')).toThrow();
  });

  it('converts inclusive local date boundaries accurately to UTC for Asia/Ho_Chi_Minh', () => {
    const range = buildDateRangeConfig('2026-11-01', '2026-11-28', 'Asia/Ho_Chi_Minh');
    // 2026-11-01 00:00:00+07:00 === 2026-10-31T17:00:00.000Z
    expect(range.startUtc).toBe('2026-10-31T17:00:00.000Z');
    // 2026-11-28 23:59:59.999+07:00 === 2026-11-28T16:59:59.999Z
    expect(range.endUtc).toBe('2026-11-28T16:59:59.999Z');

    expect(isPublishedAtInDateRange('2026-10-31T17:00:00.000Z', range)).toBe(true);
    expect(isPublishedAtInDateRange('2026-10-31T16:59:59.999Z', range)).toBe(false);
    expect(isPublishedAtInDateRange('2026-11-28T16:59:59.999Z', range)).toBe(true);
    expect(isPublishedAtInDateRange('2026-11-28T17:00:00.000Z', range)).toBe(false);
  });

  it('parses Vietnamese relative and absolute date formats', () => {
    expect(parseFacebookDateText('Vừa xong', refNow, 'Asia/Ho_Chi_Minh').publishedAt).toBe(
      refNow.toISOString(),
    );

    const fiveMins = parseFacebookDateText('5 phút trước', refNow, 'Asia/Ho_Chi_Minh');
    expect(fiveMins.confidence).toBe(DateConfidence.RELATIVE);
    expect(fiveMins.publishedAt).toBe('2026-11-28T04:55:00.000Z');

    const twoHours = parseFacebookDateText('2 giờ trước', refNow, 'Asia/Ho_Chi_Minh');
    expect(twoHours.publishedAt).toBe('2026-11-28T03:00:00.000Z');

    const yesterday = parseFacebookDateText('Hôm qua lúc 09:30', refNow, 'Asia/Ho_Chi_Minh');
    expect(yesterday.confidence).toBe(DateConfidence.EXACT);
    expect(yesterday.publishedAt).toBe('2026-11-27T02:30:00.000Z');

    const threeDays = parseFacebookDateText('3 ngày trước', refNow, 'Asia/Ho_Chi_Minh');
    expect(threeDays.publishedAt).toBe('2026-11-25T05:00:00.000Z');

    const absWithYear = parseFacebookDateText('15 tháng 11, 2026', refNow, 'Asia/Ho_Chi_Minh');
    expect(absWithYear.confidence).toBe(DateConfidence.EXACT);
    expect(absWithYear.publishedAt?.startsWith('2026-11-15')).toBe(true);

    const absNoYear = parseFacebookDateText('15 tháng 11', refNow, 'Asia/Ho_Chi_Minh');
    expect(absNoYear.confidence).toBe(DateConfidence.APPROXIMATE);
    expect(absNoYear.publishedAt?.startsWith('2026-11-15')).toBe(true);
  });

  it('parses English relative and absolute date formats', () => {
    expect(parseFacebookDateText('Just now', refNow, 'UTC').publishedAt).toBe(refNow.toISOString());
    expect(parseFacebookDateText('5 minutes ago', refNow, 'UTC').publishedAt).toBe(
      '2026-11-28T04:55:00.000Z',
    );
    expect(parseFacebookDateText('Yesterday at 10:00 AM', refNow, 'UTC').publishedAt).toBe(
      '2026-11-27T10:00:00.000Z',
    );
    const nov = parseFacebookDateText('November 15, 2026', refNow, 'UTC');
    expect(nov.confidence).toBe(DateConfidence.EXACT);
    expect(nov.publishedAt?.startsWith('2026-11-15')).toBe(true);

    const novNoYear = parseFacebookDateText('November 15', refNow, 'UTC');
    expect(novNoYear.confidence).toBe(DateConfidence.APPROXIMATE);
    expect(novNoYear.publishedAt?.startsWith('2026-11-15')).toBe(true);

    // Real Facebook Comet 2026 weekday + day-first timestamp format
    const cometEn = parseFacebookDateText('Friday 27 November 2026 at 09:52', refNow, 'Asia/Ho_Chi_Minh');
    expect(cometEn.confidence).toBe(DateConfidence.EXACT);
    expect(cometEn.publishedAt).toBe('2026-11-27T02:52:00.000Z');

    const cometVi = parseFacebookDateText(
      'Thứ Sáu, 27 Tháng 11, 2026 lúc 09:52 · Đã chia sẻ với Công khai',
      refNow,
      'Asia/Ho_Chi_Minh',
    );
    expect(cometVi.confidence).toBe(DateConfidence.EXACT);
    expect(cometVi.publishedAt).toBe('2026-11-27T02:52:00.000Z');

    const shortHours = parseFacebookDateText('22h', refNow, 'Asia/Ho_Chi_Minh');
    expect(shortHours.confidence).toBe(DateConfidence.RELATIVE);
    expect(shortHours.publishedAt).toBe('2026-11-27T07:00:00.000Z');
  });

  it('returns UNKNOWN confidence for edit timestamps or unparseable strings instead of guessing', () => {
    expect(parseFacebookDateText('Đã chỉnh sửa 2 giờ trước', refNow).confidence).toBe(
      DateConfidence.UNKNOWN,
    );
    expect(parseFacebookDateText('Edited yesterday', refNow).confidence).toBe(
      DateConfidence.UNKNOWN,
    );
    expect(parseFacebookDateText('không rõ thời gian', refNow).confidence).toBe(
      DateConfidence.UNKNOWN,
    );
  });
});
