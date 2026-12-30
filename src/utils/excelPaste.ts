/**
 * Utilities for parsing tabular data copied from Microsoft Excel / Google Sheets
 * Upgraded with Gemini 4 Argon Architecture:
 * - Robust quoted multiline cell support (Alt+Enter in Excel)
 * - Thai numeral translation (๐-๙ -> 0-9) & unit filtering
 * - Smart student code/name matching vs sequential index matching
 * - Min/max range validation & warning flags
 */

export interface PasteColumnConfig {
  key: string;
  label: string;
  unit?: string;
  min?: number;
  max?: number;
  placeholder?: string;
}

export interface MatchedPasteRow {
  studentId: string;
  studentName: string;
  code?: string;
  matchType: 'code' | 'index';
  values: Record<string, number | null>;
  warnings: string[];
}

/**
 * Cleans and converts a raw cell string/number into a finite number or null.
 * Handles Thai digits (๐-๙), commas, leading ฿, trailing units (กก., ซม., บาท, etc.),
 * dashes (-), and empty cells. Rejects header text that embeds numbers such as
 * "ระหว่างภาค (70)", "ปลายภาค (30)", or "เต็ม 100".
 */
export function cleanNumeric(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return (Number.isFinite(raw) && !Number.isNaN(raw)) ? raw : null;
  }

  const thaiDigits = '๐๑๒๓๔๕๖๗๘๙';
  let str = String(raw).trim();
  if (!str || str === '-' || str === '—' || str === 'ขาด' || str === 'ลา' || str.toLowerCase() === 'n/a') {
    return null;
  }

  // Convert Thai numerals ๐-๙ to 0-9
  str = str.replace(/[๐-๙]/g, d => String(thaiDigits.indexOf(d)));

  // Strip only leading currency symbol (฿) and trailing unit words (e.g. "50 บาท", "42.5 กก.", "145 ซม.")
  str = str
    .replace(/^฿\s*/, '')
    .replace(/\s*(?:฿|บาท|กก\.?|ซม\.?|ครั้ง|วัน|คะแนน|ชม\.?|ชั่วโมง|%)$/, '')
    .trim();

  // Remove thousands commas only if the remaining token is strictly numeric
  const noCommas = str.replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(noCommas)) return null;

  const num = parseFloat(noCommas);
  return (Number.isFinite(num) && !Number.isNaN(num)) ? num : null;
}

/**
 * Checks whether a paste event or string looks like a multi-cell Excel paste
 * (i.e. contains tabs or multiple lines).
 */
export function isTabularPaste(text: string): boolean {
  if (!text) return false;
  return text.includes('\t') || text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n+$/, '').includes('\n');
}

/**
 * Parses raw clipboard text into a 2D string matrix.
 * Supports tab-delimited columns (\t), quoted multiline cells with embedded newlines,
 * escaped double-quotes (""), and normalizes line endings (\r\n -> \n).
 * Preserves blank rows between data rows so empty student cells never shift following rows up.
 */
export function parseClipboardTable(text: string): string[][] {
  if (!text || !text.trim()) return [];

  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '"') {
      if (inQuotes && normalized[i + 1] === '"') {
        currentCell += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === '\t' && !inQuotes) {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\n' && !inQuotes) {
      currentRow.push(currentCell.trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  currentRow.push(currentCell.trim());
  rows.push(currentRow);

  // Drop trailing blank lines (e.g. Excel's final trailing newline), keeping blank rows inside the range
  while (rows.length > 0 && rows[rows.length - 1].every(c => c === '')) {
    rows.pop();
  }

  return rows;
}

/**
 * Detects whether the first row of a parsed table looks like a header row.
 * Returns true if row 0 contains text and NO numeric values (including headers like
 * "ระหว่างภาค (70)" / "เต็ม 100"), while the first non-empty data row has valid numbers.
 */
export function isLikelyHeaderRow(table: string[][]): boolean {
  if (!table || table.length < 2) return false;
  const row0 = table[0];
  const dataRow = table.slice(1).find(r => r.some(c => c.trim() !== ''));
  if (!dataRow) return false;

  const nonEmptyRow0 = row0.filter(c => c.trim() !== '');
  if (nonEmptyRow0.length === 0) return false;

  const row0NumericCount = nonEmptyRow0.filter(cell => cleanNumeric(cell) !== null).length;
  const dataRowHasNumber = dataRow.some(cell => cleanNumeric(cell) !== null);

  return row0NumericCount === 0 && dataRowHasNumber;
}

/**
 * Parses raw clipboard text into a 2D matrix of cleaned numbers (or null).
 */
export function parsePastedNumbers(text: string): (number | null)[][] {
  const table = parseClipboardTable(text);
  return table.map(row => row.map(cleanNumeric));
}

/**
 * Smart matching of pasted table rows to students:
 * - Automatically checks if column 0 contains Student Codes (e.g. DMC code or ID)
 * - If code matches are found (>= 2 students), uses Code-based matching (safe from sorting differences)
 * - Otherwise falls back to sequential row index matching
 * - Performs boundary validation (min/max) and generates warning alerts
 */
export function matchPastedRowsToStudents(
  rawRows: string[][],
  students: Array<{ id: string; code?: string; name: string }>,
  columns: PasteColumnConfig[]
): MatchedPasteRow[] {
  if (rawRows.length === 0 || students.length === 0) return [];

  const studentCodeSet = new Set(
    students.flatMap(s => [
      String(s.code || '').trim(),
      String(s.id || '').trim(),
    ]).filter(Boolean)
  );

  // Check if first column matches student codes (ignoring blank rows)
  const nonEmptyRows = rawRows.filter(r => r.some(c => c.trim() !== ''));
  const matchesInCol0 = nonEmptyRows.filter(r => r[0] && studentCodeSet.has(r[0].trim())).length;
  const isCodeMatch = nonEmptyRows.length > 0 && matchesInCol0 >= Math.min(2, nonEmptyRows.length);

  const results: MatchedPasteRow[] = [];

  if (isCodeMatch) {
    // Decide whether column 1 is a Name column across the whole table (not per row),
    // so a blank / "-" / "ขาด" score in column 1 never shifts column 2 into column 1.
    const matchedRows = rawRows.filter(r => r[0] && studentCodeSet.has(r[0].trim()));
    const nonEmptyCol1 = matchedRows
      .map(r => (r[1] ?? '').trim())
      .filter(v => v !== '' && v !== '-' && v !== '—' && v !== 'ขาด' && v !== 'ลา' && v.toLowerCase() !== 'n/a');
    const col1NumericHits = nonEmptyCol1.filter(v => cleanNumeric(v) !== null).length;
    const col1TextHits = nonEmptyCol1.length - col1NumericHits;
    const tableHasNameCol = nonEmptyCol1.length > 0 && col1TextHits > col1NumericHits;
    const startColIdx = tableHasNameCol ? 2 : 1;

    for (const row of rawRows) {
      const codeOrId = row[0]?.trim();
      const targetStudent = students.find(s =>
        (s.code && String(s.code).trim() === codeOrId) ||
        (s.id && String(s.id).trim() === codeOrId)
      );
      if (!targetStudent) continue;

      const values: Record<string, number | null> = {};
      const warnings: string[] = [];

      columns.forEach((col, cIdx) => {
        const val = cleanNumeric(row[startColIdx + cIdx]);
        if (val !== null) {
          if (col.min !== undefined && val < col.min) {
            warnings.push(`${col.label} ต่ำกว่าเกณฑ์ (${val} < ${col.min})`);
          }
          if (col.max !== undefined && val > col.max) {
            warnings.push(`${col.label} เกินเกณฑ์สูงสุด (${val} > ${col.max})`);
          }
        }
        values[col.key] = val;
      });

      results.push({
        studentId: targetStudent.id,
        studentName: targetStudent.name,
        code: targetStudent.code,
        matchType: 'code',
        values,
        warnings,
      });
    }
  } else {
    // Index-based matching
    students.forEach((st, idx) => {
      const row = rawRows[idx];
      if (!row) return;

      const values: Record<string, number | null> = {};
      const warnings: string[] = [];

      columns.forEach((col, cIdx) => {
        const val = cleanNumeric(row[cIdx]);
        if (val !== null) {
          if (col.min !== undefined && val < col.min) {
            warnings.push(`${col.label} ต่ำกว่าเกณฑ์ (${val} < ${col.min})`);
          }
          if (col.max !== undefined && val > col.max) {
            warnings.push(`${col.label} เกินเกณฑ์สูงสุด (${val} > ${col.max})`);
          }
        }
        values[col.key] = val;
      });

      results.push({
        studentId: st.id,
        studentName: st.name,
        code: st.code,
        matchType: 'index',
        values,
        warnings,
      });
    });
  }

  return results;
}
