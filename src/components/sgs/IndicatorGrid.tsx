import { useState, useRef, useEffect, useCallback } from 'react';
import type { AcademicStudentRecord, ScoreScheme } from '../../data/academicData';
import type { ScorePatch } from '../../utils/academicStorage';
import { courseworkFromDetail, detailHasMarks, fitDetail, type SubjectPlan, type TermDetail } from '../../utils/assessment';
import { parseClipboardTable, cleanNumeric, isTabularPaste } from '../../utils/excelPaste';

// SGS "บันทึกผลการเรียน": one input per indicator with its full mark above it. Views follow SGS:
// ก่อนกลางภาค (S1-S9 + กลางภาค), หลังกลางภาค (S10-S18 + ปลายภาค) or ตลอดภาค (all).
// Marks above the full mark are cut to it; Enter moves down, Tab across, Ctrl+V pastes a block from Excel.

type View = 'pre' | 'post' | 'all';
type Patch = Pick<
  ScorePatch,
  'detail' | 'coursework' | 'finalExam' | 'term2Coursework' | 'term2FinalExam' | 'attendedHours' | 'attendedHoursManual' | 'specialGrade'
>;

interface Column { key: string; label: string; full: number; half: 'pre' | 'post' }

const DEBOUNCE_MS = 500;

export default function IndicatorGrid({ students, subjectCode, subjectHours, scheme, plan, term, locked, onSave, onBatchSave }: {
  students: AcademicStudentRecord[];
  subjectCode: string;
  /** full study time; attended hours under 80% of it mean มส */
  subjectHours: number;
  scheme: ScoreScheme;
  plan: SubjectPlan;
  /** 0 = ภาค 1 (or มัธยม's semester), 1 = ภาค 2 (ประถม) */
  term: number;
  locked: boolean;
  onSave: (studentCode: string, patch: Patch) => void;
  onBatchSave?: (items: Array<{ studentCode: string; patch: Patch }>) => void;
}) {
  const [view, setView] = useState<View>('all');
  const tp = plan[term] || plan[0];
  const finalKey = term === 0 ? 'finalExam' : 'term2FinalExam';

  // Local drafts so typing is instant and Firestore writes are debounced (500ms)
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const pendingPatchesRef = useRef<Map<string, { st: AcademicStudentRecord; cells: Map<string, number | null> }>>(new Map());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSaveRef = useRef(onSave);
  const onBatchSaveRef = useRef(onBatchSave);
  useEffect(() => { onSaveRef.current = onSave; }, [onSave]);
  useEffect(() => { onBatchSaveRef.current = onBatchSave; }, [onBatchSave]);

  const columns: Column[] = tp
    ? [
        ...tp.before.map((full, i) => ({ key: `b${i}`, label: `S${i + 1}`, full, half: 'pre' as const })),
        ...(tp.midterm > 0 ? [{ key: 'mid', label: 'กลางภาค', full: tp.midterm, half: 'pre' as const }] : []),
        ...tp.after.map((full, i) => ({ key: `a${i}`, label: `S${10 + i}`, full, half: 'post' as const })),
        { key: 'final', label: 'ปลายภาค', full: tp.final, half: 'post' },
      ]
    : [];
  const shown = columns.filter(c => view === 'all' || c.half === view);

  const detailOf = useCallback(
    (st: AcademicStudentRecord) => fitDetail(st.scores[subjectCode]?.detail?.[term], tp),
    [subjectCode, term, tp],
  );

  const buildRowPatch = useCallback((st: AcademicStudentRecord, cells: { key: string; value: number | null }[]): Patch => {
    const d: TermDetail = detailOf(st);
    const patch: Patch = {};
    for (const { key, value } of cells) {
      if (key === 'hours') {
        patch.attendedHours = Math.max(0, Math.min(subjectHours, value ?? 0));
        patch.attendedHoursManual = true;
      } else if (key === 'final') {
        if (term === 0) patch.finalExam = value ?? 0;
        else patch.term2FinalExam = value === null ? null : value;
      } else if (key === 'mid') {
        d.midterm = value;
      } else {
        (key[0] === 'b' ? d.before : d.after)[Number(key.slice(1))] = value;
      }
    }
    if (cells.some(c => c.key !== 'final' && c.key !== 'hours')) {
      const fitted = fitDetail(d, tp);
      // keep the other term's marks as they are; a term never entered stays an empty plan-shaped record
      const all = plan.map((p, i) => (i === term ? fitted : fitDetail(st.scores[subjectCode]?.detail?.[i], p)));
      patch.detail = all;
      // When every indicator of this term is cleared back to empty, reset coursework cleanly
      if (!detailHasMarks(fitted)) {
        if (term === 0) patch.coursework = 0;
        else patch.term2Coursework = null;
      } else {
        const cw = courseworkFromDetail(fitted);
        if (term === 0) patch.coursework = cw;
        else patch.term2Coursework = cw;
      }
    }
    return patch;
  }, [detailOf, plan, subjectCode, subjectHours, term, tp]);

  const flushPending = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const entries = [...pendingPatchesRef.current.entries()];
    if (!entries.length) return;
    pendingPatchesRef.current.clear();

    const batchItems = entries.map(([studentCode, item]) => ({
      studentCode,
      patch: buildRowPatch(item.st, [...item.cells.entries()].map(([key, value]) => ({ key, value }))),
    }));

    if (onBatchSaveRef.current && batchItems.length > 1) {
      onBatchSaveRef.current(batchItems);
    } else {
      batchItems.forEach(item => onSaveRef.current(item.studentCode, item.patch));
    }

    setDrafts(prev => {
      const next = { ...prev };
      for (const [studentCode] of entries) delete next[studentCode];
      return next;
    });
  }, [buildRowPatch]);

  // Flush any pending edits when switching subject/term or unmounting
  useEffect(() => {
    return () => { flushPending(); };
  }, [flushPending, subjectCode, term]);

  if (!tp) return null;

  const queueCellEdit = (st: AcademicStudentRecord, key: string, raw: string, parsed: number | null) => {
    setDrafts(prev => ({
      ...prev,
      [st.code]: { ...(prev[st.code] || {}), [key]: raw },
    }));
    const existing = pendingPatchesRef.current.get(st.code) || { st, cells: new Map<string, number | null>() };
    existing.st = st;
    existing.cells.set(key, parsed);
    pendingPatchesRef.current.set(st.code, existing);

    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { flushPending(); }, DEBOUNCE_MS);
  };

  const read = (st: AcademicStudentRecord, key: string): number | null => {
    const d = detailOf(st);
    if (key === 'mid') return d.midterm;
    if (key === 'final') return (st.scores[subjectCode]?.[finalKey] as number | undefined) ?? null;
    return (key[0] === 'b' ? d.before : d.after)[Number(key.slice(1))];
  };

  const clamp = (col: Column, v: number) => Math.max(0, Math.min(col.full, v));

  const focusCell = (row: number, col: number) => {
    const el = document.querySelector<HTMLInputElement>(`input[data-ind-row="${row}"][data-ind-col="${col}"]`);
    if (el) { el.focus(); el.select(); }
  };

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>, row: number, col: number) => {
    const text = e.clipboardData.getData('text');
    if (!isTabularPaste(text)) return;
    e.preventDefault();
    flushPending();
    const batchItems: Array<{ studentCode: string; patch: Patch }> = [];
    parseClipboardTable(text).forEach((cells, r) => {
      const st = students[row + r];
      if (!st) return;
      const changes = cells.flatMap((cellVal, c) => {
        const column = shown[col + c];
        const v = cleanNumeric(cellVal);
        return column && v !== null ? [{ key: column.key, value: clamp(column, v) }] : [];
      });
      if (changes.length) {
        batchItems.push({ studentCode: st.code, patch: buildRowPatch(st, changes) });
      }
    });
    if (!batchItems.length) return;
    if (onBatchSave) onBatchSave(batchItems);
    else batchItems.forEach(item => onSave(item.studentCode, item.patch));
  };

  return (
    <div>
      <div className="no-print" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', padding: '10px 12px', borderBottom: '1px solid #E2E8F0' }}>
        {([['pre', 'ก่อนกลางภาค'], ['post', 'หลังกลางภาค'], ['all', 'ตลอดภาค']] as const).map(([v, label]) => (
          <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}
            style={{ border: 'none', borderRadius: 999, padding: '6px 14px', fontWeight: 800, cursor: 'pointer', background: view === v ? '#0369A1' : '#F1F5F9', color: view === v ? 'white' : '#0F172A' }}>
            {label}
          </button>
        ))}
        <span style={{ fontSize: '0.8rem', color: '#475569', marginLeft: 6 }}>
          ตัวเลขใต้หัวคอลัมน์ = คะแนนเต็ม · กรอกเกินไม่ได้ · วางจาก Excel ได้หลายช่อง · เมื่อกรอกตัวชี้วัดของนักเรียนคนใด คะแนนระหว่างเรียนเดิมของคนนั้นจะคำนวณจากตัวชี้วัดแทน
        </span>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
          <thead>
            <tr style={{ background: '#1E293B', color: 'white' }}>
              <th style={{ ...th, width: 48 }}>เลขที่</th>
              <th style={{ ...th, textAlign: 'left', minWidth: 165, position: 'sticky', left: 0, zIndex: 3, background: '#1E293B', boxShadow: '2px 0 4px rgba(0,0,0,0.18)' }}>ชื่อ-นามสกุล</th>
              <th style={th}>เวลาเรียน<div style={{ fontWeight: 600, opacity: 0.9 }}>{subjectHours} ชม.</div></th>
              {shown.map(c => (
                <th key={c.key} style={{ ...th, minWidth: 64, background: c.key === 'final' || c.key === 'mid' ? '#075985' : '#0369A1' }}>
                  {c.label}<div style={{ fontWeight: 600, opacity: 0.9 }}>{c.full}</div>
                </th>
              ))}
              <th style={{ ...th, background: '#0F172A' }}>ระหว่างเรียน<div style={{ fontWeight: 600, opacity: 0.9 }}>{scheme.courseworkMax}</div></th>
              <th style={{ ...th, background: '#0F172A' }}>{scheme.yearly ? 'รวมทั้งปี' : 'รวม'}<div style={{ fontWeight: 600, opacity: 0.9 }}>100</div></th>
              <th style={{ ...th, background: '#15803D' }}>เกรด</th>
              <th style={{ ...th, width: 84 }}>สถานะพิเศษ<div style={{ fontWeight: 600, opacity: 0.9 }}>ปกติ/ร/มส</div></th>
            </tr>
          </thead>
          <tbody>
            {students.map((st, row) => {
              const sc = st.scores[subjectCode];
              const d = detailOf(st);
              const termCoursework = detailHasMarks(d) ? courseworkFromDetail(d) : (term === 0 ? sc?.coursework : sc?.term2Coursework);
              const rowDraft = drafts[st.code];
              const hoursVal = rowDraft && 'hours' in rowDraft ? rowDraft.hours : (sc?.attendedHours ?? subjectHours);
              const hoursNum = typeof hoursVal === 'number' ? hoursVal : Number(hoursVal);
              const specialVal = sc?.grade === 'ร' || sc?.grade === 'มส' ? sc.grade : '';
              return (
                <tr key={st.code} style={{ borderBottom: '1px solid #E2E8F0', background: '#FFFFFF' }}>
                  <td style={{ ...td, fontWeight: 800 }}>{st.no}</td>
                  <td style={{ ...td, textAlign: 'left', fontWeight: 700, position: 'sticky', left: 0, zIndex: 2, background: '#FFFFFF', boxShadow: '2px 0 4px rgba(15,23,42,0.06)' }}>{st.name}</td>
                  <td style={td}>
                    <input
                      type="number" min={0} max={subjectHours} step="any" inputMode="decimal"
                      value={hoursVal} disabled={locked}
                      aria-label={`${st.name} เวลาเรียน เต็ม ${subjectHours} ชม.`}
                      onFocus={e => e.target.select()}
                      onChange={e => {
                        const raw = e.target.value;
                        const parsed = raw.trim() === '' ? 0 : Math.max(0, Math.min(subjectHours, Number(raw)));
                        if (!Number.isNaN(parsed)) queueCellEdit(st, 'hours', raw, parsed);
                      }}
                      onBlur={() => flushPending()}
                      style={{ ...cell, width: 56, color: Number.isFinite(hoursNum) && hoursNum < subjectHours * 0.8 ? '#B91C1C' : '#0F172A' }}
                    />
                  </td>
                  {shown.map((c, col) => {
                    const v = read(st, c.key);
                    const displayVal = rowDraft && c.key in rowDraft ? rowDraft[c.key] : (v ?? '');
                    return (
                      <td key={c.key} style={{ ...td, background: c.half === 'pre' ? '#F0F9FF' : '#F8FAFC' }}>
                        <input
                          type="number" min={0} max={c.full} step="any" inputMode="decimal"
                          value={displayVal} disabled={locked}
                          aria-label={`${st.name} ${c.label} เต็ม ${c.full}`}
                          data-ind-row={row} data-ind-col={col}
                          onFocus={e => e.target.select()}
                          onChange={e => {
                            const raw = e.target.value;
                            const parsed = raw.trim() === '' ? null : clamp(c, Number(raw));
                            queueCellEdit(st, c.key, raw, parsed !== null && Number.isNaN(parsed) ? null : parsed);
                          }}
                          onBlur={() => flushPending()}
                          onPaste={e => onPaste(e, row, col)}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); focusCell(row + 1, col); }
                            else if (e.key === 'ArrowUp') { e.preventDefault(); focusCell(row - 1, col); }
                          }}
                          style={cell}
                        />
                      </td>
                    );
                  })}
                  <td style={{ ...td, fontWeight: 800 }}>{termCoursework ?? ''}</td>
                  <td style={{ ...td, fontWeight: 900 }}>{sc?.total ?? ''}</td>
                  <td style={{ ...td, fontWeight: 900, color: !sc?.grade ? '#64748B' : sc.grade === '0' || sc.grade === 'ร' || sc.grade === 'มส' ? '#B91C1C' : '#15803D' }}>
                    {sc?.grade || (scheme.yearly ? <span style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 700 }}>รอภาค 2</span> : '-')}
                  </td>
                  <td style={td}>
                    <select
                      value={specialVal}
                      disabled={locked}
                      aria-label={`${st.name} สถานะพิเศษ`}
                      onChange={e => {
                        flushPending();
                        onSave(st.code, { specialGrade: e.target.value || null });
                      }}
                      style={{ ...cell, width: 72, fontSize: '0.82rem', color: specialVal ? '#B91C1C' : '#475569' }}
                    >
                      <option value="">ปกติ</option>
                      <option value="ร">ติด ร</option>
                      <option value="มส">ติด มส</option>
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const th: React.CSSProperties = { padding: '8px 6px', fontWeight: 800, fontSize: '0.78rem', textAlign: 'center', borderRight: '1px solid rgba(255,255,255,0.15)' };
const td: React.CSSProperties = { padding: '4px 6px', textAlign: 'center' };
const cell: React.CSSProperties = { width: 58, padding: '6px 4px', borderRadius: 6, border: '1px solid #CBD5E1', textAlign: 'center', fontWeight: 800, fontSize: '0.9rem' };
