import test from 'node:test';
import assert from 'node:assert/strict';
import type { Warrant } from '../../types';
import {
  equivalentUnitLabel,
  propertyMonthlyCashFlow,
  realPurchasingPower,
  vehicleChangeSummary,
  vehicleCostPerKmBreakdown,
  warrantAfterTaxSummary,
} from '../../utils/assetAccountHelpers';

test('vehicleChangeSummary distinguishes appreciating vehicles from depreciating ones', () => {
  const loss = vehicleChangeSummary(20000, 16000, 24);
  assert.equal(loss.isGain, false);
  assert.equal(loss.delta, -4000);
  assert.equal(loss.annualPct, 10);

  const gain = vehicleChangeSummary(20000, 22000, 24);
  assert.equal(gain.isGain, true);
  assert.equal(gain.delta, 2000);
  assert.equal(gain.annualPct, 5);
});

test('vehicleCostPerKmBreakdown splits running costs and depreciation safely', () => {
  const res = vehicleCostPerKmBreakdown(1500, 3000, 10000);
  assert.equal(res.runningPerKm, 0.15);
  assert.equal(res.depreciationPerKm, 0.3);
  assert.equal(res.totalPerKm, 0.45);
  assert.equal(vehicleCostPerKmBreakdown(1000, 500, 0).totalPerKm, null);
});

test('propertyMonthlyCashFlow uses safe decimal math', () => {
  assert.equal(propertyMonthlyCashFlow({ monthlyRent: 1500, monthlyMortgage: 950.25, yearlyCosts: 1200 }), 449.75);
  assert.equal(propertyMonthlyCashFlow({ monthlyRent: 1000, monthlyMortgage: 900, yearlyCosts: 2400 }), -100);
});

test('warrantAfterTaxSummary computes pre-tax, tax, after-tax gain and return %', () => {
  const grants: Warrant[] = [
    { id: 'w1', isin: 'BE000', name: 'Warrant', grantDate: '2026-01-10', quantity: 100, grantPrice: 10, currency: 'EUR', taxAmount: 300 } as Warrant,
    { id: 'w2', isin: 'BE000', name: 'Warrant', grantDate: '2026-06-10', quantity: 50, grantPrice: 12, currency: 'EUR', taxAmount: 100 } as Warrant,
  ];
  const res = warrantAfterTaxSummary(grants, 15);
  assert.equal(res.units, 150);
  assert.equal(res.grantBasis, 1600);
  assert.equal(res.marketValue, 2250);
  assert.equal(res.taxTotal, 400);
  assert.equal(res.preTaxGain, 650);
  assert.equal(res.afterTaxGain, 250);
  assert.equal(res.afterTaxReturnPct, 15.63);
});

test('realPurchasingPower and equivalentUnitLabel handle edge cases', () => {
  assert.equal(realPurchasingPower(100000, 2, 10), 82034.83);
  assert.equal(realPurchasingPower(100000, 0, 10), 100000);
  assert.equal(equivalentUnitLabel(1, 'Coffee', 'coffees'), 'coffee');
  assert.equal(equivalentUnitLabel(2, 'Coffee', 'coffees'), 'coffees');
});
