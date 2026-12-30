import { useState, type CSSProperties, type ReactNode } from 'react';
import { FileText } from 'lucide-react';
import { SCHOOL_NAME, SCHOOL_AFFILIATION } from '../../config/siteLinks';
import { exportElementToOfficialDocx } from '../../utils/officialDocx';
import { toast } from '../GlobalToast';
import {
  OFFICIAL_DATE_LINE,
  OFFICIAL_DATE_LINE_COMPACT,
  OFFICIAL_DOTS,
  OFFICIAL_DOTS_COMPACT,
  type Signer,
} from './officialStyles';

// Shared building blocks for printed & Word-exported official school documents.
// Standards (สกิลเอกสารราชการโรงเรียน):
// - A4 Portrait default (left 3cm, right 2cm, top/bottom 2cm), A4 Landscape only for wide tables
// - TH Sarabun New (fallback TH SarabunPSK / Sarabun), 16pt body
// - Black & white, black-ruled tables, grey shading (.shade) only for holidays/totals
// - Signature block: ลงชื่อ / ตำแหน่ง / วันที่ aligned flush-left on the exact same vertical line

export function OfficialDocument({ children, landscape = false, style, className = '', id }: {
  children: ReactNode;
  landscape?: boolean;
  style?: CSSProperties;
  className?: string;
  id?: string;
}) {
  return (
    <div
      id={id}
      className={`official-doc print-area ${landscape ? 'official-landscape' : 'official-portrait'}${className ? ` ${className}` : ''}`}
      style={style}
    >
      {children}
    </div>
  );
}

/** Logo, document title, school and affiliation, then any extra lines (class, month, ...). */
export function OfficialHeader({ title, lines = [], showLogo = true }: {
  title: ReactNode;
  lines?: ReactNode[];
  showLogo?: boolean;
}) {
  return (
    <div className="official-header">
      {showLogo && (
        <img
          src={`${import.meta.env.BASE_URL}images/school-logo.png`}
          alt="ตราโรงเรียน"
          className="official-logo"
        />
      )}
      <div className="official-title">{title}</div>
      <div className="official-subtitle">{SCHOOL_NAME} {SCHOOL_AFFILIATION}</div>
      {lines.map((line, i) => <div key={i} className="official-line">{line}</div>)}
    </div>
  );
}

/**
 * Thai official signature block (สกิลเอกสารราชการโรงเรียน ข้อ 3):
 *   ลงชื่อ........................................
 *         (........................................)
 *   ตำแหน่ง........................................
 *   วันที่.........เดือน.........................พ.ศ.............
 * All left edges of ลงชื่อ / ตำแหน่ง / วันที่ align cleanly on the same vertical line.
 */
export function SignatureBlock({ signers, columns }: { signers: Signer[]; columns?: number }) {
  const cols = columns ?? (signers.length === 4 ? 2 : Math.min(Math.max(1, signers.length), 3));
  const anyApproval = signers.some(s => !!s.approvalLine);
  const compact = cols >= 3;
  const dots = compact ? OFFICIAL_DOTS_COMPACT : OFFICIAL_DOTS;
  // '(' + ')' ≈ 2.35 dots in TH Sarabun New, so trim 3 dots for blank parenthesized placeholder
  const blankNameDots = dots.slice(3);
  const defaultDateLine = compact ? OFFICIAL_DATE_LINE_COMPACT : OFFICIAL_DATE_LINE;
  return (
    <div
      className={`official-signatures${compact ? ' official-signatures-3' : ''}`}
      style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}
    >
      {signers.map((s, i) => {
        const cleanName = (s.name || '').trim();
        const posLabel = (s.position || s.role || '').trim();
        const posLine = posLabel
          ? (posLabel.startsWith('ตำแหน่ง') ? posLabel : `ตำแหน่ง ${posLabel}`)
          : `ตำแหน่ง${dots}`;
        const showDate = s.showDate !== false;
        return (
          <div key={i} className="official-signer">
            <div className="official-signer-inner">
              {anyApproval && (
                <div className="official-signer-approval">{s.approvalLine || '\u00A0'}</div>
              )}
              <div className="official-signer-head">
                <span className="official-signer-prefix">ลงชื่อ</span>
                <span className="official-signer-dots">{dots}</span>
                <span aria-hidden="true" />
                <span className="official-signer-name">({cleanName || blankNameDots})</span>
              </div>
              <div className="official-signer-pos">{posLine}</div>
              {showDate && (
                <div className="official-signer-date">
                  {s.dateText || defaultDateLine}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Reusable Word (.docx) download button paired alongside every official Print button. */
export function WordExportButton({
  fileName,
  selector = '.official-doc, .print-area',
  landscape,
  label = 'ดาวน์โหลด Word',
  style,
  className = '',
  disabled = false,
  onBeforeExport,
}: {
  fileName: string;
  selector?: string;
  landscape?: boolean;
  label?: string;
  style?: CSSProperties;
  className?: string;
  disabled?: boolean;
  onBeforeExport?: () => Promise<boolean | void> | boolean | void;
}) {
  const [busy, setBusy] = useState(false);

  const handleClick = async () => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      if (onBeforeExport) {
        const proceed = await onBeforeExport();
        if (proceed === false) return;
        await new Promise(r => setTimeout(r, 80));
      }
      const ok = await exportElementToOfficialDocx(selector, { fileName, landscape });
      if (ok) {
        toast.success(`ดาวน์โหลด ${fileName}.docx เรียบร้อย`);
      } else {
        toast.warn('ไม่พบพื้นที่เอกสารสำหรับส่งออก Word');
      }
    } catch (err) {
      console.error('Word export error:', err);
      toast.error('สร้างไฟล์ Word ไม่สำเร็จ กรุณาลองใหม่');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={busy || disabled}
      className={className}
      style={{
        background: '#1D4ED8',
        color: '#FFFFFF',
        border: 'none',
        borderRadius: 8,
        padding: '8px 14px',
        fontWeight: 800,
        fontSize: '0.85rem',
        cursor: busy || disabled ? 'wait' : 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        opacity: busy || disabled ? 0.7 : 1,
        ...style,
      }}
    >
      <FileText size={15} />
      {busy ? 'กำลังสร้าง Word…' : label}
    </button>
  );
}
