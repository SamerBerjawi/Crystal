// Shared by the browser and the server's planning views. Older exports used an
// array index in the bill ID. Match those by their financial terms within one warrant.
interface TaxTerm { id?: string; amount?: number; dueDate?: string; accountId?: string }
interface TaxWarrant<T> { id?: string; taxAccountId?: string; taxPayments?: T[] }
interface LegacyBill extends TaxTerm { warrantId?: string; type?: string; currency?: string; toAccountId?: string }

export function warrantBillMatches<B extends LegacyBill, T extends TaxTerm, W extends TaxWarrant<T>>(
  bills: readonly B[], warrants: readonly W[], currency: string, defaultAccount: string,
) {
  const matches = new Map<B, { warrant?: W; term?: T }>();
  const owners = new Map<T, B[]>();
  const billIdCounts = new Map<string | undefined, number>();
  for (const bill of bills) billIdCounts.set(bill.id, (billIdCounts.get(bill.id) ?? 0) + 1);
  for (const bill of bills) {
    const possible = warrants.filter(w => w.id && (bill.warrantId === w.id ||
      bill.id?.startsWith(`bill-tax-${w.id}-`) || bill.id?.startsWith(`warrant-tax-${w.id}-`)));
    if (!possible.length && !bill.warrantId && !/^(?:bill-tax|warrant-tax)-/.test(bill.id ?? '')) continue;
    const warrant = possible.length === 1 ? possible[0] : undefined;
    matches.set(bill, { warrant });
    if (!warrant || (bill.warrantId && bill.warrantId !== warrant.id)) continue;
    const terms = Array.isArray(warrant.taxPayments) ? warrant.taxPayments.filter(t => t && typeof t === 'object') : [];
    const named = terms.filter(t => bill.id === `warrant-tax-${warrant.id}-${t.id}` || bill.id === `bill-tax-${warrant.id}-${t.id}`);
    const candidates = named.length ? named : terms.filter(t => bill.dueDate === t.dueDate && bill.amount === -(t.amount ?? 0));
    if (candidates.length !== 1) continue;
    const term = candidates[0];
    const group = owners.get(term) ?? [];
    group.push(bill);
    owners.set(term, group);
    if (!term.id || terms.filter(t => t.id === term.id).length !== 1 || billIdCounts.get(bill.id) !== 1 ||
        bill.type !== 'payment' || bill.toAccountId || bill.currency !== currency || !bill.dueDate ||
        bill.dueDate !== term.dueDate || !(Number(term.amount) > 0) || bill.amount !== -Number(term.amount) ||
        (bill.accountId && bill.accountId !== (term.accountId || warrant.taxAccountId || defaultAccount))) continue;
    matches.set(bill, { warrant, term });
  }
  for (const group of owners.values()) {
    if (group.length > 1) for (const bill of group) matches.get(bill)!.term = undefined;
  }
  return matches;
}

export default { warrantBillMatches };
