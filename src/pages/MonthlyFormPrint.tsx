// Print-friendly monthly form (official school form layout)
// Supports types: attendance / milk / brush / lunch / duty — all derived from attendance collection
import { useState, useEffect, useMemo } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { useSchoolRoster } from '../utils/useSchoolRoster';
import { useSchoolDays } from '../utils/useSchoolDays';
import { useStaffScope } from '../utils/staffScope';
import { ChevronLeft, Printer, Download } from 'lucide-react';
import { useTeacherAuth, type Role } from '../utils/teacherAuth';
import TeacherLoginGate from '../components/TeacherLoginGate';
import { toast } from '../components/GlobalToast';
import { downloadCsvReport, makeSectionedReportRows, monthLabel, yearLabel } from '../utils/csvReport';
import { SCHOOL_NAME } from '../config/siteLinks';
import { OfficialDocument, OfficialHeader, SignatureBlock, WordExportButton } from '../components/print/Official';
import { DIRECTOR_SIGNER, officialTh, officialTd, officialTdLeft, SHADE } from '../components/print/officialStyles';
import { resolveSchoolDay } from '../data/schoolCalendar';

interface AttDoc {
  classId: string;
  date: string;
  records: Record<string, { status?: string; noMilk?: boolean; noBrush?: boolean; noLunch?: boolean; noDuty?: boolean }>;
}

export type FormType = 'attendance' | 'milk' | 'brush' | 'lunch' | 'duty';
type CsvPeriod = 'month' | 'year';
type CsvScope = 'class' | 'all';
// eslint-disable-next-line react-refresh/only-export-components
export const FORM_INFO: Record<FormType, { title: string; shortLabel: string; icon: string; mark: string; missMark: string; legendDesc: string }> = {
  attendance: { title: 'แบบบันทึกการเข้าเรียน', shortLabel: 'มาเรียน', icon: '📋', mark: '✓', missMark: '✗', legendDesc: '✓ = มา · ✗ = ขาด · ล = ลา · / = วันหยุด' },
  milk: { title: 'แบบบันทึกการดื่มนมโรงเรียน', shortLabel: 'ดื่มนม', icon: '🥛', mark: '✓', missMark: '−', legendDesc: '✓ = ดื่มนม · − = ไม่ได้รับ (ขาดเรียน/ลา/งด) · / = วันหยุด' },
  brush: { title: 'แบบบันทึกการแปรงฟันหลังอาหารกลางวัน', shortLabel: 'แปรงฟัน', icon: '🦷', mark: '✓', missMark: '✗', legendDesc: '✓ = แปรงฟัน · ✗ = ไม่ได้แปรง (ขาดเรียน/ลา/งด) · / = วันหยุด' },
  lunch: { title: 'แบบบันทึกการรับประทานอาหารกลางวัน', shortLabel: 'อาหารกลางวัน', icon: '🍱', mark: '✓', missMark: '−', legendDesc: '✓ = รับประทานอาหารกลางวัน · − = ไม่ได้รับ (ขาดเรียน/ลา/งด) · / = วันหยุด' },
  duty: { title: 'แบบบันทึกการปฏิบัติเวรทำความสะอาดประจำวัน', shortLabel: 'เวร', icon: '🧹', mark: '✓', missMark: '✗', legendDesc: '✓ = ปฏิบัติเวรทำความสะอาด · ✗ = ไม่ได้ทำเวร (ขาดเรียน/ลา/งด) · / = วันหยุด' },
};
const FORM_ORDER: FormType[] = ['attendance', 'milk', 'brush', 'lunch', 'duty'];

const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const MONTH_RE = /^\d{4}-\d{2}$/;
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function MonthlyFormPrintPage() {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title="🖨️ พิมพ์ฟอร์มรายเดือน" />;
  return <App role={auth.role} userName={auth.name} />;
}

function App({ role, userName }: { role: Role; userName: string }) {
  const { type = 'attendance' } = useParams<{ type: FormType }>();
  const [searchParams] = useSearchParams();
  const formType: FormType = (
    type === 'milk' || type === 'brush' || type === 'attendance' || type === 'lunch' || type === 'duty'
  ) ? type : 'attendance';
  const info = FORM_INFO[formType];

  const paramClassId = searchParams.get('classId') || '';
  const paramMonth = searchParams.get('month') || '';

  const { classes: allRosterClasses } = useSchoolRoster();
  const staffScope = useStaffScope({ role, name: userName, authed: true }, allRosterClasses);
  const myClasses = useMemo(
    () => allRosterClasses.filter(c => staffScope.canManageClass(c)),
    [allRosterClasses, staffScope],
  );
  // PDPA scope: for attendance form non-admins only see their homeroom classes;
  // for program tallies (milk/brush/lunch/duty) non-admins default to their homeroom class but can switch
  const availableClasses = useMemo(
    () => (formType === 'attendance' && !staffScope.isAdmin ? myClasses : allRosterClasses),
    [formType, staffScope.isAdmin, myClasses, allRosterClasses],
  );

  const [classId, setClassId] = useState('');
  const [month, setMonth] = useState(() => (MONTH_RE.test(paramMonth) ? paramMonth : thisMonth()));
  const [csvPeriod, setCsvPeriod] = useState<CsvPeriod>('month');
  const [csvScope, setCsvScope] = useState<CsvScope>('class');
  const [docs, setDocs] = useState<AttDoc[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { holidays, schoolDays } = useSchoolDays();

  // Sync classId whenever roster loads, formType changes, or classId becomes stale
  useEffect(() => {
    if (availableClasses.length === 0) return;
    if (classId && availableClasses.some(c => c.id === classId)) return;
    if (paramClassId && availableClasses.some(c => c.id === paramClassId)) {
      setClassId(paramClassId);
    } else if (myClasses.length > 0 && availableClasses.some(c => c.id === myClasses[0].id)) {
      setClassId(myClasses[0].id);
    } else {
      setClassId(availableClasses[0].id);
    }
  }, [availableClasses, myClasses, classId, paramClassId]);

  useEffect(() => {
    if (!classId) return;
    let active = true;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const snap = await getDocs(query(collection(db, 'attendance'), where('classId', '==', classId)));
        if (!active) return;
        const arr: AttDoc[] = [];
        snap.forEach(d => arr.push(d.data() as AttDoc));
        setDocs(arr);
      } catch (e: unknown) {
        if (!active) return;
        console.error('[MonthlyFormPrint] failed to load attendance:', e);
        setLoadError('โหลดข้อมูลการเช็คชื่อไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
        setDocs([]);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [classId]);

  const current = availableClasses.find(c => c.id === classId);
  const students = current?.students || [];

  // Build daily map for the month
  const [yearStr, monStr] = month.split('-');
  const year = Number(yearStr);
  const monthNum = Number(monStr);
  const daysInMonth = new Date(year, monthNum, 0).getDate();
  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);

  // For each student × day → status
  const didTarget = (rec: { status?: string; noMilk?: boolean; noBrush?: boolean; noLunch?: boolean; noDuty?: boolean }) => {
    if (rec.status !== 'present') return false;
    if (formType === 'milk') return !rec.noMilk;
    if (formType === 'brush') return !rec.noBrush;
    if (formType === 'lunch') return !rec.noLunch;
    if (formType === 'duty') return !rec.noDuty;
    return true;
  };

  const statusFor = (studentId: string, day: number): string => {
    const dateStr = `${yearStr}-${monStr}-${String(day).padStart(2, '0')}`;
    // Closed holidays / weekends ALWAYS display '/' regardless of any stray attendance record
    if (!resolveSchoolDay(dateStr, schoolDays, holidays).open) return '/';
    const docItem = docs.find(d => d.date === dateStr);
    if (!docItem) return '';
    const rec = docItem.records?.[studentId];
    if (!rec || !rec.status) return '';
    if (rec.status === 'present') return didTarget(rec) ? info.mark : info.missMark;
    if (rec.status === 'absent') return info.missMark;
    if (rec.status === 'leave') return formType === 'attendance' ? 'ล' : info.missMark;
    return '';
  };

  // Summary per student for the month (only open school days count)
  const summaryFor = (studentId: string) => {
    let present = 0, absent = 0, leave = 0, totalDays = 0;
    days.forEach(d => {
      const dateStr = `${yearStr}-${monStr}-${String(d).padStart(2, '0')}`;
      if (!resolveSchoolDay(dateStr, schoolDays, holidays).open) return;
      const docItem = docs.find(x => x.date === dateStr);
      if (!docItem) return;
      const rec = docItem.records?.[studentId];
      if (!rec || !rec.status) return;
      totalDays++;
      if (didTarget(rec)) present++;
      else if (rec.status === 'absent') absent++;
      else if (rec.status === 'leave') leave++;
    });
    return { present, absent, leave, totalDays };
  };

  const loadDocsForCsv = async () => {
    const start = csvPeriod === 'month' ? `${month}-01` : `${yearStr}-01-01`;
    const end = csvPeriod === 'month' ? `${month}-31` : `${yearStr}-12-31`;
    const snap = await getDocs(query(collection(db, 'attendance'), where('date', '>=', start), where('date', '<=', end)));
    const arr: AttDoc[] = [];
    snap.forEach(d => arr.push(d.data() as AttDoc));
    return arr;
  };

  const exportCsv = async () => {
    if (!current) return;
    try {
      const docsForCsv = csvScope === 'all'
        ? await loadDocsForCsv()
        : docs;
      const targetClasses = csvScope === 'all' ? availableClasses : [current];

      const statusForDocs = (sourceDocs: AttDoc[], studentId: string, day: number): string => {
        const dateStr = `${yearStr}-${monStr}-${String(day).padStart(2, '0')}`;
        if (!resolveSchoolDay(dateStr, schoolDays, holidays).open) return '/';
        const docItem = sourceDocs.find(d => d.date === dateStr);
        if (!docItem) return '';
        const rec = docItem.records?.[studentId];
        if (!rec || !rec.status) return '';
        if (rec.status === 'present') return didTarget(rec) ? info.mark : info.missMark;
        if (rec.status === 'absent') return info.missMark;
        if (rec.status === 'leave') return formType === 'attendance' ? 'ล' : info.missMark;
        return '';
      };

      const summaryForDocs = (sourceDocs: AttDoc[], studentId: string) => {
        let present = 0, totalDays = 0;
        days.forEach(d => {
          const dateStr = `${yearStr}-${monStr}-${String(d).padStart(2, '0')}`;
          if (!resolveSchoolDay(dateStr, schoolDays, holidays).open) return;
          const docItem = sourceDocs.find(x => x.date === dateStr);
          const rec = docItem?.records?.[studentId];
          if (!rec || !rec.status) return;
          totalDays++;
          if (didTarget(rec)) present++;
        });
        return { present, totalDays };
      };

      const sections = targetClasses.map(classItem => {
        const classDocs = docsForCsv.filter(docItem => docItem.classId === classItem.id);
        const rows = csvPeriod === 'month'
          ? classItem.students.map((s, i) => {
            const row = [String(i + 1), s.code || '', s.name];
            days.forEach(d => row.push(statusForDocs(classDocs, s.id, d) || '-'));
            const sum = summaryForDocs(classDocs, s.id);
            row.push(formType === 'attendance' ? `${sum.present}/${sum.totalDays}` : `${sum.present} ครั้ง`);
            return row;
          })
          : classItem.students.map((s, i) => {
            const row = [String(i + 1), s.code || '', s.name];
            let yearPresent = 0;
            let yearTotal = 0;
            THAI_MONTHS.forEach((_, idx) => {
              const prefix = `${yearStr}-${String(idx + 1).padStart(2, '0')}`;
              let monthPresent = 0;
              let monthTotal = 0;
              classDocs
                .filter(d => d.date.startsWith(prefix) && resolveSchoolDay(d.date, schoolDays, holidays).open)
                .forEach(docItem => {
                  const rec = docItem.records?.[s.id];
                  if (!rec || !rec.status) return;
                  monthTotal++;
                  if (didTarget(rec)) monthPresent++;
                });
              yearPresent += monthPresent;
              yearTotal += monthTotal;
              row.push(monthTotal ? `${monthPresent}/${monthTotal}` : '-');
            });
            row.push(formType === 'attendance' ? `${yearPresent}/${yearTotal}` : `${yearPresent} ครั้ง`);
            return row;
          });

        return {
          title: `ชั้น ${classItem.label}`,
          headers: csvPeriod === 'month'
            ? ['ที่', 'รหัส', 'ชื่อ-สกุล', ...days.map(String), 'สรุปผล']
            : ['ที่', 'รหัส', 'ชื่อ-สกุล', ...THAI_MONTHS.map(m => `${m} (ได้/ทั้งหมด)`), 'สรุปผล'],
          rows: rows.length ? rows : [['-', '-', 'ยังไม่มีรายชื่อนักเรียน']],
        };
      });

      const reportRows = makeSectionedReportRows({
        title: `${info.title} ${SCHOOL_NAME}`,
        subtitle: csvPeriod === 'month' ? `รายเดือน ${monthLabel(month)}` : `รายปี ${yearLabel(yearStr)}`,
        meta: [['ขอบเขต', csvScope === 'all' ? (availableClasses.length === allRosterClasses.length ? 'ทุกชั้น' : 'ห้องประจำชั้นทั้งหมด') : `ชั้น ${current.label}`], ['วันที่สร้างไฟล์', new Date().toLocaleString('th-TH')]],
        sections,
        footerRows: [['คำอธิบาย', csvPeriod === 'month' ? info.legendDesc : 'ช่องรายปีแสดงจำนวนที่ทำได้/จำนวนวันที่มีข้อมูล (ไม่รวมวันหยุด)']],
      });
      downloadCsvReport(`รายงาน_${info.title}_${csvScope === 'all' ? 'ทุกชั้น' : current.label}_${csvPeriod === 'month' ? `รายเดือน_${month}` : `รายปี_${yearStr}`}`, reportRows);
    } catch (e: unknown) {
      toast.error('ส่งออก CSV ไม่สำเร็จ: ' + errMsg(e));
    }
  };

  const switcherQuery = useMemo(() => {
    const params = new URLSearchParams({ month });
    if (classId) params.set('classId', classId);
    return params.toString();
  }, [classId, month]);

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      {/* No-print toolbar */}
      <header className="no-print" style={{ background: 'linear-gradient(135deg,#FF6A01,#FB923C)', color: 'white', padding: '1rem 1.25rem' }}>
        <div style={{ maxWidth: 1400, margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Link to="/teacher-hub" style={lnk}><ChevronLeft size={16} />Hub</Link>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontSize: '1.2rem', fontWeight: 900 }}>🖨️ {info.title} (รายเดือน)</div>
              <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>พิมพ์ตามแบบฟอร์มราชการ A4 แนวนอน</div>
            </div>
            {availableClasses.length > 0 && (
              <>
                <select value={classId} onChange={e => setClassId(e.target.value)} style={inp}>
                  {availableClasses.map(c => <option key={c.id} value={c.id}>{c.label} ({c.students.length} คน)</option>)}
                </select>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
                  <input
                    type="month"
                    value={month}
                    onChange={e => { if (MONTH_RE.test(e.target.value)) setMonth(e.target.value); }}
                    style={inp}
                  />
                  <span style={{ fontSize: '0.72rem', opacity: 0.95, fontWeight: 700, color: '#FCD34D' }}>
                    📅 {THAI_MONTHS[monthNum - 1]} พ.ศ.{year + 543}
                  </span>
                </div>
                <select value={csvPeriod} onChange={e => setCsvPeriod(e.target.value as CsvPeriod)} style={inp}>
                  <option value="month">CSV รายเดือน</option>
                  <option value="year">CSV รายปี</option>
                </select>
                <select value={csvScope} onChange={e => setCsvScope(e.target.value as CsvScope)} style={inp}>
                  <option value="class">CSV ห้องนี้</option>
                  {availableClasses.length > 1 && <option value="all">CSV ทุกชั้น</option>}
                </select>
                <button type="button" onClick={exportCsv} disabled={loading} style={btnCsv}>
                  <Download size={16} /> โหลด CSV
                </button>
                <WordExportButton
                  fileName={`${info.title}_${current?.label || ''}_${month}`}
                  landscape
                  style={{ background: 'white', color: '#1D4ED8', padding: '8px 14px', fontSize: '0.88rem' }}
                />
                <button type="button" onClick={() => window.print()} style={btnPrint}>
                  <Printer size={16} /> พิมพ์
                </button>
              </>
            )}
          </div>

          {/* 5-form switcher pill bar */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(255,255,255,0.25)' }}>
            {FORM_ORDER.map(ft => {
              const active = ft === formType;
              const f = FORM_INFO[ft];
              return (
                <Link
                  key={ft}
                  to={`/print-form/${ft}?${switcherQuery}`}
                  style={{
                    padding: '6px 13px',
                    borderRadius: 999,
                    textDecoration: 'none',
                    fontWeight: 800,
                    fontSize: '0.8rem',
                    background: active ? 'white' : 'rgba(255,255,255,0.18)',
                    color: active ? '#C2410C' : 'white',
                    border: active ? 'none' : '1px solid rgba(255,255,255,0.35)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                  }}
                >
                  <span>{f.icon}</span>
                  <span>{f.shortLabel}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </header>

      {loadError && (
        <div className="no-print" style={{ maxWidth: 1120, margin: '12px auto 0', padding: '0 1rem' }}>
          <div style={{ background: '#FEE2E2', border: '1px solid #FCA5A5', color: '#991B1B', borderRadius: 10, padding: '10px 14px', fontWeight: 700, fontSize: '0.86rem' }}>
            ⚠️ {loadError}
          </div>
        </div>
      )}

      {availableClasses.length === 0 ? (
        <div style={{ maxWidth: 820, margin: '20px auto', padding: '0 1rem' }}>
          <div style={{ background: 'white', borderRadius: 14, padding: '2.5rem', textAlign: 'center', color: '#64748B' }}>
            <div style={{ fontSize: '2rem', marginBottom: 8 }}>📋</div>
            <div style={{ fontWeight: 800, color: '#0F172A', marginBottom: 6 }}>ยังไม่มีชั้นเรียนที่ท่านเป็นครูประจำชั้น</div>
            <div style={{ fontSize: '0.85rem' }}>พิมพ์แบบบันทึกการเข้าเรียนได้เฉพาะห้องที่ท่านเป็นครูประจำชั้น หรือเลือกสลับดูแบบฟอร์มนม/แปรงฟัน/อาหารกลางวัน/เวรด้านบน</div>
          </div>
        </div>
      ) : (
        /* Print area */
        <OfficialDocument landscape style={{ margin: '14px auto', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' }}>
          <OfficialHeader
            title={info.title}
            lines={[
              <>ชั้น{current?.fullClassName || current?.label || '-'} &nbsp; ประจำเดือน{THAI_MONTHS[monthNum - 1]} พ.ศ. {year + 543} &nbsp; จำนวนนักเรียน {students.length} คน (ชาย {current?.maleCount || 0} คน หญิง {current?.femaleCount || 0} คน)</>,
            ]}
          />

          <table style={{ tableLayout: 'fixed', fontSize: '13pt' }}>
            <thead>
              <tr>
                <th style={{ ...officialTh, width: '4%' }}>ที่</th>
                <th style={{ ...officialTh, width: '20%' }}>ชื่อ - สกุล</th>
                {days.map(d => {
                  const dateStr = `${yearStr}-${monStr}-${String(d).padStart(2, '0')}`;
                  const dt = new Date(year, monthNum - 1, d);
                  const dayInfo = resolveSchoolDay(dateStr, schoolDays, holidays);
                  const dayName = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'][dt.getDay()];
                  return (
                    <th key={d} title={dayInfo.open ? (dayInfo.reason === 'override' ? dayInfo.label : '') : dayInfo.label} className={dayInfo.open ? undefined : 'shade'}
                      style={{ ...officialTh, width: `${66 / daysInMonth}%`, padding: '1px 0', background: dayInfo.open ? undefined : SHADE }}>
                      <div>{d}</div>
                      <div style={{ fontSize: '9pt', fontWeight: 400 }}>{dayName}</div>
                    </th>
                  );
                })}
                <th style={{ ...officialTh, width: '10%' }}>รวม</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s, i) => {
                const sum = summaryFor(s.id);
                return (
                  <tr key={s.id}>
                    <td style={officialTd}>{i + 1}</td>
                    <td style={{ ...officialTdLeft, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.name}</td>
                    {days.map(d => {
                      const status = statusFor(s.id, d);
                      const dateStr = `${yearStr}-${monStr}-${String(d).padStart(2, '0')}`;
                      const dayInfo = resolveSchoolDay(dateStr, schoolDays, holidays);
                      return (
                        <td key={d} title={dayInfo.open ? (dayInfo.reason === 'override' ? dayInfo.label : '') : dayInfo.label} className={dayInfo.open ? undefined : 'shade'}
                          style={{ ...officialTd, padding: '1px 0', background: dayInfo.open ? undefined : SHADE }}>{status}</td>
                      );
                    })}
                    <td style={officialTd}>
                      {formType === 'attendance'
                        ? `${sum.present}/${sum.totalDays}`
                        : `${sum.present} ครั้ง`}
                    </td>
                  </tr>
                );
              })}
              {students.length === 0 && (
                <tr><td colSpan={daysInMonth + 3} style={{ ...officialTd, padding: 20 }}>ยังไม่มีรายชื่อนักเรียน</td></tr>
              )}
            </tbody>
          </table>

          <div style={{ marginTop: 6, fontSize: '13pt' }}>
            <div><b>คำอธิบาย</b> {info.legendDesc} &nbsp; ช่องแรเงา = วันหยุด (เสาร์-อาทิตย์ / วันหยุดราชการ / ปิดเรียน)</div>
            {(() => {
              const groupRanges = (entries: Array<{ day: number; label: string }>) => {
                const out: string[] = [];
                let i = 0;
                while (i < entries.length) {
                  const start = entries[i];
                  let end = start;
                  while (i + 1 < entries.length && entries[i + 1].label === start.label && entries[i + 1].day === end.day + 1) {
                    i++;
                    end = entries[i];
                  }
                  out.push(start.day === end.day ? `${start.day} ${start.label}` : `${start.day}–${end.day} ${start.label}`);
                  i++;
                }
                return out;
              };
              const closedSpecial: Array<{ day: number; label: string }> = [];
              const openOverrides: Array<{ day: number; label: string }> = [];
              days.forEach(d => {
                const dateStr = `${yearStr}-${monStr}-${String(d).padStart(2, '0')}`;
                const dayInfo = resolveSchoolDay(dateStr, schoolDays, holidays);
                if (!dayInfo.open && dayInfo.reason !== 'weekend') {
                  closedSpecial.push({ day: d, label: dayInfo.label });
                } else if (dayInfo.open && dayInfo.reason === 'override') {
                  openOverrides.push({ day: d, label: dayInfo.label });
                }
              });
              return (
                <>
                  {closedSpecial.length > 0 && (
                    <div><b>วันหยุด/ปิดเรียนในเดือนนี้</b> {groupRanges(closedSpecial).join(', ')}</div>
                  )}
                  {openOverrides.length > 0 && (
                    <div><b>เปิดเรียนชดเชย/กรณีพิเศษ</b> {groupRanges(openOverrides).join(', ')}</div>
                  )}
                </>
              );
            })()}
          </div>

          <SignatureBlock signers={[
            { role: 'ครูประจำชั้น', name: current?.homeroomTeacher, position: `ครูประจำชั้น${current?.fullClassName || current?.label || ''}` },
            DIRECTOR_SIGNER,
          ]} />
        </OfficialDocument>
      )}

      <style>{`
        @media print {
          @page { size: A4 landscape; margin: 10mm 12mm 10mm 15mm; }
          body { background: white !important; }
          .no-print { display: none !important; }
          .print-area { padding: 0 !important; }
        }
      `}</style>
    </div>
  );
}

function thisMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const inp: React.CSSProperties = { padding: '6px 10px', borderRadius: 8, border: 'none', fontSize: '0.85rem', fontWeight: 700 };
const btnPrint: React.CSSProperties = { background: 'white', color: '#7C2D12', border: 'none', borderRadius: 8, padding: '8px 16px', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
const btnCsv: React.CSSProperties = { background: 'white', color: '#15803D', border: 'none', borderRadius: 8, padding: '8px 16px', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
