import { currentOccurrence, isFinished, upcomingOccurrences, zonedToUtc } from '../src/schedules/occurrence';
import { base32Decode, base32Encode, totp, verifyTotp } from '../src/auth/totp';

describe('schedule occurrence maths (time zones)', () => {
  it('converts local times to UTC across daylight saving', () => {
    expect(zonedToUtc('2026-01-15', '09:00', 'America/New_York').toISOString()).toBe('2026-01-15T14:00:00.000Z'); // EST
    expect(zonedToUtc('2026-07-15', '09:00', 'America/New_York').toISOString()).toBe('2026-07-15T13:00:00.000Z'); // EDT
    expect(zonedToUtc('2026-07-15', '09:00', 'Asia/Karachi').toISOString()).toBe('2026-07-15T04:00:00.000Z');
  });

  it('finds the current daily window, including windows that cross midnight', () => {
    const rule = { timezone: 'Europe/London', recurrence: 'DAILY' as const, daysOfWeek: [], startDate: '2026-01-01', startTime: '22:00', endTime: '02:00' };
    const at = new Date('2026-01-11T01:00:00Z'); // 01:00 London, inside the window that started the previous evening
    expect(currentOccurrence(rule, at)?.key).toBe('2026-01-10T22:00');
    expect(currentOccurrence(rule, new Date('2026-01-11T12:00:00Z'))).toBeNull();
  });

  it('respects weekly days, start and end dates, and one-off schedules', () => {
    const weekly = { timezone: 'UTC', recurrence: 'WEEKLY' as const, daysOfWeek: [1, 3], startDate: '2026-01-01', endDate: '2026-01-31', startTime: '09:00', endTime: '10:00' };
    expect(currentOccurrence(weekly, new Date('2026-01-12T09:30:00Z'))?.key).toBe('2026-01-12T09:00'); // Monday
    expect(currentOccurrence(weekly, new Date('2026-01-13T09:30:00Z'))).toBeNull(); // Tuesday
    expect(currentOccurrence(weekly, new Date('2026-02-02T09:30:00Z'))).toBeNull(); // after end date
    expect(upcomingOccurrences(weekly, new Date('2026-01-12T12:00:00Z'), 7).map((o) => o.key)).toEqual(['2026-01-14T09:00', '2026-01-19T09:00']);
    const once = { timezone: 'UTC', recurrence: 'ONCE' as const, daysOfWeek: [], startDate: '2026-03-01', startTime: '10:00', endTime: '11:00' };
    expect(isFinished(once, new Date('2026-03-01T10:30:00Z'))).toBe(false);
    expect(isFinished(once, new Date('2026-03-01T11:00:00Z'))).toBe(true);
  });
});

describe('TOTP (RFC 6238)', () => {
  it('matches the RFC test vector and accepts ±1 step', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
    expect(totp(secret, 59_000, 30, 8)).toBe('94287082');
    const now = Date.now();
    expect(verifyTotp(secret, totp(secret, now - 30_000), now)).toBe(true);
    expect(verifyTotp(secret, totp(secret, now - 120_000), now)).toBe(false);
  });
});
