import test from 'node:test';
import assert from 'node:assert/strict';
import { lenderRowsToOverrides, parseLenderSchedule } from '../../utils/lenderSchedule';

const schedule = [
  { paymentNumber: 1, date: '2026-01-31', status: 'Paid' as const },
  { paymentNumber: 2, date: '2026-02-28', status: 'Upcoming' as const },
  { paymentNumber: 3, date: '2026-03-31', status: 'Upcoming' as const },
];

test('A80/TX-002 decimal comma with spaces is read exactly (it used to split on the comma)', () => {
  const [row] = parseLenderSchedule('2 1650,00 1151,35 498,65', schedule);
  assert.deepEqual([row.error, row.totalPayment, row.principal, row.interest], [undefined, 1650, 1151.35, 498.65]);
});

test('dot-decimal CSV, tabs and semicolons still work', () => {
  const rows = parseLenderSchedule('2,1650.00,1151.35,498.65\n3\t1.650,00\t1.152,10\t497,90\n', schedule);
  assert.deepEqual(rows.map(r => [r.paymentNumber, r.totalPayment, r.principal, r.interest, r.error]), [[2, 1650, 1151.35, 498.65, undefined], [3, 1650, 1152.1, 497.9, undefined]]);
});

test('a lender CSV with a header maps columns by name, finds the installment by date, and checks P + I + fees = total', () => {
  const csv = 'Date;Payment;Principal;Interest;Fees;Remaining principal\n28/02/2026;1 660,00;1 151,35;498,65;10,00;118 000,00\n31/03/2026;1 650,00;1 200,00;400,00;;117 000,00';
  const [ok, bad] = parseLenderSchedule(csv, schedule);
  assert.deepEqual([ok.paymentNumber, ok.totalPayment, ok.principal, ok.interest, ok.error], [2, 1650, 1151.35, 498.65, undefined]);
  assert.match(ok.notes.join(), /fees 10.00 not stored/);
  assert.match(bad.error ?? '', /is not the total/);
});

test('A84 missing interest column: never invented, the preview says how it is worked out', () => {
  const [row] = parseLenderSchedule('No;Date;Total;Principal\n2;28.02.2026;1650,00;1151,35', schedule);
  assert.equal(row.interest, undefined);
  assert.match(row.notes.join(), /interest not in the file/);
  assert.deepEqual(lenderRowsToOverrides([row]), { 2: { totalPayment: 1650, principal: 1151.35 } });
});

test('paid installments keep what was recorded; unknown numbers and dates are refused', () => {
  const rows = parseLenderSchedule('1 1650 1100 550\n9 1650 1100 550\nDate;Total\n', schedule);
  assert.match(rows[0].error ?? '', /already paid/);
  assert.match(rows[1].error ?? '', /not in this loan's schedule/);
  const byDate = parseLenderSchedule('Date;Total\n15/02/2026;1650', schedule);
  assert.match(byDate[0].error ?? '', /no payment is due on 2026-02-15/);
  assert.deepEqual(lenderRowsToOverrides(rows), {});
});

test('AT-803 a huge paste is refused before parsing', () => {
  const rows = parseLenderSchedule(Array.from({ length: 5000 }, (_, i) => `${i + 1};2027-01-01;100;90;10`).join('\n'), []);
  assert.equal(rows.length, 1);
  assert.match(rows[0].error ?? '', /More than 2000 lines/);
});

test('AT-803 blank lines never let a long paste through cut short', () => {
  const lines = Array.from({ length: 2500 }, (_, i) => (i % 2 ? '' : `${i + 1};2027-01-01;100;90;10`));
  const rows = parseLenderSchedule([...lines, ...Array.from({ length: 1000 }, (_, i) => `${i + 1};2027-01-01;100;90;10`)].join('\n'), []);
  assert.equal(rows.length, 1);
  assert.match(rows[0].error ?? '', /More than 2000 lines/);
});
