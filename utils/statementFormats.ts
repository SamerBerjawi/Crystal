/*
 * Bank statement files (AT-206): OFX/QFX, ISO 20022 CAMT.053 and SWIFT MT940. Each is read into the same rows the CSV
 * path produces (fixed headers, ISO dates, signed amounts, native currency), so the import wizard's mapping, checks,
 * duplicate handling and preview apply unchanged. Deterministic text parsing only; a row missing a date or amount is
 * kept with the gap so the preview flags it for you, never guessed. Pending entries are left out and counted.
 * XLSX and PDF statements are not read: they would need a new dependency (see the A&T 3.0 roadmap, AT-206).
 */

export type StatementFormat = 'ofx' | 'camt053' | 'mt940';
export const STATEMENT_HEADERS = ['Date', 'Amount', 'Currency', 'Description', 'Payee', 'Reference'] as const;
type Row = Record<(typeof STATEMENT_HEADERS)[number], string>;
export interface ParsedStatement { format: StatementFormat; headers: string[]; data: Row[]; skippedPending: number }

const iso = (y: string, m: string, d: string) => `${y}-${m}-${d}`;
const clean = (text?: string) => (text ?? '').replace(/\s+/g, ' ').trim();
const decode = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export function detectStatementFormat(fileName: string, text: string): StatementFormat | undefined {
  const head = text.slice(0, 4000);
  if (/<OFX>|OFXHEADER|<STMTTRN>/i.test(head) || /\.(ofx|qfx)$/i.test(fileName)) return 'ofx';
  if (/camt\.053/i.test(head) || /<BkToCstmrStmt>/.test(head)) return 'camt053';
  if (/^:20:/m.test(head) && /^:61:/m.test(text)) return 'mt940';
  return undefined;
}

/** OFX 1.x (SGML, unclosed tags) and 2.x (XML). */
export function parseOfx(text: string): ParsedStatement {
  const tag = (block: string, name: string) => decode(clean(new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(block)?.[1]));
  const currency = tag(text, 'CURDEF');
  const data = [...text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|<\/OFX>|$)/gi)].map(([, block]) => {
    const posted = /^(\d{4})(\d{2})(\d{2})/.exec(tag(block, 'DTPOSTED'));
    const name = tag(block, 'NAME') || tag(block, 'PAYEE');
    return {
      Date: posted ? iso(posted[1], posted[2], posted[3]) : '',
      Amount: tag(block, 'TRNAMT').replace(',', '.'),
      Currency: tag(block, 'CURRENCY') || tag(block, 'ORIGCURRENCY') || currency,
      // The wizard files Description as merchant and description, so the payee goes first when the bank gives one.
      Description: name || tag(block, 'MEMO'),
      Payee: name,
      Reference: tag(block, 'FITID'),
    };
  });
  return { format: 'ofx', headers: [...STATEMENT_HEADERS], data, skippedPending: 0 };
}

/** ISO 20022 bank-to-customer statement (camt.053), any version. Booked entries only. */
export function parseCamt053(text: string): ParsedStatement {
  const first = (block: string, path: string[]) => {
    let scope = block;
    for (const name of path) {
      const m = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(scope);
      if (!m) return '';
      scope = m[1];
    }
    return decode(clean(scope));
  };
  let skippedPending = 0;
  const data: Row[] = [];
  for (const [, entry] of text.matchAll(/<(?:\w+:)?Ntry>([\s\S]*?)<\/(?:\w+:)?Ntry>/g)) {
    const status = first(entry, ['Sts', 'Cd']) || first(entry, ['Sts']);
    if (status && status !== 'BOOK') { skippedPending += 1; continue; }
    const amount = /<(?:\w+:)?Amt[^>]*Ccy="([A-Z]{3})"[^>]*>([^<]+)</.exec(entry);
    const debit = first(entry, ['CdtDbtInd']) === 'DBIT';
    const date = (first(entry, ['BookgDt', 'Dt']) || first(entry, ['BookgDt', 'DtTm'])).slice(0, 10);
    const party = debit ? first(entry, ['RltdPties', 'Cdtr', 'Nm']) || first(entry, ['RltdPties', 'Cdtr', 'Pty', 'Nm']) : first(entry, ['RltdPties', 'Dbtr', 'Nm']) || first(entry, ['RltdPties', 'Dbtr', 'Pty', 'Nm']);
    const text = first(entry, ['RmtInf', 'Ustrd']) || first(entry, ['AddtlNtryInf']) || first(entry, ['AddtlTxInf']);
    data.push({
      Date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
      Amount: amount ? `${debit ? '-' : ''}${clean(amount[2])}` : '',
      Currency: amount?.[1] ?? '',
      Description: party || text,
      Payee: party,
      Reference: first(entry, ['AcctSvcrRef']) || first(entry, ['NtryRef']) || first(entry, ['EndToEndId']),
    });
  }
  return { format: 'camt053', headers: [...STATEMENT_HEADERS], data, skippedPending };
}

/** SWIFT MT940: one :61: line per entry, its :86: text, currency from the opening balance (:60F:/:60M:). */
export function parseMt940(text: string): ParsedStatement {
  const data: Row[] = [];
  let currency = '';
  const lines = text.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const opening = /^:60[FM]:[CD]\d{6}([A-Z]{3})/.exec(line);
    if (opening) { currency = opening[1]; continue; }
    if (!line.startsWith(':61:')) continue;
    // YYMMDD [MMDD] (C|D|RC|RD) [funds code] amount N... [reference][//bank ref]
    const m = /^:61:(\d{2})(\d{2})(\d{2})(?:\d{4})?(R?[CD])[A-Z]?(\d+(?:,\d*)?)\w{4}([^/\n]*)(?:\/\/(.*))?/.exec(line);
    let info = '';
    for (let j = i + 1; j < lines.length && !/^:\d{2}[A-Z]?:/.test(lines[j]) && !lines[j].startsWith('-'); j += 1) info += ` ${lines[j]}`;
    const next = lines.findIndex((l, k) => k > i && /^:\d{2}[A-Z]?:/.test(l));
    if (next > 0 && lines[next].startsWith(':86:')) {
      info = lines[next].slice(4);
      for (let j = next + 1; j < lines.length && !/^:\d{2}[A-Z]?:/.test(lines[j]) && !lines[j].startsWith('-'); j += 1) info += ` ${lines[j]}`;
    }
    const year = m ? (Number(m[1]) < 70 ? `20${m[1]}` : `19${m[1]}`) : '';
    // RC (reversal of credit) takes money out, RD (reversal of debit) brings it back.
    const out = m ? m[4] === 'D' || m[4] === 'RC' : false;
    const description = clean(info.replace(/\?\d{2}/g, ' '));
    data.push({
      Date: m ? iso(year, m[2], m[3]) : '',
      Amount: m ? `${out ? '-' : ''}${m[5].replace(',', '.').replace(/\.$/, '')}` : '',
      Currency: currency,
      Description: description,
      Payee: '',
      Reference: m ? clean(m[6] === 'NONREF' ? m[7] : m[6] || m[7]) : '',
    });
  }
  return { format: 'mt940', headers: [...STATEMENT_HEADERS], data, skippedPending: 0 };
}

export function parseStatementFile(fileName: string, text: string): ParsedStatement | undefined {
  const format = detectStatementFormat(fileName, text);
  if (format === 'ofx') return parseOfx(text);
  if (format === 'camt053') return parseCamt053(text);
  if (format === 'mt940') return parseMt940(text);
  return undefined;
}
