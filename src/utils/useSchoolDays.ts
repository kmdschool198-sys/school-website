import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { SCHOOL_CALENDAR_COLLECTION, type SchoolDayOverride } from '../data/schoolCalendar';
import { DEFAULT_ACTIVITIES } from '../data/defaultActivities';
import { holidayDates } from './dates';

const MAX_SPAN_DAYS = 366;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function clampActivitySpan<T extends { date?: string; endDate?: string }>(entry: T): T {
  if (!entry.date || !ISO_RE.test(entry.date)) return { ...entry, date: undefined, endDate: undefined };
  if (!entry.endDate || !ISO_RE.test(entry.endDate) || entry.endDate <= entry.date) {
    return { ...entry, endDate: undefined };
  }
  const start = new Date(`${entry.date}T00:00:00`);
  const end = new Date(`${entry.endDate}T00:00:00`);
  const diffDays = Math.round((end.getTime() - start.getTime()) / 86400000);
  if (!Number.isFinite(diffDays) || diffDays <= 0) return { ...entry, endDate: undefined };
  if (diffDays > MAX_SPAN_DAYS) {
    const capped = new Date(start);
    capped.setDate(capped.getDate() + MAX_SPAN_DAYS);
    const pad = (n: number) => String(n).padStart(2, '0');
    return { ...entry, endDate: `${capped.getFullYear()}-${pad(capped.getMonth() + 1)}-${pad(capped.getDate())}` };
  }
  return entry;
}

/**
 * Holidays (activities with isHoliday) and open/close overrides (school_calendar), the two
 * inputs resolveSchoolDay() needs. Shared so every page and report agrees on which days count.
 */
export function useSchoolDays() {
  // the built-in calendar (term breaks, public holidays) counts until Firestore loads or overrides an entry
  const [activities, setActivities] = useState<Array<{ id: string; isHoliday?: boolean; date: string; endDate?: string; title?: string }>>(
    () => DEFAULT_ACTIVITIES.map(a => ({ id: a.id, isHoliday: a.isHoliday, date: a.date, endDate: a.endDate, title: a.title })),
  );
  const [holidays, setHolidays] = useState<Record<string, string>>(() => holidayDates(DEFAULT_ACTIVITIES));
  const [schoolDays, setSchoolDays] = useState<Record<string, SchoolDayOverride>>({});
  const [activitiesLoaded, setActivitiesLoaded] = useState(false);
  const [calendarLoaded, setCalendarLoaded] = useState(false);

  useEffect(() => {
    return onSnapshot(collection(db, 'activities'), snap => {
      const saved = snap.docs.map(d => clampActivitySpan({
        id: d.id,
        ...(d.data() as { isHoliday?: boolean; date?: string; endDate?: string; title?: string }),
      }));
      const ids = new Set(saved.map(a => a.id));
      const merged = [...DEFAULT_ACTIVITIES.filter(a => !ids.has(a.id)), ...saved];
      setActivities(
        merged.filter((a): a is { id: string; isHoliday?: boolean; date: string; endDate?: string; title?: string } => typeof a.date === 'string' && a.date.length > 0),
      );
      setHolidays(holidayDates(merged));
      setActivitiesLoaded(true);
    }, err => {
      console.error('useSchoolDays: failed to load activities', err);
      setActivities(DEFAULT_ACTIVITIES.map(a => ({ id: a.id, isHoliday: a.isHoliday, date: a.date, endDate: a.endDate, title: a.title })));
      setHolidays(holidayDates(DEFAULT_ACTIVITIES));
      setActivitiesLoaded(true);
    });
  }, []);

  useEffect(() => {
    return onSnapshot(collection(db, SCHOOL_CALENDAR_COLLECTION), snap => {
      const map: Record<string, SchoolDayOverride> = {};
      snap.forEach(d => { map[d.id] = { date: d.id, ...(d.data() as Omit<SchoolDayOverride, 'date'>) }; });
      setSchoolDays(map);
      setCalendarLoaded(true);
    }, err => {
      console.error('useSchoolDays: failed to load school_calendar', err);
      setCalendarLoaded(true);
    });
  }, []);

  return { activities, holidays, schoolDays, loaded: activitiesLoaded && calendarLoaded };
}
