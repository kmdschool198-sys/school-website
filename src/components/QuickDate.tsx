// Reusable date picker with quick "today / previous open school day / -7d" buttons
import { useMemo } from 'react';
import { Calendar } from 'lucide-react';
import { todayIso } from '../utils/dates';
import { useSchoolDays } from '../utils/useSchoolDays';
import { resolveSchoolDay } from '../data/schoolCalendar';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const shiftDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmtThai = (iso: string) => {
  if (!ISO_DATE_RE.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  if (!y || !m || !d || m < 1 || m > 12) return '';
  return `${d} ${months[m - 1]} ${y + 543}`;
};

export default function QuickDate({ value, onChange, max, label = 'วันที่', color = '#FF6A01' }: {
  value: string; onChange: (v: string) => void; max?: string; label?: string; color?: string;
}) {
  const { holidays, schoolDays } = useSchoolDays();
  const today = todayIso();
  const effectiveMax = max === undefined ? today : max;
  const minus7 = shiftDays(-7);

  // Step back up to 14 days from today to find the latest open school day (so Monday jumps to Friday)
  const prevSchoolDay = useMemo(() => {
    for (let i = 1; i <= 14; i++) {
      const candidate = shiftDays(-i);
      if (resolveSchoolDay(candidate, schoolDays, holidays).open) {
        return candidate;
      }
    }
    return shiftDays(-1);
  }, [schoolDays, holidays]);

  const isToday = value === today;
  const isPrevSchoolDay = value === prevSchoolDay;
  const prevShort = fmtThai(prevSchoolDay);

  return (
    <div>
      <label style={{ display: 'block', fontSize: '0.78rem', color: '#64748B', marginBottom: 4, fontWeight: 700 }}>
        <Calendar size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
        {label}
      </label>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <input
          type="date"
          value={value}
          max={effectiveMax || undefined}
          onChange={e => {
            if (e.target.value && ISO_DATE_RE.test(e.target.value)) {
              onChange(e.target.value);
            }
          }}
          style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #E2E8F0', fontSize: '0.9rem' }}
        />
        <button type="button" onClick={() => onChange(today)} style={pill(isToday, color)}>วันนี้</button>
        <button
          type="button"
          onClick={() => onChange(prevSchoolDay)}
          title={prevShort ? `วันเปิดเรียนก่อนหน้า (${prevShort})` : 'วันเรียนก่อนหน้า'}
          style={pill(isPrevSchoolDay, color)}
        >
          วันเรียนก่อนหน้า
        </button>
        <button type="button" onClick={() => onChange(minus7)} style={pill(value === minus7, color)}>−7 วัน</button>
      </div>
      <div style={{ fontSize: '0.72rem', color: '#94A3B8', marginTop: 4 }}>{fmtThai(value)}</div>
    </div>
  );
}

const pill = (active: boolean, color: string): React.CSSProperties => ({
  padding: '6px 12px', borderRadius: 999, border: 'none', cursor: 'pointer',
  background: active ? color : '#F1F5F9',
  color: active ? 'white' : '#475569',
  fontSize: '0.78rem', fontWeight: 800,
});
