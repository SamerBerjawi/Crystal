import React from 'react';
import {
  DEFAULT_QUICK_ACTION_IDS,
  QUICK_ACTION_CATALOG,
  resolveQuickActions,
  type QuickActionId,
} from '../../utils/priorityCenter';
import Icon from '../ui/Icon';
import { Button, IconButton } from '../ui/Actions';
import { Checkbox } from '../ui/Fields';
import { Popover } from '../ui/Overlays';
import { cn } from '../../lib/utils';

interface QuickActionsBarProps {
  selectedIds?: string[];
  onChangeSelectedIds: (ids: string[]) => void;
  onTriggerAction: (id: QuickActionId) => void;
  isEditMode?: boolean;
  onHide?: () => void;
  className?: string;
}

const QuickActionsBar: React.FC<QuickActionsBarProps> = ({
  selectedIds,
  onChangeSelectedIds,
  onTriggerAction,
  isEditMode = false,
  onHide,
  className,
}) => {
  const actions = resolveQuickActions(selectedIds);
  const activeSet = new Set(actions.map(a => a.id));

  const toggleId = (id: QuickActionId, checked: boolean) => {
    const next = checked
      ? [...actions.map(a => a.id), id]
      : actions.map(a => a.id).filter(item => item !== id);
    if (next.length === 0) return;
    onChangeSelectedIds(next);
  };

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)} aria-label="Quick actions">
      {actions.map(action => (
        <button
          key={action.id}
          type="button"
          onClick={() => onTriggerAction(action.id)}
          className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 type-caption font-bold text-ink transition-colors hover:bg-inset pointer-coarse:min-h-11 max-md:min-h-11"
        >
          <Icon name={action.icon} size={15} className="text-primary" />
          <span>{action.label}</span>
        </button>
      ))}

      <Popover
        title="Quick actions"
        placement="bottom end"
        trigger={<IconButton icon="settings" label="Configure quick actions" iconSize={16} />}
      >
        {close => (
          <div className="flex w-52 flex-col gap-2">
            {QUICK_ACTION_CATALOG.map(item => (
              <Checkbox
                key={item.id}
                isSelected={activeSet.has(item.id)}
                isDisabled={activeSet.has(item.id) && activeSet.size <= 1}
                onChange={checked => toggleId(item.id, checked)}
              >
                {item.label}
              </Checkbox>
            ))}
            <div className="flex flex-col gap-1 border-t border-line pt-2">
              <Button
                block
                size="sm"
                variant="ghost"
                icon="restore"
                onPress={() => {
                  onChangeSelectedIds([...DEFAULT_QUICK_ACTION_IDS]);
                  close();
                }}
              >
                Reset shortcuts
              </Button>
              {onHide && (
                <Button
                  block
                  size="sm"
                  variant="ghost"
                  icon="visibility_off"
                  onPress={() => {
                    onHide();
                    close();
                  }}
                >
                  Hide quick actions
                </Button>
              )}
            </div>
          </div>
        )}
      </Popover>

      {isEditMode && onHide && (
        <Button
          size="sm"
          variant="ghost"
          icon="visibility_off"
          onPress={onHide}
        >
          Hide
        </Button>
      )}
    </div>
  );
};

export default QuickActionsBar;
