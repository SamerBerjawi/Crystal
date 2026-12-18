import test from 'node:test';
import assert from 'node:assert/strict';
import { detectStatementFormat, parseStatementFile } from '../../utils/statementFormats';

// Synthetic samples written for these tests; no real statements.
const OFX_SGML = `OFXHEADER:100
DATA:OFXSGML
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261201120000[0:GMT]<TRNAMT>-42.50<FITID>A1<NAME>Corner Shop<MEMO>CARD 1234
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261202<TRNAMT>1500.00<FITID>A2<NAME>Employer &amp; Co
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

const CAMT = `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Ntry><Amt Ccy="EUR">12.30</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-12-03</Dt></BookgDt><AcctSvcrRef>R1</AcctSvcrRef>
<NtryDtls><TxDtls><RltdPties><Cdtr><Nm>Bakery</Nm></Cdtr></RltdPties><RmtInf><Ustrd>Bread and coffee</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="USD">20.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><DtTm>2026-12-04T10:00:00</DtTm></BookgDt>
<NtryDtls><TxDtls><RltdPties><Dbtr><Pty><Nm>Friend</Nm></Pty></Dbtr></RltdPties></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">5.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>PDNG</Sts><BookgDt><Dt>2026-12-05</Dt></BookgDt></Ntry>
</Stmt></BkToCstmrStmt></Document>`;

const MT940 = `:20:STATEMENT
:25:NL00BANK0123456789
:28C:1/1
:60F:C261130EUR1000,00
:61:2612011201D42,50NMSCNONREF//B1
:86:Corner Shop?20CARD 1234
:61:261202C1500,NTRFREF2
:86:SALARY DECEMBER
:61:261203RC10,00NMSC
:86:Returned credit
:62F:C261203EUR2447,50
-`;

test('AT-206 format detection', () => {
  assert.equal(detectStatementFormat('x.ofx', ''), 'ofx');
  assert.equal(detectStatementFormat('s.xml', CAMT), 'camt053');
  assert.equal(detectStatementFormat('s.sta', MT940), 'mt940');
  assert.equal(detectStatementFormat('s.csv', 'Date,Amount\n2026-01-01,1'), undefined);
});

test('AT-206 OFX/QFX (SGML): signed amounts, ISO dates, currency, references', () => {
  const p = parseStatementFile('s.qfx', OFX_SGML)!;
  assert.deepEqual(p.data[0], { Date: '2026-12-01', Amount: '-42.50', Currency: 'EUR', Description: 'Corner Shop', Payee: 'Corner Shop', Reference: 'A1' });
  assert.equal(p.data[1].Payee, 'Employer & Co');
  assert.equal(p.data[1].Description, 'Employer & Co');
});

test('AT-206 CAMT.053: debit sign, native currency, booked only', () => {
  const p = parseStatementFile('s.xml', CAMT)!;
  assert.equal(p.data.length, 2);
  assert.equal(p.skippedPending, 1);
  assert.deepEqual(p.data[0], { Date: '2026-12-03', Amount: '-12.30', Currency: 'EUR', Description: 'Bakery', Payee: 'Bakery', Reference: 'R1' });
  assert.deepEqual([p.data[1].Date, p.data[1].Amount, p.data[1].Currency, p.data[1].Payee], ['2026-12-04', '20.00', 'USD', 'Friend']);
});

test('AT-206 MT940: entry date, D/C/RC signs, comma decimals, :86: text', () => {
  const p = parseStatementFile('s.sta', MT940)!;
  assert.deepEqual(p.data.map(r => [r.Date, r.Amount, r.Currency]), [['2026-12-01', '-42.50', 'EUR'], ['2026-12-02', '1500', 'EUR'], ['2026-12-03', '-10.00', 'EUR']]);
  assert.equal(p.data[0].Description, 'Corner Shop CARD 1234');
  assert.equal(p.data[0].Reference, 'B1');
  assert.equal(p.data[1].Reference, 'REF2');
});

test('AT-206 a broken entry keeps its gap for the preview, never a guessed value', () => {
  const p = parseStatementFile('s.ofx', '<OFX><CURDEF>EUR<STMTTRN><TRNAMT>-1.00<NAME>No date</OFX>')!;
  assert.equal(p.data[0].Date, '');
});
