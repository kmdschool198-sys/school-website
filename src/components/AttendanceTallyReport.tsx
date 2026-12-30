import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { useSchoolRoster, type UnifiedClassRoster } from '../utils/useSchoolRoster';
import { ChevronLeft, LogOut, Download, Sparkles, Copy, RefreshCw, AlertTriangle } from 'lucide-react';
import { useTeacherAuth } from '../utils/teacherAuth';
import { useFirestoreAuthed } from '../utils/useSignedIn';
import TeacherLoginGate from './TeacherLoginGate';
import QuickDate from './QuickDate';
import { toast } from './GlobalToast';
import { daysInMonth, downloadCsvReport, makeSectionedReportRows, monthLabel, yearLabel, THAI_MONTHS_FULL } from '../utils/csvReport';
import { SCHOOL_NAME } from '../config/siteLinks';
import { todayIso } from '../utils/dates';
import { useSchoolDays } from '../utils/useSchoolDays';
import { resolveSchoolDay } from '../data/schoolCalendar';

// A daily count that comes straight from attendance, with nothing extra for teachers to fill in:
// a student marked "มาเรียน" counts (drank milk, ate lunch, did duty) unless the record was
// flagged otherwise. Used by the milk, brushing, lunch and duty pages.

type ExceptionFlag = 'noMilk' | 'noBrush' | 'noLunch' | 'noDuty';
interface AttRecord { status?: string; noMilk?: boolean; noBrush?: boolean; noLunch?: boolean; noDuty?: boolean }
interface AttDoc { classId: string; date: string; records: Record<string, AttRecord>; }
type CsvPeriod = 'month' | 'year';
type MilkScope = 'all' | 'eligible';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface TallyConfig {
  /** Page heading, e.g. "รายงานการดื่มนม" */
  title: string;
  icon: string;
  color: string;
  colorLight: string;
  flag: ExceptionFlag;
  /** What a counted student did, e.g. "ได้รับนม" */
  countedLabel: string;
  /** Unit for monthly totals, e.g. "กล่อง" */
  unit: string;
  /** Explains the rule in the banner, e.g. <>นักเรียนที่ <b>"มาเรียน"</b> = ได้รับนม</> */
  rule: React.ReactNode;
  printFormType: 'milk' | 'brush' | 'lunch' | 'duty';
  /** Budget per counted student per day (baht), shown when set */
  ratePerHead?: number;
  csvFilePrefix: string;
  extraLink?: { to: string; label: string };
}

const counts = (r: AttRecord | undefined, flag: ExceptionFlag) => !!r && r.status === 'present' && !r[flag];
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default function AttendanceTallyReport({ config }: { config: TallyConfig }) {
  const auth = useTeacherAuth();
  if (!auth.authed) return <TeacherLoginGate title={`${config.icon} ${config.title}`} subtitle="ดึงข้อมูลจากการเช็คชื่ออัตโนมัติ" />;
  return <Report config={config} userName={auth.name} onLogout={auth.logout} />;
}

function Report({ config, userName, onLogout }: { config: TallyConfig; userName: string; onLogout: () => void }) {
  const { title, icon, color, colorLight, flag, countedLabel, unit, ratePerHead } = config;
  const { classes: rosterClasses } = useSchoolRoster();
  const { holidays, schoolDays } = useSchoolDays();
  const [date, setDate] = useState(todayIso);
  const [csvPeriod, setCsvPeriod] = useState<CsvPeriod>('month');
  const [csvScope, setCsvScope] = useState<string>('all');
  const [milkScope, setMilkScope] = useState<MilkScope>('all');
  const [allDocs, setAllDocs] = useState<AttDoc[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const isMilk = config.printFormType === 'milk';
  const availableClasses = useMemo(
    () => (isMilk && milkScope === 'eligible'
      ? rosterClasses.filter(c => c.levelGroup !== 'มัธยม')
      : rosterClasses),
    [rosterClasses, isMilk, milkScope],
  );

  // Reset csvScope to 'all' if the previously picked class is filtered out by milkScope
  useEffect(() => {
    if (csvScope !== 'all' && availableClasses.length > 0 && !availableClasses.some(c => c.id === csvScope)) {
      setCsvScope('all');
    }
  }, [availableClasses, csvScope]);

  // Filter attendance query by school year / selected calendar year so we never full-scan years of old docs
  const queryStartDate = useMemo(() => {
    const selectedYear = Number(date.slice(0, 4)) || new Date().getFullYear();
    const selectedMonthNum = Number(date.slice(5, 7)) || 1;
    // Academic year runs May–Apr; for Jan–Apr start from prev year May 1 (covers both academic year & selected calendar year)
    return selectedMonthNum <= 4 ? `${selectedYear - 1}-05-01` : `${selectedYear}-01-01`;
  }, [date]);

  const firestoreAuthed = useFirestoreAuthed();
  useEffect(() => {
    if (!firestoreAuthed) return;
    let active = true;
    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const snap = await getDocs(query(
          collection(db, 'attendance'),
          where('date', '>=', queryStartDate),
        ));
        if (!active) return;
        const arr: AttDoc[] = [];
        snap.forEach(d => arr.push(d.data() as AttDoc));
        setAllDocs(arr);
      } catch (e: unknown) {
        if (!active) return;
        console.error('[AttendanceTallyReport] failed to load attendance:', e);
        setLoadError('โหลดข้อมูลการเช็คชื่อไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [firestoreAuthed, queryStartDate, reloadKey]);

  const validDocs = useMemo(
    () => allDocs.filter(d =>
      !!d.date
      && Object.values(d.records || {}).some(r => !!r?.status)
      && resolveSchoolDay(d.date, schoolDays, holidays).open
    ),
    [allDocs, schoolDays, holidays],
  );
  const selectedDay = useMemo(() => resolveSchoolDay(date, schoolDays, holidays), [date, schoolDays, holidays]);

  // Count only active students in classItem.students so screen totals match CSV & print forms 100% (no transferred mismatch)
  const countDocForClass = (d: AttDoc, c: UnifiedClassRoster) =>
    c.students.filter(s => counts(d.records?.[s.id], flag)).length;

  const totalStudents = availableClasses.reduce((s, c) => s + c.students.length, 0);
  const month = date.slice(0, 7);
  const year = date.slice(0, 4);

  const dayDocs = useMemo(() => validDocs.filter(d => d.date === date), [validDocs, date]);
  const dayPerClass = availableClasses.map(c => {
    const d = dayDocs.find(x => x.classId === c.id);
    return { c, count: d ? countDocForClass(d, c) : 0, checked: !!d };
  });
  const dayTotal = dayPerClass.reduce((s, x) => s + x.count, 0);

  const monthPerClass = availableClasses.map(c => {
    const docs = validDocs.filter(d => d.classId === c.id && d.date.startsWith(month));
    return { c, total: docs.reduce((s, d) => s + countDocForClass(d, c), 0), days: new Set(docs.map(d => d.date)).size };
  });
  const monthTotal = monthPerClass.reduce((s, x) => s + x.total, 0);

  const historyDates = useMemo(() => Array.from(new Set(validDocs.map(d => d.date))).sort().reverse().slice(0, 30), [validDocs]);

  const printQuery = useMemo(() => {
    const params = new URLSearchParams({ month });
    if (csvScope !== 'all') params.set('classId', csvScope);
    return params.toString();
  }, [month, csvScope]);

  const baht = (n: number) => `${(n * (ratePerHead || 0)).toLocaleString('th-TH')} บ.`;

  const copyLineSummary = async () => {
    const pct = totalStudents ? Math.round((dayTotal / totalStudents) * 100) : 0;
    const scopeLine = isMilk && milkScope === 'eligible' ? ' (เฉพาะ อ.2–ป.6)' : '';
    const checkedRows = dayPerClass.filter(x => x.checked);
    const pendingRows = dayPerClass.filter(x => !x.checked);
    const lines = [
      `${icon} ${title}${scopeLine}`,
      `${SCHOOL_NAME}`,
      `📅 วันที่ ${fmtThai(date)}${!selectedDay.open ? ` (${selectedDay.label})` : ''}`,
      `✅ ${countedLabel}: ${dayTotal}/${totalStudents} คน (${pct}%)`,
      ...(ratePerHead ? [`💰 งบวันนี้ (${ratePerHead} บ./คน): ${baht(dayTotal)}`] : []),
      '',
      ...checkedRows.map(x => `• ${x.c.label}: ${x.count}/${x.c.students.length} ${unit}`),
      ...(pendingRows.length > 0 ? ['', `⏳ ยังไม่เช็คชื่อ (${pendingRows.length} ชั้น): ${pendingRows.map(x => x.c.label).join(', ')}`] : []),
    ];
    const ok = await copyTextToClipboard(lines.join('\n'));
    if (ok) toast.success('คัดลอกสรุปส่ง LINE แล้ว');
    else toast.error('คัดลอกไม่สำเร็จ กรุณาลองใหม่');
  };

  const exportCsv = () => {
    try {
      const targetClasses = csvScope === 'all' ? availableClasses : availableClasses.filter(c => c.id === csvScope);
      const sections = targetClasses.map(classItem => {
        const classDocs = validDocs.filter(d => d.classId === classItem.id);
        const rows = csvPeriod === 'month'
          ? classItem.students.map((student, index) => {
            let yes = 0;
            let no = 0;
            const marks = daysInMonth(month).map(day => {
              const dateText = `${month}-${String(day).padStart(2, '0')}`;
              const record = classDocs.find(d => d.date === dateText)?.records?.[student.id];
              if (!record || !record.status) return '';
              if (counts(record, flag)) { yes++; return '✓'; }
              no++;
              return '✗';
            });
            return [String(index + 1), student.code || '-', student.name, ...marks, String(yes), String(no)];
          })
          : classItem.students.map((student, index) => {
            const row = [String(index + 1), student.code || '-', student.name];
            let yes = 0;
            let days = 0;
            THAI_MONTHS_FULL.forEach((_, monthIndex) => {
              const prefix = `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
              let mYes = 0;
              let mDays = 0;
              classDocs.filter(d => d.date.startsWith(prefix)).forEach(d => {
                const record = d.records?.[student.id];
                if (!record || !record.status) return;
                mDays++;
                if (counts(record, flag)) mYes++;
              });
              yes += mYes;
              days += mDays;
              row.push(mDays ? `${mYes}/${mDays}` : '-');
            });
            row.push(String(yes), String(days));
            return row;
          });

        return {
          title: `ชั้น ${classItem.label}`,
          headers: csvPeriod === 'month'
            ? ['ที่', 'รหัส', 'ชื่อ-สกุล', ...daysInMonth(month).map(String), `รวม${countedLabel}`, `รวมไม่ได้${countedLabel.replace(/^ได้/, '')}`]
            : ['ที่', 'รหัส', 'ชื่อ-สกุล', ...THAI_MONTHS_FULL.map(m => `${m} (${countedLabel}/ทั้งหมด)`), `รวม${countedLabel}`, 'จำนวนวันที่มีข้อมูล'],
          rows: rows.length ? rows : [['-', '-', 'ยังไม่มีรายชื่อนักเรียน']],
        };
      });
      const scopeDesc = csvScope === 'all'
        ? (isMilk && milkScope === 'eligible' ? 'เฉพาะ อ.2–ป.6' : 'ทุกชั้น')
        : `ชั้น ${targetClasses[0]?.label || '-'}`;
      const reportRows = makeSectionedReportRows({
        title: `${title} ${SCHOOL_NAME}`,
        subtitle: csvPeriod === 'month' ? `รายเดือน ${monthLabel(month)}` : `รายปี ${yearLabel(year)}`,
        meta: [['ขอบเขต', scopeDesc], ['ผู้ส่งออก', userName], ['วันที่สร้างไฟล์', new Date().toLocaleString('th-TH')]],
        sections,
        footerRows: [['คำอธิบาย', csvPeriod === 'month' ? `✓ = ${countedLabel}, ✗ = ขาด/ลา/งด, ช่องว่าง = ยังไม่มีข้อมูล` : `ช่องรายปีแสดงจำนวน${countedLabel}/จำนวนวันที่มีข้อมูล`]],
      });
      const scopeName = csvScope === 'all' ? (isMilk && milkScope === 'eligible' ? 'อ2-ป6' : 'ทุกชั้น') : targetClasses[0]?.label || 'ชั้น';
      downloadCsvReport(`${config.csvFilePrefix}_${scopeName}_${csvPeriod === 'month' ? `รายเดือน_${month}` : `รายปี_${year}`}`, reportRows);
    } catch (err: unknown) {
      toast.error('ส่งออก CSV ไม่สำเร็จ: ' + errMsg(err));
    }
  };

  return (
    <div style={{ minHeight: '100vh', background: '#FFF7ED' }}>
      <header style={{ background: `linear-gradient(135deg,${color},${colorLight})`, color: 'white', padding: '1.2rem 1.25rem' }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Link to="/teacher-hub" style={lnk}><ChevronLeft size={16} />Hub</Link>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: '1.3rem', fontWeight: 900 }}>{icon} {title}</div>
            <div style={{ fontSize: '0.78rem', opacity: 0.9 }}>ดึงจากการเช็คชื่ออัตโนมัติ · {userName}</div>
          </div>
          <Link to={`/print-form/${config.printFormType}?${printQuery}`} style={{ ...btnLogout, textDecoration: 'none' }}>🖨️ พิมพ์ฟอร์ม</Link>
          {config.extraLink && <Link to={config.extraLink.to} style={{ ...btnLogout, textDecoration: 'none' }}>{config.extraLink.label}</Link>}
          <button type="button" onClick={onLogout} style={btnLogout}><LogOut size={12} />ออก</button>
        </div>
      </header>

      <main style={{ maxWidth: 1200, margin: '0 auto', padding: '1.25rem' }}>
        <div style={{ background: '#F8FAFC', border: `1px solid ${colorLight}`, color: '#1E293B', borderRadius: 10, padding: '12px 16px', marginBottom: 14, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <Sparkles size={20} color={color} />
          <div style={{ fontSize: '0.88rem', flex: 1, minWidth: 200 }}>{config.rule} — ไม่ต้องกรอกเพิ่ม แค่เช็คชื่อตามปกติ</div>
          {isMilk && (
            <div style={{ display: 'inline-flex', background: '#E2E8F0', borderRadius: 999, padding: 3, gap: 2 }}>
              <button
                type="button"
                onClick={() => setMilkScope('eligible')}
                style={{
                  border: 'none', borderRadius: 999, padding: '5px 12px', fontSize: '0.78rem', fontWeight: 800, cursor: 'pointer',
                  background: milkScope === 'eligible' ? color : 'transparent',
                  color: milkScope === 'eligible' ? 'white' : '#475569',
                }}
              >
                เฉพาะ อ.2–ป.6
              </button>
              <button
                type="button"
                onClick={() => setMilkScope('all')}
                style={{
                  border: 'none', borderRadius: 999, padding: '5px 12px', fontSize: '0.78rem', fontWeight: 800, cursor: 'pointer',
                  background: milkScope === 'all' ? color : 'transparent',
                  color: milkScope === 'all' ? 'white' : '#475569',
                }}
              >
                ทั้งโรงเรียน
              </button>
            </div>
          )}
        </div>

        <div style={{ background: 'white', borderRadius: 12, padding: '1rem', marginBottom: 14, display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <QuickDate
            value={date}
            onChange={v => { if (ISO_DATE_RE.test(v)) setDate(v); }}
            color={color}
          />
          <div>
            <label style={lbl}>ช่วง CSV</label>
            <select value={csvPeriod} onChange={e => setCsvPeriod(e.target.value as CsvPeriod)} style={inp}>
              <option value="month">รายเดือน ({monthLabel(month)})</option>
              <option value="year">รายปี ({yearLabel(year)})</option>
            </select>
          </div>
          <div>
            <label style={lbl}>ขอบเขต CSV</label>
            <select value={csvScope} onChange={e => setCsvScope(e.target.value)} style={inp}>
              <option value="all">{isMilk && milkScope === 'eligible' ? 'ทุกชั้น (อ.2–ป.6)' : 'ทุกชั้น'}</option>
              {availableClasses.map(c => <option key={c.id} value={c.id}>ชั้น {c.label}</option>)}
            </select>
          </div>
          <button type="button" onClick={exportCsv} disabled={loading || !!loadError} style={{ ...btnPrimary, background: color, opacity: loading || !!loadError ? 0.5 : 1 }}>
            <Download size={14} /> โหลด CSV
          </button>
          <button type="button" onClick={copyLineSummary} disabled={loading || !!loadError} style={{ ...btnPrimary, background: '#06C755', opacity: loading || !!loadError ? 0.5 : 1 }}>
            <Copy size={14} /> คัดลอกสรุปส่ง LINE
          </button>
        </div>

        {loadError && (
          <div style={{
            background: '#FEE2E2', border: '1px solid #FCA5A5', color: '#991B1B',
            borderRadius: 12, padding: '14px 16px', marginBottom: 14,
            display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
          }}>
            <AlertTriangle size={20} style={{ flexShrink: 0 }} />
            <div style={{ flex: 1, fontWeight: 700, fontSize: '0.9rem' }}>{loadError}</div>
            <button
              type="button"
              onClick={() => setReloadKey(k => k + 1)}
              style={{
                background: '#DC2626', color: 'white', border: 'none', borderRadius: 8,
                padding: '7px 14px', fontWeight: 800, fontSize: '0.82rem', cursor: 'pointer',
                display: 'inline-flex', alignItems: 'center', gap: 6,
              }}
            >
              <RefreshCw size={14} /> ลองโหลดใหม่
            </button>
          </div>
        )}

        {loading ? (
          <div style={{
            background: 'white', borderRadius: 14, padding: '2.5rem 1.25rem', textAlign: 'center',
            color: '#475569', border: '1px solid #E2E8F0', marginBottom: 14,
          }}>
            <div style={{ fontSize: '1.8rem', marginBottom: 8 }}>{icon}</div>
            <div style={{ fontWeight: 800, color: '#0F172A' }}>กำลังโหลดข้อมูล{title}…</div>
            <div style={{ fontSize: '0.82rem', color: '#64748B', marginTop: 4 }}>ดึงข้อมูลการเช็คชื่อปีการศึกษาปัจจุบัน</div>
          </div>
        ) : !loadError && (
          <>
            <div style={{ background: `linear-gradient(135deg,${color},${colorLight})`, color: 'white', borderRadius: 14, padding: '1.25rem', marginBottom: 14 }}>
              <div style={{ fontSize: '0.85rem', opacity: 0.9, fontWeight: 700, letterSpacing: 1 }}>
                📊 สรุปวันที่ {fmtThai(date)}
                {isMilk && milkScope === 'eligible' ? ' · เฉพาะ อ.2–ป.6' : ''}
                {!selectedDay.open ? ` · ${selectedDay.label} (ไม่นับยอด)` : ''}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 10, marginTop: 12 }}>
                <BigStat label="นักเรียนทั้งหมด" value={totalStudents} color="#FCD34D" />
                <BigStat label={`${icon} ${countedLabel}`} value={dayTotal} color="#A7F3D0" />
                <BigStat label="%" value={totalStudents ? Math.round((dayTotal / totalStudents) * 100) + '%' : '-'} color="#FFFFFF" />
                {ratePerHead ? <BigStat label={`งบวันนี้ (${ratePerHead} บ./คน)`} value={baht(dayTotal)} color="#FDE68A" /> : null}
              </div>
            </div>

            <div style={{ background: 'white', borderRadius: 12, padding: '1rem', marginBottom: 14, overflowX: 'auto' }}>
              <h6 style={{ fontWeight: 800, color: '#0F172A', marginBottom: 12 }}>📋 แยกตามชั้น</h6>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                <thead>
                  <tr style={{ background: '#F1F5F9' }}>
                    <th style={th}>ชั้น</th><th style={th}>นักเรียน</th><th style={th}>{icon} {countedLabel}</th><th style={th}>%</th>
                    {ratePerHead ? <th style={th}>งบ (บาท)</th> : null}
                    <th style={th}>สถานะ</th>
                  </tr>
                </thead>
                <tbody>
                  {dayPerClass.map(x => {
                    const pct = x.c.students.length ? Math.round((x.count / x.c.students.length) * 100) : 0;
                    return (
                      <tr key={x.c.id} style={{ borderBottom: '1px solid #FFF7ED' }}>
                        <td style={{ ...td, textAlign: 'left', fontWeight: 700 }}>{x.c.label}</td>
                        <td style={td}>{x.c.students.length}</td>
                        <td style={{ ...td, color: '#047857', fontWeight: 800 }}>{x.count}</td>
                        <td style={{ ...td, fontWeight: 700 }}>{x.checked ? `${pct}%` : '-'}</td>
                        {ratePerHead ? <td style={td}>{x.checked ? (x.count * ratePerHead).toLocaleString('th-TH') : '-'}</td> : null}
                        <td style={td}>{x.checked
                          ? <span style={{ background: '#DCFCE7', color: '#166534', padding: '2px 8px', borderRadius: 999, fontSize: '0.72rem', fontWeight: 700 }}>เช็คชื่อแล้ว</span>
                          : <span style={{ background: '#F1F5F9', color: '#64748B', padding: '2px 8px', borderRadius: 999, fontSize: '0.72rem' }}>ยังไม่เช็คชื่อ</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div style={{ background: 'white', borderRadius: 12, padding: '1rem', marginBottom: 14, overflowX: 'auto' }}>
              <h6 style={{ fontWeight: 800, color: '#0F172A', marginBottom: 4 }}>📅 สรุปเดือน {monthLabel(month)}</h6>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem', marginTop: 10 }}>
                <thead>
                  <tr style={{ background: '#F1F5F9' }}>
                    <th style={th}>ชั้น</th><th style={th}>วันที่เช็ค</th><th style={th}>{icon} รวม ({unit})</th><th style={th}>เฉลี่ย/วัน</th>
                    {ratePerHead ? <th style={th}>งบรวม (บาท)</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {monthPerClass.map(x => (
                    <tr key={x.c.id} style={{ borderBottom: '1px solid #FFF7ED' }}>
                      <td style={{ ...td, textAlign: 'left', fontWeight: 700 }}>{x.c.label}</td>
                      <td style={td}>{x.days}</td>
                      <td style={{ ...td, color: '#047857', fontWeight: 800 }}>{x.total}</td>
                      <td style={td}>{x.days ? Math.round(x.total / x.days) : 0}</td>
                      {ratePerHead ? <td style={td}>{(x.total * ratePerHead).toLocaleString('th-TH')}</td> : null}
                    </tr>
                  ))}
                  <tr style={{ background: '#FFF7ED', fontWeight: 900 }}>
                    <td style={{ ...td, textAlign: 'left' }}>รวมทั้งหมด</td>
                    <td style={td}>—</td>
                    <td style={{ ...td, color: '#047857' }}>{monthTotal}</td>
                    <td style={td}>—</td>
                    {ratePerHead ? <td style={td}>{(monthTotal * ratePerHead).toLocaleString('th-TH')}</td> : null}
                  </tr>
                </tbody>
              </table>
            </div>

            <div style={{ background: 'white', borderRadius: 12, padding: '1rem' }}>
              <h6 style={{ fontWeight: 800, color: '#0F172A', marginBottom: 4 }}>🗓️ ย้อนประวัติ (30 วันล่าสุดที่มีการเช็ค)</h6>
              <p style={{ fontSize: '0.78rem', color: '#64748B', marginBottom: 12 }}>คลิกวันที่เพื่อดูรายงานของวันนั้น</p>
              {historyDates.length === 0 ? (
                <div style={{ padding: '1rem', textAlign: 'center', color: '#64748B' }}>ยังไม่มีประวัติ</div>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {historyDates.map(d => {
                    const docsForDate = validDocs.filter(x => x.date === d);
                    const total = availableClasses.reduce((s, c) => {
                      const docItem = docsForDate.find(x => x.classId === c.id);
                      return s + (docItem ? countDocForClass(docItem, c) : 0);
                    }, 0);
                    return (
                      <button key={d} type="button" onClick={() => setDate(d)} style={{
                        padding: '8px 12px', borderRadius: 8, border: d === date ? `2px solid ${color}` : '1px solid #E2E8F0',
                        background: d === date ? '#F8FAFC' : 'white', cursor: 'pointer', textAlign: 'left',
                      }}>
                        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#0F172A' }}>{fmtThai(d)}</div>
                        <div style={{ fontSize: '0.72rem', color: '#047857', fontWeight: 700 }}>{icon} {total}</div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function BigStat({ label, value, color }: { label: string; value: React.ReactNode; color: string }) {
  return <div style={{ background: 'rgba(0,0,0,0.14)', borderRadius: 10, padding: '0.75rem', minWidth: 0 }}>
    <div style={{ fontSize: '0.78rem', fontWeight: 700 }}>{label}</div>
    <div style={{ fontSize: 'clamp(1.3rem, 4vw, 2rem)', fontWeight: 900, color, marginTop: 4, overflowWrap: 'anywhere' }}>{value}</div>
  </div>;
}

const fmtThai = (iso: string) => {
  if (!ISO_DATE_RE.test(iso)) return iso || '';
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  if (!y || !m || !d || m < 1 || m > 12) return iso;
  return `${d} ${months[m - 1]} ${y + 543}`;
};

const lnk: React.CSSProperties = { color: 'white', display: 'inline-flex', alignItems: 'center', gap: 4, textDecoration: 'none', fontSize: '0.85rem', opacity: 0.9 };
const inp: React.CSSProperties = { padding: '8px 12px', borderRadius: 8, border: '1px solid #E2E8F0', fontSize: '0.9rem', minWidth: 190 };
const lbl: React.CSSProperties = { display: 'block', fontSize: '0.75rem', color: '#64748B', marginBottom: 4, fontWeight: 800 };
const btnPrimary: React.CSSProperties = { color: 'white', border: 'none', borderRadius: 8, padding: '8px 14px', fontWeight: 800, fontSize: '0.85rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
const btnLogout: React.CSSProperties = { background: 'rgba(255,255,255,0.2)', color: 'white', border: '1px solid rgba(255,255,255,0.4)', padding: '6px 12px', borderRadius: 8, fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 };
const th: React.CSSProperties = { padding: '10px 12px', fontWeight: 800, fontSize: '0.8rem', textAlign: 'center' };
const td: React.CSSProperties = { padding: '8px 10px', textAlign: 'center' };
