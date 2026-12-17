import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { DEFAULT_RULES, evaluateAlerts } = createRequire(import.meta.url)('../../server/src/alertRules');

test('alerts use only the uncovered dated part of an issued invoice installment', () => {
  const account={id:'cash',name:'Cash',type:'Checking',currency:'EUR',balance:0};
  const dated={id:'term',label:'Deposit',amount:60,status:'pending',dueDate:'2026-12-12',linkedTransactionId:'receipt'};
  const invoice={id:'inv',type:'invoice',direction:'sent',status:'sent',total:100,currency:'EUR',paymentAccountId:'cash',
    paymentTerms:[dated,{id:'undated',label:'Later',amount:40,status:'pending',dueDate:''}]};
  const receipt={id:'receipt',accountId:'cash',date:'2026-12-11',type:'income',amount:20,currency:'EUR',description:'Payment'};
  const bill={id:'bill',status:'unpaid',type:'payment',accountId:'cash',amount:-45,currency:'EUR',dueDate:'2026-12-13'};
  const low = (tx: typeof receipt & { isReversed?: boolean } = receipt, current=invoice, recurringTransactionOverrides: unknown[] = []) => evaluateAlerts({accounts:[account],transactions:[tx],billsAndPayments:[bill],invoices:[current],recurringTransactionOverrides},
    {...DEFAULT_RULES,lowBalanceFloor:0,lowBalanceDays:7},new Date(2026,11,11)).filter(alert=>alert.kind==='lowBalance').length;
  assert.equal(low(),1);
  assert.equal(low({...receipt,isReversed:true}),0);
  assert.equal(low({...receipt,isReversed:true},{...invoice,status:'draft'}),1);
  assert.equal(low({...receipt,isReversed:true},invoice,[{
    recurringTransactionId:'invoice:inv:term:term',originalDate:'1970-01-01',suppressed:true,
  }]),1);
  assert.equal(low({...receipt,isReversed:true},invoice,[{
    recurringTransactionId:'invoice:inv:term:term',originalDate:'1970-01-01',date:'2026-12-20',
  }]),1);
});

test('alerts reserve direct card and loan payments before invoice receipt allocation', () => {
  const account = { id: 'cash', name: 'Cash', type: 'Checking', currency: 'EUR', balance: 0 };
  const card = { id: 'debt', type: 'Credit Card', currency: 'EUR', settlementAccountId: 'cash', statementStartDate: 1, paymentDate: 20 };
  const loan = { id: 'debt', type: 'Loan', currency: 'EUR', linkedAccountId: 'cash', loanStartDate: '2026-12-01',
    principalAmount: 60, monthlyPayment: 60, duration: 1, interestRate: 0, paymentDayOfMonth: 11 };
  const invoice = { id: 'inv', type: 'invoice', direction: 'sent', status: 'sent', total: 60,
    currency: 'EUR', paymentAccountId: 'cash', dueDate: '2026-12-12', linkedTransactionId: 'receipt' };
  const receipt = { id: 'receipt', accountId: 'debt', currency: 'EUR', type: 'income', amount: 60, date: '2026-12-11',
    category: 'Credit Card Payment', description: 'Payment', loanInstallmentNumber: 1 };
  const bill = { id: 'bill', status: 'unpaid', type: 'payment', accountId: 'cash', amount: -45, currency: 'EUR', dueDate: '2026-12-13' };
  for (const owner of [card, loan]) {
    const alerts = evaluateAlerts({ accounts: [account, owner], transactions: [receipt], billsAndPayments: [bill], invoices: [invoice] },
      { ...DEFAULT_RULES, lowBalanceFloor: 0, lowBalanceDays: 7 }, new Date(2026, 11, 11));
    assert.equal(alerts.filter(alert => alert.kind === 'lowBalance').length, 0, owner.type);
  }
});
