// หน้ากำหนดวันเปิด-ปิดโรงเรียน
// ครูกดที่วันไหนก็ดูสถานะจริงและกำหนดเปิด/ปิดพร้อมหมายเหตุได้ ใช้ชุดข้อมูลเดียวกับทุกหน้าผ่าน useSchoolDays()
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteDoc, doc, setDoc } from 'firebase/firestore';
import { ChevronLeft, ChevronRight, LogOut, RotateCcw, CalendarDays, Save, CheckCircle2, Ban, X } from 'lucide-react';
import { db } from '../firebase';
import { useTeacherAuth } from '../utils/teacherAuth';
import TeacherLoginGate from '../components/TeacherLoginGate';
import AdminOnly from '../components/AdminOnly';
import { toast } from '../components/GlobalToast';
import {
  SCHOOL_CALENDAR_COLLECTION,
  resolveSchoolDay,
  type SchoolDayOverride,
} from '../data/schoolCalendar';
import { academicYearOfDate } from '../data/homeroom';
import { useSchoolDays } from '../utils/useSchoolDays';
import { todayIso } from '../utils/dates';

const COLOR = '#0EA5E9';
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const THAI_DAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

export default function SchoolCalendarPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) {
    return <TeacherLoginGate title="🗓️ ปฏิทินเปิด-ปิดโรงเรียน" subtitle="กำหนดวันเรียนชดเชยและวันปิดกรณีพิเศษ" />;
  }
  return <AdminOnly role={auth.role} title="ปฏิทินเปิด-ปิดโรงเรียน"><App userName={auth.name} onLogout={auth.logout} /></AdminOnly>;
}

function App({ userName, onLogout }: { userName: string; onLogout: () => void }) {
  const today = todayIso();
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const { holidays, schoolDays: overrides } = useSchoolDays();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [busy, setBusy] = useState('');
  const [overrideFilter, setOverrideFilter] = useState<'academicYear' | 'month' | 'all'>('academicYear');

  const [year, mon] = month.split('-').map(Number);
  const selectedAcademicYear = academicYearOfDate(`${month}-01`);
  const daysInMonth = new Date(year, mon, 0).getDate();
  const firstDow = new Date(year, mon - 1, 1).getDay();

  const allOverridesSorted = useMemo(
    () => Object.values(overrides).sort((a, b) => a.date.localeCompare(b.date)),
    [overrides],
  );
  const academicYearOverrides = useMemo(
    () => allOverridesSorted.filter(o => academicYearOfDate(o.date) === selectedAcademicYear),
    [allOverridesSorted, selectedAcademicYear],
  );
  const monthOverrides = useMemo(
    () => allOverridesSorted.filter(o => o.date.startsWith(month)),
    [allOverridesSorted, month],
  );
  const displayedOverrides = overrideFilter === 'month'
    ? monthOverrides
    : overrideFilter === 'all'
      ? allOverridesSorted
      : academicYearOverrides;

  const stats = useMemo(() => {
    let open = 0, closed = 0, special = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${month}-${String(d).padStart(2, '0')}`;
      const r = resolveSchoolDay(date, overrides, holidays);
      if (r.open) open++; else closed++;
      if (r.reason === 'override') special++;
    }
    return { open, closed, special };
  }, [month, overrides, holidays, daysInMonth]);

  const selectDate = (date: string) => {
    setSelectedDate(date);
    const existing = overrides[date];
    if (existing) {
      setNoteDraft(existing.note || '');
    } else {
      const base = resolveSchoolDay(date, {}, holidays);
      setNoteDraft(base.open ? 'ปิดเรียนกรณีพิเศษ' : 'เปิดเรียนชดเชย / กรณีพิเศษ');
    }
  };

  const saveOverride = async (date: string, open: boolean, rawNote?: string) => {
    const base = resolveSchoolDay(date, {}, holidays);
    setBusy(date);
    try {
      // ถ้าสถานะตรงกับค่าปกติ และไม่ได้ตั้งหมายเหตุพิเศษ ให้ลบ override ออกเพื่อคืนค่าปกติ
      const trimmedNote = (rawNote ?? noteDraft).trim();
      if (open === base.open && !overrides[date]) {
        toast.info(`${thaiDate(date)} มีสถานะ${open ? 'เปิดเรียน' : 'ปิดเรียน'}ตามปกติอยู่แล้ว`);
        return;
      }
      const payload: Omit<SchoolDayOverride, 'date'> = {
        open,
        note: trimmedNote || (open ? 'เปิดเรียนชดเชย / กรณีพิเศษ' : 'ปิดเรียนกรณีพิเศษ'),
        teacherName: userName,
        updatedAt: Date.now(),
      };
      await setDoc(doc(db, SCHOOL_CALENDAR_COLLECTION, date), payload);
      setNoteDraft(payload.note || '');
      toast.success(`${thaiDate(date)} → ${open ? 'เปิดเรียน (ชดเชย/พิเศษ)' : 'ปิดเรียน (วันหยุด)'}`);
    } catch (error: unknown) {
      toast.error('บันทึกไม่สำเร็จ: ' + errMsg(error));
    } finally {
      setBusy('');
    }
  };

  const resetToDefault = async (date: string) => {
    if (!overrides[date]) return;
    setBusy(date);
    try {
      await deleteDoc(doc(db, SCHOOL_CALENDAR_COLLECTION, date));
      const base = resolveSchoolDay(date, {}, holidays);
      setNoteDraft(base.open ? 'ปิดเรียนกรณีพิเศษ' : 'เปิดเรียนชดเชย / กรณีพิเศษ');
      toast.info(`คืนค่า ${thaiDate(date)} เป็นค่าปกติ (${base.open ? 'เปิดเรียน' : `ปิดเรียน: ${base.label}`}) แล้ว`);
    } catch (error: unknown) {
      toast.error('คืนค่าไม่สำเร็จ: ' + errMsg(error));
    } finally {
      setBusy('');
    }
  };

  const shiftMonth = (delta: number) => {
    const d = new Date(year, mon - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    setSelectedDate(null);
  };

  const selectedResolved = selectedDate ? resolveSchoolDay(selectedDate, overrides, holidays) : null;
  const selectedDefault = selectedDate ? resolveSchoolDay(selectedDate, {}, holidays) : null;
  const selectedOverride = selectedDate ? overrides[selectedDate] : undefined;

  return (
    <div style={{ minHeight: '100vh', background: '#F0F9FF' }}>
      <header style={{ background: `linear-gradient(135deg,${COLOR},#38BDF8)`, color: 'white', padding: '1.2rem 1.25rem' }}>
        <div style={{ maxWidth: 1000, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/teacher-hub" style={lnk}><ChevronLeft size={16} />Hub</Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '1.3rem', fontWeight: 900 }}>🗓️ ปฏิทินเปิด-ปิดโรงเรียน</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>ระบบเช็คชื่อ โฮมรูม ปฏิทิน และแบบฟอร์มทุกใบใช้ปฏิทินนี้ร่วมกัน · {userName}</div>
          </div>
          <button onClick={onLogout} style={btnGhost}><LogOut size={12} />ออก</button>
        </div>
      </header>

      <main style={{ maxWidth: 1000, margin: '0 auto', padding: '1.25rem' }}>
        <div style={{
          background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 12,
          padding: '12px 16px', marginBottom: 16, color: '#1E40AF', fontSize: '0.86rem', lineHeight: 1.7,
        }}>
          <b>คลิกเลือกวันที่บนปฏิทิน</b> เพื่อดูสถานะเปิด/ปิดเรียน ตั้งเป็นวันหยุดหรือวันเปิดเรียนชดเชย และใส่หมายเหตุได้<br />
          ปฏิทินนี้รวม<b>วันหยุดนักขัตฤกษ์ ปิดภาคเรียน (หลายวัน)</b> จากปฏิทินกิจกรรม และ<b>วันที่กำหนดเอง</b>ครบถ้วน — เมื่อตั้งเป็นวันหยุด ระบบเช็คชื่อและโฮมรูมจะปิดไม่ให้เช็คชื่อทันที
        </div>

        {/* Selected day editor panel */}
        {selectedDate && selectedResolved && selectedDefault && (
          <div style={{
            background: 'white',
            borderRadius: 14,
            padding: '1.1rem',
            marginBottom: 14,
            border: selectedResolved.open ? '2px solid #10B981' : '2px solid #EF4444',
            boxShadow: '0 6px 20px rgba(15,23,42,0.08)',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
              <div style={{ fontWeight: 900, fontSize: '1.05rem', color: '#0F172A' }}>
                📅 {thaiDate(selectedDate)}
              </div>
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: 5,
                padding: '4px 12px', borderRadius: 999, fontWeight: 800, fontSize: '0.8rem',
                background: selectedResolved.open ? '#DCFCE7' : '#FEE2E2',
                color: selectedResolved.open ? '#166534' : '#991B1B',
                border: `1px solid ${selectedResolved.open ? '#86EFAC' : '#FCA5A5'}`,
              }}>
                {selectedResolved.open ? <CheckCircle2 size={14} /> : <Ban size={14} />}
                {selectedResolved.open ? 'เปิดเรียน' : 'ปิดเรียน (วันหยุด)'}
              </span>
              {selectedOverride && (
                <span style={{
                  padding: '3px 10px', borderRadius: 999, fontSize: '0.72rem', fontWeight: 800,
                  background: '#DBEAFE', color: '#1E40AF',
                }}>
                  กำหนดเอง
                </span>
              )}
              <button
                onClick={() => setSelectedDate(null)}
                aria-label="ปิดแผงแก้ไข"
                style={{
                  marginLeft: 'auto', border: '1px solid #E2E8F0', background: '#F8FAFC',
                  borderRadius: 8, width: 32, height: 32, cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#64748B',
                }}
              >
                <X size={16} />
              </button>
            </div>

            <div style={{ fontSize: '0.82rem', color: '#475569', marginBottom: 12, lineHeight: 1.6 }}>
              <div><b>สถานะปัจจุบัน:</b> {selectedResolved.open ? 'เปิดเรียน' : 'ปิดเรียน'} ({selectedResolved.label})</div>
              <div>
                <b>ค่าปกติตามปฏิทิน:</b>{' '}
                {selectedDefault.open
                  ? 'เปิดเรียน (วันเรียนปกติ จันทร์-ศุกร์)'
                  : `ปิดเรียน (${selectedDefault.label})`}
              </div>
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 800, color: '#475569', marginBottom: 4 }}>
                หมายเหตุ (แสดงบนหน้าเช็คชื่อและปฏิทิน)
              </label>
              <input
                value={noteDraft}
                onChange={e => setNoteDraft(e.target.value)}
                placeholder={selectedResolved.open ? 'เช่น ปิดเรียนกรณีพิเศษ / สลับวันหยุด' : 'เช่น เปิดเรียนชดเชยวันหยุด'}
                style={{
                  width: '100%', padding: '9px 12px', borderRadius: 9,
                  border: '1px solid #CBD5E1', fontSize: '0.88rem',
                }}
              />
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {/* Primary action switches open <-> closed cleanly */}
              {selectedResolved.open ? (
                selectedOverride && !selectedDefault.open ? (
                  <>
                    <button
                      onClick={() => resetToDefault(selectedDate)}
                      disabled={busy === selectedDate}
                      style={{ ...actionBtn, background: '#EF4444', color: 'white' }}
                    >
                      <RotateCcw size={14} /> คืนค่าปกติเป็นปิดเรียน ({selectedDefault.label})
                    </button>
                    <button
                      onClick={() => saveOverride(selectedDate, true, noteDraft)}
                      disabled={busy === selectedDate}
                      style={{ ...actionBtn, background: '#2563EB', color: 'white' }}
                    >
                      <Save size={14} /> บันทึกหมายเหตุวันเปิดชดเชย
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => saveOverride(selectedDate, false, noteDraft)}
                    disabled={busy === selectedDate}
                    style={{ ...actionBtn, background: '#DC2626', color: 'white' }}
                  >
                    <Ban size={14} /> ตั้งเป็นปิดเรียน (วันหยุด)
                  </button>
                )
              ) : (
                <>
                  {selectedOverride && selectedDefault.open ? (
                    <>
                      <button
                        onClick={() => resetToDefault(selectedDate)}
                        disabled={busy === selectedDate}
                        style={{ ...actionBtn, background: '#059669', color: 'white' }}
                      >
                        <RotateCcw size={14} /> คืนค่าปกติ (เปิดเรียน)
                      </button>
                      <button
                        onClick={() => saveOverride(selectedDate, false, noteDraft)}
                        disabled={busy === selectedDate}
                        style={{ ...actionBtn, background: '#0F172A', color: 'white' }}
                      >
                        <Save size={14} /> บันทึกหมายเหตุวันหยุด
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => saveOverride(selectedDate, true, noteDraft)}
                        disabled={busy === selectedDate}
                        style={{ ...actionBtn, background: '#2563EB', color: 'white' }}
                      >
                        <CheckCircle2 size={14} /> เปิดเรียนชดเชย / กรณีพิเศษ (เปลี่ยนจากวันหยุดเป็นเปิดเรียน)
                      </button>
                      {selectedOverride && (
                        <button
                          onClick={() => resetToDefault(selectedDate)}
                          disabled={busy === selectedDate}
                          style={{ ...actionBtn, background: '#F1F5F9', color: '#334155', border: '1px solid #CBD5E1' }}
                        >
                          <RotateCcw size={14} /> คืนค่าปกติ ({selectedDefault.label})
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        <div style={{ background: 'white', borderRadius: 14, padding: '1.1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => shiftMonth(-1)} style={navBtn} aria-label="เดือนก่อนหน้า"><ChevronLeft size={16} /></button>
            <div style={{ fontWeight: 900, fontSize: '1.1rem', minWidth: 180, textAlign: 'center' }}>
              {THAI_MONTHS[mon - 1]} {year + 543}
            </div>
            <button type="button" onClick={() => shiftMonth(1)} style={navBtn} aria-label="เดือนถัดไป"><ChevronRight size={16} /></button>
            {month !== thisMonth && (
              <button
                type="button"
                onClick={() => { setMonth(thisMonth); setSelectedDate(null); }}
                style={{
                  border: `1px solid ${COLOR}`, background: '#E0F2FE', color: '#0369A1',
                  borderRadius: 9, padding: '6px 12px', fontWeight: 800, fontSize: '0.8rem', cursor: 'pointer',
                }}
              >
                กลับเดือนนี้
              </button>
            )}
            <div style={{ flex: 1 }} />
            <div style={{ fontSize: '0.82rem', color: '#475569' }}>
              เปิดเรียน <b style={{ color: '#059669' }}>{stats.open}</b> วัน ·
              ปิด <b style={{ color: '#DC2626' }}>{stats.closed}</b> วัน
              {stats.special > 0 && <> · กำหนดเอง <b style={{ color: '#1D4ED8' }}>{stats.special}</b></>}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 6, marginBottom: 6 }}>
            {THAI_DAYS.map(d => (
              <div key={d} style={{ textAlign: 'center', fontWeight: 800, fontSize: '0.78rem', color: '#64748B', padding: '4px 0' }}>{d}</div>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,1fr)', gap: 6 }}>
            {Array.from({ length: firstDow }).map((_, i) => <div key={`pad${i}`} />)}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const day = i + 1;
              const date = `${month}-${String(day).padStart(2, '0')}`;
              const r = resolveSchoolDay(date, overrides, holidays);
              const isOverride = r.reason === 'override';
              const isSelected = selectedDate === date;
              const isToday = date === today;

              let bg = 'white', fg = '#0F172A', border = '1px solid #E2E8F0';
              if (isOverride && r.open) { bg = '#DBEAFE'; fg = '#1E40AF'; border = '2px solid #3B82F6'; }
              else if (isOverride && !r.open) { bg = '#FEE2E2'; fg = '#991B1B'; border = '2px solid #EF4444'; }
              else if (r.reason === 'holiday') { bg = '#FED7AA'; fg = '#7C2D12'; border = '1px solid #FDBA74'; }
              else if (r.reason === 'weekend') { bg = '#FEF2F2'; fg = '#FCA5A5'; }

              if (isSelected) border = `3px solid ${COLOR}`;

              return (
                <button
                  key={date}
                  onClick={() => selectDate(date)}
                  disabled={busy === date}
                  title={`${thaiDate(date)} — ${r.open ? 'เปิดเรียน' : 'ปิดเรียน (วันหยุด)'}: ${r.label}`}
                  style={{
                    aspectRatio: '1', borderRadius: 10, border, background: bg, color: fg,
                    cursor: 'pointer', fontWeight: 800, fontSize: '0.9rem',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    gap: 2, padding: 2, opacity: busy === date ? 0.5 : 1,
                    boxShadow: isToday ? 'inset 0 0 0 2px #0284C7' : undefined,
                  }}
                >
                  <span>{day}</span>
                  {isOverride && (
                    <span style={{
                      fontSize: '0.56rem', fontWeight: 800, lineHeight: 1.1,
                      padding: '1px 4px', borderRadius: 4,
                      background: r.open ? '#2563EB' : '#DC2626', color: 'white',
                    }}>
                      {r.open ? 'เปิดชดเชย' : 'ปิดเรียน'}
                    </span>
                  )}
                  {r.reason === 'holiday' && (
                    <span style={{ fontSize: '0.55rem', fontWeight: 800, lineHeight: 1.1, opacity: 0.9 }}>วันหยุด</span>
                  )}
                  {r.reason === 'normal' && (
                    <span style={{ fontSize: '0.52rem', fontWeight: 700, lineHeight: 1, color: '#059669' }}>เปิดเรียน</span>
                  )}
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 16, fontSize: '0.78rem', color: '#475569' }}>
            <Legend bg="white" border="1px solid #E2E8F0" text="เปิดเรียน (ปกติ)" />
            <Legend bg="#FEF2F2" text="ปิดเรียน (เสาร์-อาทิตย์)" />
            <Legend bg="#FED7AA" border="1px solid #FDBA74" text="ปิดเรียน (วันหยุด/ปิดภาคเรียน)" />
            <Legend bg="#DBEAFE" border="2px solid #3B82F6" text="เปิดเรียนกรณีพิเศษ/ชดเชย" />
            <Legend bg="#FEE2E2" border="2px solid #EF4444" text="ปิดเรียนกรณีพิเศษ (วันหยุด)" />
          </div>
        </div>

        {allOverridesSorted.length > 0 && (
          <div style={{ background: 'white', borderRadius: 14, padding: '1.1rem', marginTop: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
              <div style={{ fontWeight: 900, display: 'flex', alignItems: 'center', gap: 8 }}>
                <CalendarDays size={16} color={COLOR} />
                วันที่กำหนดเอง
                {overrideFilter === 'academicYear'
                  ? ` (ปีการศึกษา ${selectedAcademicYear})`
                  : overrideFilter === 'month'
                    ? ` (${THAI_MONTHS[mon - 1]} ${year + 543})`
                    : ' (ทั้งหมด)'}
              </div>
              <div style={{ marginLeft: 'auto', display: 'inline-flex', background: '#F1F5F9', borderRadius: 999, padding: 3, gap: 2, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => setOverrideFilter('academicYear')}
                  style={filterPill(overrideFilter === 'academicYear')}
                >
                  ทั้งปีการศึกษา {selectedAcademicYear} ({academicYearOverrides.length})
                </button>
                <button
                  type="button"
                  onClick={() => setOverrideFilter('month')}
                  style={filterPill(overrideFilter === 'month')}
                >
                  เดือนนี้ ({monthOverrides.length})
                </button>
                {allOverridesSorted.length > academicYearOverrides.length && (
                  <button
                    type="button"
                    onClick={() => setOverrideFilter('all')}
                    style={filterPill(overrideFilter === 'all')}
                  >
                    ทั้งหมด ({allOverridesSorted.length})
                  </button>
                )}
              </div>
            </div>
            {displayedOverrides.length === 0 ? (
              <div style={{ padding: '0.8rem', textAlign: 'center', color: '#94A3B8', fontSize: '0.84rem' }}>
                ไม่มีวันที่กำหนดเองในช่วงที่เลือก
              </div>
            ) : (
              displayedOverrides.map(o => (
                <div key={o.date} style={{
                  display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px', flexWrap: 'wrap',
                  borderRadius: 9, background: o.open ? '#EFF6FF' : '#FEF2F2', marginBottom: 6,
                  border: o.date.startsWith(month) ? `1px solid ${o.open ? '#93C5FD' : '#FCA5A5'}` : '1px solid transparent',
                }}>
                  <span style={{ fontWeight: 800, minWidth: 120 }}>{thaiDate(o.date)}</span>
                  <span style={{
                    padding: '2px 10px', borderRadius: 999, fontSize: '0.72rem', fontWeight: 800,
                    background: o.open ? '#2563EB' : '#DC2626', color: 'white',
                  }}>
                    {o.open ? 'เปิดเรียน' : 'ปิดเรียน (วันหยุด)'}
                  </span>
                  <span style={{ flex: 1, fontSize: '0.82rem', color: '#475569', minWidth: 140 }}>{o.note}</span>
                  <button type="button" onClick={() => { setMonth(o.date.slice(0, 7)); selectDate(o.date); }} style={{
                    border: '1px solid #CBD5E1', background: 'white', borderRadius: 7, padding: '4px 9px',
                    cursor: 'pointer', color: '#334155', fontSize: '0.76rem', fontWeight: 700,
                  }}>
                    แก้ไข
                  </button>
                  <button type="button" onClick={() => resetToDefault(o.date)} disabled={busy === o.date} style={{
                    border: 'none', background: 'transparent', cursor: 'pointer',
                    color: '#64748B', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.78rem',
                  }}>
                    <RotateCcw size={13} />คืนค่า
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function Legend({ bg, border, text }: { bg: string; border?: string; text: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span style={{ width: 16, height: 16, borderRadius: 5, background: bg, border: border || '1px solid #E2E8F0' }} />
      {text}
    </span>
  );
}

function thaiDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${d} ${months[m - 1]} ${y + 543}`;
}

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const btnGhost: React.CSSProperties = { background: 'rgba(255,255,255,0.2)', color: 'white', border: '1px solid rgba(255,255,255,0.4)', padding: '6px 12px', borderRadius: 8, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 };
const navBtn: React.CSSProperties = { width: 34, height: 34, borderRadius: 9, border: '1px solid #E2E8F0', background: 'white', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' };
const actionBtn: React.CSSProperties = { border: 'none', borderRadius: 9, padding: '8px 14px', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
const filterPill = (active: boolean): React.CSSProperties => ({
  border: 'none', borderRadius: 999, padding: '5px 11px', fontSize: '0.76rem', fontWeight: 800, cursor: 'pointer',
  background: active ? COLOR : 'transparent',
  color: active ? 'white' : '#475569',
});
