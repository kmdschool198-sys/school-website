import type { CSSProperties } from 'react';
import { DIRECTOR_NAME, DIRECTOR_POSITION } from '../../config/siteLinks';

// Values shared by the official print components (Official.tsx) and the pages that build
// printed tables. Kept apart from the components so React fast refresh keeps working.

export interface Signer {
  role: string;          // e.g. "ผู้บันทึก", "ผู้ตรวจสอบ", "ครูประจำชั้น"
  name?: string;         // blank dotted line when unknown — never fabricate names
  position?: string;     // shown after "ตำแหน่ง" (falls back to role or blank dots)
  showDate?: boolean;    // default true — aligned flush-left with "ลงชื่อ"
  dateText?: string;     // omit in live forms so teachers fill by hand; set only in samples
  approvalLine?: string; // e.g. "☐ ทราบ   ☐ อนุมัติ"
}

export const DIRECTOR_SIGNER: Signer = {
  role: 'ผู้รับรอง',
  name: DIRECTOR_NAME,
  position: DIRECTOR_POSITION,
};

// 50 dots (~167px / 2511 twips at 15.5pt TH Sarabun New) comfortably covers full Thai names
// while staying narrower than OFFICIAL_DATE_LINE (~232px / 3473 twips).
export const OFFICIAL_DOTS = '..................................................';
// 48 dots (~140px / 2100 twips at 13.5pt TH Sarabun New) fits cleanly inside 3-col A4 Portrait
// (194px / 2963 twips per col) while still covering long Thai names.
export const OFFICIAL_DOTS_COMPACT = '................................................';
export const OFFICIAL_DATE_LINE = 'วันที่.........เดือน.........................พ.ศ.............';
export const OFFICIAL_DATE_LINE_COMPACT = 'วันที่.......เดือน...................พ.ศ.........';

/** Black-ruled table cell styles; use `shade` for cells that must stand out in black and white. */
export const officialTh: CSSProperties = {
  border: '1px solid #000',
  padding: '3px 5px',
  textAlign: 'center',
  fontWeight: 700,
  verticalAlign: 'middle',
  background: '#EFEFEF',
};
export const officialTd: CSSProperties = {
  border: '1px solid #000',
  padding: '2px 5px',
  textAlign: 'center',
  verticalAlign: 'middle',
};
export const officialTdLeft: CSSProperties = { ...officialTd, textAlign: 'left' };
export const SHADE = '#D9D9D9';
