import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceSourceHref } from '../../utils/eventDetail';

test('invoice forecast events open the exact encoded source invoice', () => {
  const href = invoiceSourceHref({ invoiceId: 'inv & + 1' });
  assert.equal(href, '/invoices?invoice=inv%20%26%20%2B%201');
  assert.equal(new URL(href!, 'https://crystal.test').searchParams.get('invoice'), 'inv & + 1');
  assert.equal(invoiceSourceHref({}), undefined);
});
