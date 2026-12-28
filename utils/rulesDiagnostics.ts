import type { TransactionRule } from '../types';
import { applyRules, isAlwaysFile, ordinaryRules, type RuleResult } from './rules';

export interface RuleConflict {
  key: string;
  term: string;
  rules: TransactionRule[];
  categories: string[];
}

const targetCategoryOf = (rule: TransactionRule): string | undefined =>
  rule.actions.find(action => action.field === 'category')?.value?.trim() || undefined;

/**
 * Finds active rules that match the same merchant or keyword text with different target categories.
 */
export function findRuleConflicts(rules: readonly TransactionRule[]): RuleConflict[] {
  const byTerm = new Map<string, { term: string; rules: TransactionRule[] }>();
  for (const rule of rules) {
    if (!rule.isActive) continue;
    const cat = targetCategoryOf(rule);
    if (!cat) continue;
    for (const cond of rule.conditions) {
      if ((cond.field !== 'merchant' && cond.field !== 'description') || !cond.value) continue;
      if (cond.operator !== 'equals' && cond.operator !== 'contains' && cond.operator !== 'starts_with') continue;
      const rawTerm = String(cond.value).trim();
      const norm = rawTerm.toLowerCase();
      if (!norm) continue;
      const group = byTerm.get(norm);
      if (group) {
        if (!group.rules.some(existing => existing.id === rule.id)) group.rules.push(rule);
      } else {
        byTerm.set(norm, { term: rawTerm, rules: [rule] });
      }
    }
  }

  const conflicts: RuleConflict[] = [];
  for (const [key, entry] of byTerm) {
    const categories = Array.from(
      new Set(entry.rules.map(targetCategoryOf).filter((cat): cat is string => Boolean(cat))),
    );
    if (entry.rules.length > 1 && categories.length > 1) {
      conflicts.push({ key, term: entry.term, rules: entry.rules, categories });
    }
  }
  return conflicts;
}

/** Runs the live rule engine on a sample merchant/description to show which rule wins. */
export function testRulePriority(
  sampleText: string,
  rules: readonly TransactionRule[],
): { result: RuleResult; filingRule?: TransactionRule; ordinaryRule?: TransactionRule } | null {
  const text = sampleText.trim();
  if (!text) return null;
  const active = [...rules].filter(r => r.isActive);
  const result = applyRules(
    { description: text, merchant: text, category: 'Uncategorized', amount: -10, type: 'expense' },
    active,
  );
  const filingRule = result.filingRuleId ? active.find(r => r.id === result.filingRuleId && isAlwaysFile(r)) : undefined;
  const ordinaryRule = result.appliedRuleId ? ordinaryRules(active).find(r => r.id === result.appliedRuleId) : undefined;
  return { result, filingRule, ordinaryRule };
}

/** Creates a duplicate ordinary rule ready for editing or saving. */
export function duplicateRule(rule: TransactionRule, newId: string): TransactionRule {
  return {
    ...rule,
    id: newId,
    kind: undefined,
    name: `${rule.name} (copy)`,
    conditions: rule.conditions.map(c => ({ ...c })),
    actions: rule.actions.map(a => ({ ...a })),
  };
}
