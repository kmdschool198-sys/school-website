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
  const [holidays, setHolidays] = useState<Record<string, string>>(() => holidayDates(DEFAULT_ACTIVITIES));
  const [schoolDays, setSchoolDays] = useState<Record<string, SchoolDayOverride>>({});

  useEffect(() => {
    return onSnapshot(collection(db, 'activities'), snap => {
      const saved = snap.docs.map(d => clampActivitySpan({
        id: d.id,
        ...(d.data() as { isHoliday?: boolean; date?: string; endDate?: string; title?: string }),
      }));
      const ids = new Set(saved.map(a => a.id));
      setHolidays(holidayDates([...DEFAULT_ACTIVITIES.filter(a => !ids.has(a.id)), ...saved]));
    }, err => {
      console.error('useSchoolDays: failed to load activities', err);
      setHolidays(holidayDates(DEFAULT_ACTIVITIES));
    });
  }, []);

  useEffect(() => {
    return onSnapshot(collection(db, SCHOOL_CALENDAR_COLLECTION), snap => {
      const map: Record<string, SchoolDayOverride> = {};
      snap.forEach(d => { map[d.id] = { date: d.id, ...(d.data() as Omit<SchoolDayOverride, 'date'>) }; });
      setSchoolDays(map);
    }, err => {
      console.error('useSchoolDays: failed to load school_calendar', err);
    });
  }, []);

  return { holidays, schoolDays };
}
