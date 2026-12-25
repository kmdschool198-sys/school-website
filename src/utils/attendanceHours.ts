// Study time for ปพ.5 from the daily attendance check (pure functions, no Firebase).
// attendance/{classId}_{date}.records is keyed by the roster student id ("{classId}_{code}"),
// with status present / absent / leave. A student must attend at least 80% of the time or the
// subject result is มส.
export const MIN_ATTENDANCE_RATIO = 0.8;

export interface AttendanceDay {
  date: string;
  records?: Record<string, { status?: string }>;
}

export interface DateRange {
  from: string;
  to: string;
}

export interface AttendanceCountOptions {
  /** Returns true when a date is an open school day (excludes weekends/holidays/closed overrides) */
  isOpenDay?: (date: string) => boolean;
}

const dayBefore = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** First and last day of a term, from the school calendar's เปิด/ปิดภาคเรียน entries (DEFAULT_ACTIVITIES / Firestore) */
export function termRange(calendar: { id: string; date: string }[], term: 1 | 2, year = '69'): DateRange {
  const open = calendar.find(a => a.id === `d-open-${term}-${year}`)
    || calendar.find(a => new RegExp(`^d-open-${term}-\\d+$`).test(a.id));
  const close = calendar.find(a => a.id === `d-close-${term}-${year}`)
    || calendar.find(a => new RegExp(`^d-close-${term}-\\d+$`).test(a.id));
  if (!open || !close) throw new Error(`ไม่พบวันเปิด/ปิดภาคเรียนที่ ${term} ในปฏิทิน`);
  return { from: open.date, to: dayBefore(close.date) };
}

function inRanges(date: string, range: DateRange | DateRange[]): boolean {
  if (Array.isArray(range)) return range.some(r => date >= r.from && date <= r.to);
  return date >= range.from && date <= range.to;
}

/** Filter attendance days to those inside the active term range(s) and on open school days */
export function filterSchoolAttendanceDays(
  days: AttendanceDay[],
  range: DateRange | DateRange[],
  options?: AttendanceCountOptions,
): AttendanceDay[] {
  return days.filter(day => {
    if (!inRanges(day.date, range)) return false;
    if (options?.isOpenDay && !options.isOpenDay(day.date)) return false;
    return true;
  });
}

/** Days the student was checked in the range(s) on open school days, and how many of them they were present */
export function attendanceCount(
  days: AttendanceDay[],
  studentId: string,
  range: DateRange | DateRange[],
  options?: AttendanceCountOptions,
) {
  let checked = 0;
  let present = 0;
  for (const day of days) {
    if (!inRanges(day.date, range)) continue;
    if (options?.isOpenDay && !options.isOpenDay(day.date)) continue;
    const rec = day.records?.[studentId];
    if (!rec) continue;
    checked++;
    if ((rec.status || 'present') === 'present') present++;
  }
  return { checked, present };
}

/** Hours attended out of the subject's hours, scaled by the share of checked days present */
export function attendedHours(count: { checked: number; present: number }, subjectHours: number) {
  if (!count.checked) return null;
  return Math.round((count.present / count.checked) * subjectHours);
}

export const isUnderAttendance = (hours: number, subjectHours: number) => hours < subjectHours * MIN_ATTENDANCE_RATIO;

/** มส is set automatically only once this many days are checked, so one absence in the first week never fails a subject */
export const MIN_CHECKED_DAYS_FOR_MS = 20;

/** Attendance range a ปพ.5 sheet counts: ประถม grades the whole year, มัธยม one semester */
export function attendanceRangeFor(calendar: { id: string; date: string }[], yearly: boolean, term: 1 | 2, year = '69'): DateRange {
  if (!yearly) return termRange(calendar, term, year);
  return { from: termRange(calendar, 1, year).from, to: termRange(calendar, 2, year).to };
}

/**
 * Term ranges counted for ปพ.5 study time.
 * For ประถม (yearly), returns [term1, term2] separately so the October term break is excluded.
 */
export function attendanceRangesFor(calendar: { id: string; date: string }[], yearly: boolean, term: 1 | 2, year = '69'): DateRange[] {
  if (!yearly) return [termRange(calendar, term, year)];
  return [termRange(calendar, 1, year), termRange(calendar, 2, year)];
}

/**
 * The study-time update for one student and subject, or null when nothing changes.
 * Hours a teacher typed (attendedHoursManual) are never replaced unless `options.force` is true
 * (explicit manual sync button). มส follows attendance once MIN_CHECKED_DAYS_FOR_MS days are
 * checked; an earlier มส is lifted when attendance is enough; ร is never overwritten by มส.
 */
export function autoHoursPatch(
  current: { attendedHours?: number; attendedHoursManual?: boolean; grade?: string } | undefined,
  count: { checked: number; present: number },
  subjectHours: number,
  options?: { force?: boolean },
): { attendedHours: number; attendedHoursManual?: boolean; specialGrade?: 'มส' | null } | null {
  if (!options?.force && current?.attendedHoursManual) return null;
  const hours = attendedHours(count, subjectHours);
  if (hours === null) return null;
  const under = isUnderAttendance(hours, subjectHours);
  const grade = current?.grade;
  let specialGrade: 'มส' | null | undefined;
  if (under && count.checked >= MIN_CHECKED_DAYS_FOR_MS && grade !== 'มส' && grade !== 'ร') specialGrade = 'มส';
  if (!under && grade === 'มส') specialGrade = null;
  if (!options?.force && hours === current?.attendedHours && specialGrade === undefined) return null;
  const patch: { attendedHours: number; attendedHoursManual?: boolean; specialGrade?: 'มส' | null } = { attendedHours: hours };
  if (options?.force) patch.attendedHoursManual = false;
  if (specialGrade !== undefined) patch.specialGrade = specialGrade;
  return patch;
}
