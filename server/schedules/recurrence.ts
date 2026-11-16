import { ScheduleRule, DayOfWeek } from '@shared/types.js';

export interface NextOccurrence {
  dateString: string;          // YYYY-MM-DD in America/New_York
  targetArrivalEpoch: number;  // Epoch ms of target arrival
  formattedArrival: string;    // "9:00 AM"
  isToday: boolean;
  isTomorrow: boolean;
}

export class RecurrenceEngine {
  private timezone: string;

  constructor(timezone: string = 'America/New_York') {
    this.timezone = timezone;
  }

  /**
   * Calculates the next upcoming occurrence date and timestamp for a commute schedule rule
   * in America/New_York timezone.
   */
  public getNextOccurrence(rule: ScheduleRule, referenceDate: Date = new Date()): NextOccurrence {
    const [targetHour, targetMinute] = rule.targetArrivalTime.split(':').map(Number);

    if (!rule.isRecurring && rule.oneTimeDate) {
      // One-time commute on a specific date
      const [year, month, day] = rule.oneTimeDate.split('-').map(Number);
      const arrivalDate = this.createNYCDate(year, month, day, targetHour, targetMinute);
      
      const isToday = this.isSameNYCDay(arrivalDate, referenceDate);
      const tomorrow = new Date(referenceDate.getTime() + 86400000);
      const isTomorrow = this.isSameNYCDay(arrivalDate, tomorrow);

      return {
        dateString: rule.oneTimeDate,
        targetArrivalEpoch: arrivalDate.getTime(),
        formattedArrival: this.formatTime12Hour(targetHour, targetMinute),
        isToday,
        isTomorrow,
      };
    }

    // Recurring commute on days of week (e.g. [1, 2, 3, 4, 5] for Mon-Fri)
    const activeDays = new Set<DayOfWeek>(rule.daysOfWeek.length > 0 ? rule.daysOfWeek : [1, 2, 3, 4, 5]);

    // Check starting from reference date NYC components
    const nycRef = this.getNYCComponents(referenceDate);

    for (let offset = 0; offset <= 14; offset++) {
      const candidateNYC = this.addDaysNYC(nycRef, offset);
      const candidateDayOfWeek = candidateNYC.dayOfWeek as DayOfWeek;

      if (activeDays.has(candidateDayOfWeek)) {
        const candidateArrival = this.createNYCDate(
          candidateNYC.year,
          candidateNYC.month,
          candidateNYC.day,
          targetHour,
          targetMinute
        );

        // If offset is 0 (today), check if the arrival time (or leave-by time) is already past
        if (offset === 0) {
          // If arrival is more than 30 minutes in the past today, skip to next occurrence
          if (candidateArrival.getTime() < referenceDate.getTime() - 30 * 60 * 1000) {
            continue;
          }
        }

        const dateString = `${candidateNYC.year}-${String(candidateNYC.month).padStart(2, '0')}-${String(candidateNYC.day).padStart(2, '0')}`;
        const isToday = offset === 0;
        const isTomorrow = offset === 1;

        return {
          dateString,
          targetArrivalEpoch: candidateArrival.getTime(),
          formattedArrival: this.formatTime12Hour(targetHour, targetMinute),
          isToday,
          isTomorrow,
        };
      }
    }

    // Default fallback to tomorrow
    const fallback = new Date(referenceDate.getTime() + 86400000);
    const nycFall = this.getNYCComponents(fallback);
    const fallbackArrival = this.createNYCDate(nycFall.year, nycFall.month, nycFall.day, targetHour, targetMinute);
    const dateString = `${nycFall.year}-${String(nycFall.month).padStart(2, '0')}-${String(nycFall.day).padStart(2, '0')}`;

    return {
      dateString,
      targetArrivalEpoch: fallbackArrival.getTime(),
      formattedArrival: this.formatTime12Hour(targetHour, targetMinute),
      isToday: false,
      isTomorrow: true,
    };
  }

  /**
   * Leave-by calculation:
   * recommendedLeaveTime = desiredArrival - estimatedDoorToDoorDuration - buffer
   */
  public calculateLeaveBy(
    targetArrivalEpoch: number,
    durationMinutes: number,
    bufferMinutes: number
  ): {
    leaveByEpoch: number;
    recommendedLeaveTime: string; // "8:15 AM"
    recommendedLeaveTime24: string; // "08:15"
  } {
    const totalLeadMinutes = durationMinutes + bufferMinutes;
    const leaveByEpoch = targetArrivalEpoch - totalLeadMinutes * 60 * 1000;
    const leaveDate = new Date(leaveByEpoch);
    const nyc = this.getNYCComponents(leaveDate);

    return {
      leaveByEpoch,
      recommendedLeaveTime: this.formatTime12Hour(nyc.hours, nyc.minutes),
      recommendedLeaveTime24: `${String(nyc.hours).padStart(2, '0')}:${String(nyc.minutes).padStart(2, '0')}`,
    };
  }

  /**
   * Formats 24h hour and minute to 12-hour format e.g. "8:15 AM"
   */
  public formatTime12Hour(hours: number, minutes: number): string {
    const period = hours >= 12 ? 'PM' : 'AM';
    const h12 = hours % 12 === 0 ? 12 : hours % 12;
    const mStr = String(minutes).padStart(2, '0');
    return `${h12}:${mStr} ${period}`;
  }

  /**
   * Gets NYC local date/time components
   */
  public getNYCComponents(date: Date): {
    year: number;
    month: number;
    day: number;
    hours: number;
    minutes: number;
    seconds: number;
    dayOfWeek: number;
  } {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: this.timezone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      weekday: 'short',
      hour12: false,
    });

    const parts = formatter.formatToParts(date);
    const get = (type: string) => parts.find(p => p.type === type)?.value || '';

    const weekdayStr = get('weekday');
    const dayMap: Record<string, number> = {
      Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6
    };

    let hours = parseInt(get('hour'), 10);
    if (hours === 24) hours = 0; // Handle 24h midnight representation

    return {
      year: parseInt(get('year'), 10),
      month: parseInt(get('month'), 10),
      day: parseInt(get('day'), 10),
      hours,
      minutes: parseInt(get('minute'), 10),
      seconds: parseInt(get('second'), 10),
      dayOfWeek: dayMap[weekdayStr] ?? 0,
    };
  }

  /**
   * Creates a UTC Date representing the given NYC wall-clock time, correctly respecting Daylight Saving Time
   */
  private createNYCDate(year: number, month: number, day: number, hour: number, minute: number): Date {
    // Start with approximate UTC
    const guessUtc = new Date(Date.UTC(year, month - 1, day, hour + 5, minute, 0)); // NYC is UTC-5 (EST) or UTC-4 (EDT)
    
    // Check what NYC wall clock says for guessUtc
    const nyc = this.getNYCComponents(guessUtc);
    
    // Calculate difference in minutes
    const diffMinutes = (nyc.hours * 60 + nyc.minutes) - (hour * 60 + minute);
    
    return new Date(guessUtc.getTime() - diffMinutes * 60 * 1000);
  }

  private isSameNYCDay(d1: Date, d2: Date): boolean {
    const c1 = this.getNYCComponents(d1);
    const c2 = this.getNYCComponents(d2);
    return c1.year === c2.year && c1.month === c2.month && c1.day === c2.day;
  }

  private addDaysNYC(components: { year: number; month: number; day: number }, days: number) {
    const temp = new Date(Date.UTC(components.year, components.month - 1, components.day + days, 12, 0, 0));
    return this.getNYCComponents(temp);
  }
}

export const recurrenceEngine = new RecurrenceEngine();
