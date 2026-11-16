import { describe, it, expect } from 'vitest';
import { RecurrenceEngine } from '../server/schedules/recurrence.js';
import { ScheduleRule } from '../shared/types.js';

describe('Recurrence Engine & America/New_York Date Calculations', () => {
  const engine = new RecurrenceEngine('America/New_York');

  it('calculates leave-by time correctly: desiredArrival - duration - buffer', () => {
    // Target arrival: 9:00 AM (e.g. 1773925200000)
    // Duration: 40 minutes
    // Buffer: 15 minutes
    // Expected leave-by: 8:05 AM (55 minutes before arrival)
    const targetDate = new Date();
    targetDate.setHours(9, 0, 0, 0);

    const { recommendedLeaveTime, recommendedLeaveTime24 } = engine.calculateLeaveBy(
      targetDate.getTime(),
      40,
      15
    );

    expect(recommendedLeaveTime).toBe('8:05 AM');
    expect(recommendedLeaveTime24).toBe('08:05');
  });

  it('correctly schedules recurring Mon-Fri commute to next active weekday', () => {
    const rule: ScheduleRule = {
      isRecurring: true,
      daysOfWeek: [1, 2, 3, 4, 5], // Mon-Fri
      targetArrivalTime: '08:30',
      safetyBufferMinutes: 10,
    };

    const nextOcc = engine.getNextOccurrence(rule);
    expect(nextOcc.formattedArrival).toBe('8:30 AM');
    expect(nextOcc.dateString).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('correctly handles one-time date commute', () => {
    const rule: ScheduleRule = {
      isRecurring: false,
      oneTimeDate: '2026-12-25',
      targetArrivalTime: '14:15',
      safetyBufferMinutes: 20,
    };

    const nextOcc = engine.getNextOccurrence(rule);
    expect(nextOcc.dateString).toBe('2026-12-25');
    expect(nextOcc.formattedArrival).toBe('2:15 PM');
  });

  it('handles late-night and midnight transitions without rollover distortion', () => {
    // Arrival: 00:15 (midnight + 15 min)
    // Duration: 45 min
    // Buffer: 10 min
    // Total lead time: 55 min => Leave by 23:20 previous day
    const targetDate = new Date();
    targetDate.setHours(0, 15, 0, 0);

    const { recommendedLeaveTime } = engine.calculateLeaveBy(
      targetDate.getTime(),
      45,
      10
    );

    expect(recommendedLeaveTime).toBe('11:20 PM');
  });

  it('formats 12-hour time cleanly', () => {
    expect(engine.formatTime12Hour(6, 0)).toBe('6:00 AM');
    expect(engine.formatTime12Hour(12, 0)).toBe('12:00 PM');
    expect(engine.formatTime12Hour(0, 0)).toBe('12:00 AM');
    expect(engine.formatTime12Hour(18, 45)).toBe('6:45 PM');
  });
});
