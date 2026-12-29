import { z } from 'zod';

export const defaultZone = 'Europe/Helsinki';

export function localDateTime(epochMs: number, zone = defaultZone) {
  return Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(zone);
}

// Local dates are inclusive; the database interval is half-open.
export function scheduleRange(from: string, to: string, zone = defaultZone) {
  const first = Temporal.PlainDate.from(z.iso.date().parse(from));
  const last = Temporal.PlainDate.from(z.iso.date().parse(to));
  const days = first.until(last).days;
  if (days < 0 || days >= 14) throw new RangeError('Expected 1–14 calendar dates');
  if (/^[+-]/.test(zone)) throw new RangeError('Expected an IANA zone');
  return {
    start: first.toZonedDateTime(zone).epochMilliseconds,
    end: last.add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds,
  };
}
