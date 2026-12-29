import React, { useMemo, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Category, Page } from '../types';
import CategoryItem from '../components/CategoryItem';
import CategoryModal from '../components/CategoryModal';
import SettingsSubpageHeader from '../components/SettingsSubpageHeader';
import { Button } from '../components/ui/Actions';
import { TextInput } from '../components/ui/Fields';
import { ConfirmDialog } from '../components/ui/Overlays';
import SegmentedControl from '../components/ui/SegmentedControl';
import { EmptyState } from '../components/ui/States';
import { addSubCategory, DropPosition, filterCategories, moveCategory, removeCategory, shiftCategory, updateCategory } from '../utils/categoryTree';
import { collectCategorySubtreeNames, findCategoryWithParent } from '../utils/categoryRefactor';
import { useTransactionsContext } from '../contexts/DomainProviders';
import { useBudgetsContext, useScheduleContext } from '../contexts/FinancialDataContext';

type Classification = 'income' | 'expense';

interface EditState {
  mode: 'add' | 'edit';
  category: Category | null;
  parentId?: string;
  classification: Classification;
}

interface CategoriesProps {
  incomeCategories: Category[];
  setIncomeCategories: React.Dispatch<React.SetStateAction<Category[]>>;
  expenseCategories: Category[];
  setExpenseCategories: React.Dispatch<React.SetStateAction<Category[]>>;
  setCurrentPage: (page: Page) => void;
  onRenameCategory?: (oldName: string, newName: string) => void;
  onDeleteCategory?: (deletedCategory: Category, fallbackName: string) => void;
}

const countSubCategories = (categories: Category[]) => categories.reduce((sum, category) => sum + (category.subCategories?.length || 0), 0);

const flattenCategoryNames = (categories: Category[]): string[] =>
  categories.flatMap(cat => [cat.name, ...flattenCategoryNames(cat.subCategories ?? [])]);

const Categories: React.FC<CategoriesProps> = ({
  incomeCategories,
  setIncomeCategories,
  expenseCategories,
  setExpenseCategories,
  setCurrentPage,
  onRenameCategory,
  onDeleteCategory,
}) => {
  const { transactions } = useTransactionsContext();
  const { budgets } = useBudgetsContext();
  const { recurringTransactions } = useScheduleContext();
  const [activeTab, setActiveTab] = useState<Classification>('expense');
  const [editing, setEditing] = useState<EditState | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: DropPosition } | null>(null);

  const setterFor = (classification: Classification) => (classification === 'income' ? setIncomeCategories : setExpenseCategories);
  const setActive = setterFor(activeTab);
  const list = activeTab === 'income' ? incomeCategories : expenseCategories;
  const visible = useMemo(() => filterCategories(list, search), [list, search]);
  const allCategoryNames = useMemo(
    () => [...flattenCategoryNames(expenseCategories), ...flattenCategoryNames(incomeCategories)],
    [expenseCategories, incomeCategories],
  );
  const editingIsSubCategory = useMemo(
    () => (editing?.mode === 'edit' && editing.category ? Boolean(findCategoryWithParent(list, editing.category.id)?.parent) : false),
    [editing, list],
  );
  const deletingImpact = useMemo(() => {
    if (!deletingId) return null;
    const found = findCategoryWithParent(list, deletingId);
    if (!found) return null;
    const names = collectCategorySubtreeNames(found.category);
    const subCount = Math.max(0, names.size - 1);
    const txCount = transactions.filter(tx => names.has(tx.category)).length;
    const budgetCount = budgets.filter(b => names.has(b.categoryName)).length;
    const recurringCount = recurringTransactions.filter(rt => rt.category && names.has(rt.category)).length;
    const fallback = found.parent?.name || 'Uncategorized';
    return { name: found.category.name, subCount, txCount, budgetCount, recurringCount, fallback };
  }, [deletingId, list, transactions, budgets, recurringTransactions]);

  const save = (saved: Category, parentId?: string) => {
    const setCategories = setterFor(saved.classification);
    if (saved.id) {
      const oldNode = editing?.category;
      const oldName = oldNode?.name;
      const oldClassification = editing?.classification ?? saved.classification;
      if (oldClassification !== saved.classification) {
        const setOldCategories = setterFor(oldClassification);
        setOldCategories(prev => removeCategory(prev, saved.id));
        setCategories(prev => [...prev, { ...saved, subCategories: oldNode?.subCategories ?? saved.subCategories ?? [] }]);
      } else {
        setCategories(prev => updateCategory(prev, saved.id, saved));
      }
      if (oldName && oldName !== saved.name) {
        onRenameCategory?.(oldName, saved.name);
      }
    } else {
      const created = { ...saved, id: `cat-${uuidv4()}` };
      setCategories(prev => (parentId ? addSubCategory(prev, parentId, created) : [...prev, created]));
    }
    setEditing(null);
  };

  const handleConfirmDelete = () => {
    if (!deletingId) return;
    const found = findCategoryWithParent(list, deletingId);
    if (found) {
      const fallback = found.parent?.name || 'Uncategorized';
      onDeleteCategory?.(found.category, fallback);
    }
    setActive(prev => removeCategory(prev, deletingId));
    setDeletingId(null);
  };

  const endDrag = () => { setDraggedId(null); setDropTarget(null); };
  const drop = () => {
    if (draggedId && dropTarget) setActive(prev => moveCategory(prev, draggedId, dropTarget.id, dropTarget.position));
    endDrag();
  };

  return (
    <div className="space-y-6">
      <SettingsSubpageHeader
        title="Categories"
        setCurrentPage={setCurrentPage}
        stats={[
          { label: 'Expense', icon: 'arrow-up-right-01', value: expenseCategories.length },
          { label: 'Income', icon: 'arrow-down-left-01', value: incomeCategories.length },
          { label: 'Sub-categories', icon: 'folder-01', value: countSubCategories(expenseCategories) + countSubCategories(incomeCategories) },
        ]}
        actions={<Button icon="add-01" onPress={() => setEditing({ mode: 'add', category: null, classification: activeTab })}>New category</Button>}
      />

      {editing && (
        <CategoryModal
          isOpen
          onClose={() => setEditing(null)}
          onSave={save}
          category={editing.category}
          parentId={editing.parentId}
          isSubCategory={editingIsSubCategory}
          existingNames={allCategoryNames}
          mode={editing.mode}
          classification={editing.classification}
        />
      )}
      <ConfirmDialog
        isOpen={!!deletingId}
        onClose={() => setDeletingId(null)}
        onConfirm={handleConfirmDelete}
        title={deletingImpact ? `Delete "${deletingImpact.name}"?` : 'Delete this category?'}
        message={deletingImpact
          ? [
            deletingImpact.subCount > 0 ? `${deletingImpact.subCount} sub-${deletingImpact.subCount === 1 ? 'category' : 'categories'} will also be removed.` : '',
            deletingImpact.txCount > 0 ? `${deletingImpact.txCount} ${deletingImpact.txCount === 1 ? 'transaction' : 'transactions'} will move to ${deletingImpact.fallback}.` : '',
            deletingImpact.budgetCount > 0 ? `${deletingImpact.budgetCount} ${deletingImpact.budgetCount === 1 ? 'budget' : 'budgets'} will be deleted.` : '',
            deletingImpact.recurringCount > 0 ? `${deletingImpact.recurringCount} recurring ${deletingImpact.recurringCount === 1 ? 'item' : 'items'} will move to ${deletingImpact.fallback}.` : '',
            'You can’t undo this.',
          ].filter(Boolean).join(' ')
          : 'Its sub-categories go too, and existing transactions will be reassigned. You can’t undo this.'}
        confirmLabel="Delete category"
        isDestructive
      />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <SegmentedControl
          items={[
            { id: 'expense', label: 'Expenses', icon: 'arrow-up-right-01' },
            { id: 'income', label: 'Income', icon: 'arrow-down-left-01' },
          ]}
          activeId={activeTab}
          onChange={id => setActiveTab(id as Classification)}
        />
        <TextInput label="Find a category" className="w-full md:w-72" value={search} onChange={setSearch} />
      </div>

      {visible.length > 0 ? (
        <ul className="surface-card min-w-0 divide-y divide-line rounded-[var(--radius-xl)] px-4 py-1">
          {visible.map(category => (
            <CategoryItem
              key={category.id}
              category={category}
              level={0}
              isForcedOpen={!!search.trim()}
              onEdit={item => setEditing({ mode: 'edit', category: item, classification: activeTab })}
              onDelete={setDeletingId}
              onAddSubCategory={parentId => setEditing({ mode: 'add', category: null, parentId, classification: activeTab })}
              onShift={(id, direction) => setActive(prev => shiftCategory(prev, id, direction))}
              draggedId={draggedId}
              dropTarget={dropTarget}
              onDragStart={setDraggedId}
              onDragOver={(id, position) => setDropTarget({ id, position })}
              onDragLeave={() => setDropTarget(null)}
              onDrop={drop}
              onDragEnd={endDrag}
            />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon="folder-01"
          title={search ? 'No categories match' : 'No categories yet'}
          description={search ? 'Try another word.' : 'Add one to start grouping transactions.'}
          actionLabel={search ? undefined : 'New category'}
          onAction={() => setEditing({ mode: 'add', category: null, classification: activeTab })}
        />
      )}
    </div>
  );
};

export default Categories;
