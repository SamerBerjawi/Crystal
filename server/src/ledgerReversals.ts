interface ReversalRow {
  id: string;
  amount: number;
  accountId: string;
  currency: string;
  date: string;
  description?: string;
  category?: string;
  isPending?: boolean;
  isReversed?: boolean;
}

const REVERSAL_DESC_RE = /\b(revers|return|bounc|chargeback|failed|undo|cancel|clawback)/i;

/**
 * Detects transactions that have been reversed (either `tx.isReversed` or paired with an explicit
 * opposite-sign reversal entry on the same account and currency within 14 days).
 */
export const collectReversedTransactionIds = (transactions: readonly ReversalRow[]): Set<string> => {
  const reversed = new Set<string>();
  const byAccount = new Map<string, ReversalRow[]>();
  for (const tx of transactions) {
    if (tx.isReversed) reversed.add(tx.id);
    const list = byAccount.get(tx.accountId);
    if (list) list.push(tx);
    else byAccount.set(tx.accountId, [tx]);
  }
  for (const list of byAccount.values()) {
    const revCandidates = list.filter(t => !t.isPending && REVERSAL_DESC_RE.test(`${t.description || ''} ${t.category || ''}`));
    const paired = new Set<string>();
    for (const rev of revCandidates) {
      const revAmt = Math.abs(rev.amount);
      const revDate = rev.date.slice(0, 10);
      const candidates = list.filter(orig =>
        orig.id !== rev.id &&
        !orig.isPending &&
        (!reversed.has(orig.id) || orig.isReversed) &&
        !paired.has(orig.id) &&
        orig.currency === rev.currency &&
        Math.sign(orig.amount) === -Math.sign(rev.amount) &&
        Math.abs(Math.abs(orig.amount) - revAmt) < 0.01 &&
        orig.date.slice(0, 10) <= revDate &&
        (Date.parse(revDate) - Date.parse(orig.date.slice(0, 10))) <= 14 * 86400000,
      );
      const flagged = candidates.filter(t => t.isReversed);
      const matches = flagged.length ? flagged : candidates;
      if (matches.length === 1) {
        const match = matches[0];
        paired.add(match.id);
        reversed.add(match.id);
        reversed.add(rev.id);
      }
    }
  }
  return reversed;
};

export default { collectReversedTransactionIds };
