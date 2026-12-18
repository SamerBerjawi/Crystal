import test from 'node:test';
import assert from 'node:assert/strict';

import type { InvestmentTransaction, Transaction, Warrant } from '../../types';
import {
  approveTaxCommitment,
  buildAccountantExportPack,
  buildEnhancedTaxPack,
  createTaxEstimate,
  getJurisdictionPolicy,
  resolveTaxResidence,
  sanitizeTaxFilename,
} from '../../utils/taxPackEngine';

test('IR-701 & IR-703 & AT-093 / AT-094: Jurisdiction policy stays evidence-first and defaultCity never overrides residence', () => {
  const resWithCityOnly = resolveTaxResidence({ defaultCity: 'Brussels' });
  assert.equal(resWithCityOnly.effectiveCountryCode, 'XX');
  assert.equal(resWithCityOnly.isSuggestedOnly, true);

  const resConfirmed = resolveTaxResidence({
    userConfirmedCountryCode: 'BE',
    savedTaxCountryCode: 'NL',
    defaultCity: 'Paris',
  });
  assert.equal(resConfirmed.effectiveCountryCode, 'BE');
  assert.equal(resConfirmed.residenceConfirmedByUser, true);

  const policyBe = getJurisdictionPolicy('BE', 2026);
  assert.equal(policyBe.isVerifiedRuleSet, false, 'Unverified Belgian legislation must not be hardcoded as certified tax law');
  assert.equal(policyBe.requiresProfessionalReview, true);
  assert.ok(policyBe.officialSourceUrls.some(u => u.includes('finances.belgium.be')));
});

test('IR-702 & IR-704 & AT-091 / AT-092 / AT-095: Missing acquisition basis stays incomplete, FIFO vs average compared honestly, unknown warrant currency flagged', () => {
  const trades: InvestmentTransaction[] = [
    { id: 'b1', symbol: 'VWCE', name: 'VWCE', quantity: 10, price: 100, currency: 'EUR', date: '2026-01-10', type: 'buy', eventType: 'buy' },
    { id: 'b2', symbol: 'VWCE', name: 'VWCE', quantity: 10, price: 120, currency: 'EUR', date: '2026-02-10', type: 'buy', eventType: 'buy' },
    { id: 's1', symbol: 'VWCE', name: 'VWCE', quantity: 10, price: 130, currency: 'EUR', date: '2026-03-10', type: 'sell', eventType: 'sell' },
    // Missing acquisition basis opening position + sale
    { id: 'op1', symbol: 'MYST', name: 'Mystery Asset', quantity: 5, price: 0, basisKnown: false, currency: 'EUR', date: '2026-01-15', type: 'buy', eventType: 'opening_position' },
    { id: 's2', symbol: 'MYST', name: 'Mystery Asset', quantity: 5, price: 50, currency: 'EUR', date: '2026-04-01', type: 'sell', eventType: 'sell' },
  ];

  const warrants: Warrant[] = [
    {
      id: 'w-unverified',
      isin: 'LEGACY-W',
      name: 'Legacy Grant',
      grantDate: '2026-02-01',
      quantity: 100,
      grantPrice: 12,
      // Intentionally omit grantCurrency -> AT-095
      taxPayments: [
        { id: 'tp1', label: 'Withheld', percentage: 100, amount: 240, dueDate: '2026-02-10', status: 'withheld', currency: 'EUR' },
      ],
    },
  ];

  const txs: Transaction[] = [
    { id: 'inc1', accountId: 'chk', date: '2026-05-01', amount: 3000, currency: 'EUR', description: 'Salary', category: 'Income', type: 'income' },
    { id: 'ded1', accountId: 'chk', date: '2026-06-01', amount: -200, currency: 'EUR', description: 'Red Cross', category: 'Donations', type: 'expense', tagIds: ['tag-char'] },
  ];

  const packFifo = buildEnhancedTaxPack({
    year: 2026,
    countryCode: 'BE',
    userConfirmedCountryCode: 'BE',
    transactions: txs,
    investmentTransactions: trades,
    warrants,
    costBasisMethod: 'fifo',
    deductibleTagIds: ['tag-char'],
    toMain: a => a,
    reportingCurrency: 'EUR',
  });
  const packAvg = buildEnhancedTaxPack({
    year: 2026,
    countryCode: 'BE',
    userConfirmedCountryCode: 'BE',
    transactions: txs,
    investmentTransactions: trades,
    warrants,
    costBasisMethod: 'average',
    deductibleTagIds: ['tag-char'],
    toMain: a => a,
    reportingCurrency: 'EUR',
  });

  // AT-092: Same underlying facts produce FIFO gain 300 vs Average Cost gain 200 on VWCE
  const vwceFifo = packFifo.summary.sales.find(s => s.symbol === 'VWCE')!;
  const vwceAvg = packAvg.summary.sales.find(s => s.symbol === 'VWCE')!;
  assert.equal(vwceFifo.gain, 300);
  assert.equal(vwceAvg.gain, 200);

  // AT-091: MYST disposal marked incomplete basis
  assert.equal(packFifo.incompleteBasisCount, 1);
  assert.equal(packFifo.incompleteSales[0].symbol, 'MYST');

  // AT-095: Legacy warrant preserves missing currency
  assert.equal(packFifo.warrantGrants[0].currencyUnverified, true);
  assert.ok(packFifo.unresolvedAssumptions.some(a => a.includes('missing a verified grant currency')));
});

test('IR-705 & IR-706 & AT-096 / AT-097 / AT-098: Tax estimates stay out of forecast, warrant tax dedup works, and accountant export is safe & scoped', () => {
  const estimate = createTaxEstimate({
    id: 'est-2026',
    taxYear: 2026,
    countryCode: 'BE',
    estimatedTaxAmount: 1500,
    currency: 'EUR',
    basisNote: 'Preliminary estimate',
  });
  assert.equal(estimate.projectsIntoForecast, false);

  const existingWarrant: Warrant = {
    id: 'w-1',
    isin: 'ACME',
    name: 'ACME Grant',
    grantDate: '2026-01-15',
    quantity: 100,
    grantPrice: 10,
    grantCurrency: 'EUR',
    taxPayments: [
      { id: 'term-1', label: 'Installment 1', percentage: 100, amount: 250, dueDate: '2026-10-15', status: 'pending', currency: 'EUR' },
    ],
  };

  // AT-096: Unapproved tax commitment refused
  assert.throws(() =>
    approveTaxCommitment(
      { id: 't-new', description: 'Personal tax', amount: 400, currency: 'EUR', dueDate: '2026-11-01', accountId: 'chk', userApproved: false },
      [],
      [existingWarrant]
    )
  );

  // AT-097: Tax commitment linked to an existing warrant installment skips duplicate creation
  const dedupWarrant = approveTaxCommitment(
    {
      id: 't-dup',
      description: 'Duplicate warrant tax',
      amount: 250,
      currency: 'EUR',
      dueDate: '2026-10-15',
      accountId: 'chk',
      relatedWarrantId: 'w-1',
      relatedTermId: 'term-1',
      userApproved: true,
    },
    [],
    [existingWarrant]
  );
  assert.equal(dedupWarrant.created, false);
  assert.equal(dedupWarrant.bills.length, 0);

  // AT-098: Filename traversal sanitization & scoped year export
  assert.equal(sanitizeTaxFilename('../../etc/passwd'), 'etc_passwd');
  const pack = buildEnhancedTaxPack({
    year: 2026,
    countryCode: 'BE',
    userConfirmedCountryCode: 'BE',
    transactions: [],
    investmentTransactions: [],
    warrants: [existingWarrant],
    toMain: a => a,
    reportingCurrency: 'EUR',
  });
  const exported = buildAccountantExportPack({
    pack,
    documents: [
      { id: 'd1', originalName: '../../2026-receipt.pdf', taxYear: 2026, category: 'deductible' },
      { id: 'd2', originalName: '2025-old.pdf', taxYear: 2025, category: 'income' },
    ],
    generatedAtIso: '2026-12-01T10:00:00Z',
  });
  assert.equal(exported.documents.length, 1);
  assert.equal(exported.documents[0].safeFilename, '2026-receipt.pdf');
  assert.ok(exported.disclaimer.includes('not a filed tax return'));
});
