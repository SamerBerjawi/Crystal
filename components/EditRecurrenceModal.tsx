import React from 'react';
import { Button } from './ui/Actions';
import { Dialog } from './ui/Overlays';
import { Amount } from './ui/Money';
import { getMainCurrency, parseLocalDate } from '../utils';
import type { ProjectionImpact } from '../utils/forecastModel';

type Scope = 'single' | 'future' | 'series';

interface EditRecurrenceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onEditSingle: () => void;
  onEditSeries: () => void;
  onEditFuture?: () => void;
  title?: string;
  message?: string;
  /** What each choice does to the forecast, when the change is already known (a move, P2-02). */
  impacts?: Partial<Record<Scope, ProjectionImpact | null>>;
  counts?: Record<Scope, number>;
}

const shortDay = (date: string) => parseLocalDate(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** One line under a choice: the lowest point and closing cash it leads to. */
const ImpactLine: React.FC<{ impact?: ProjectionImpact | null }> = ({ impact }) =>
  impact?.lowestAfter ? (
    <p className="type-caption text-muted">
      Lowest <Amount value={impact.lowestAfter.value} currency={getMainCurrency()} /> on {shortDay(impact.lowestAfter.date)} · ends at <Amount value={impact.endAfter} currency={getMainCurrency()} />
    </p>
  ) : null;

function ScopeCount({ count }: { count?: number }) {
  if (count === undefined) return null;
  return <p className="type-caption text-muted">{count} {count === 1 ? 'movement' : 'movements'} in the current forecast</p>;
}

const EditRecurrenceModal: React.FC<EditRecurrenceModalProps> = ({ isOpen, onClose, onEditSingle, onEditSeries, onEditFuture, title = 'Edit a recurring item', message = 'Which payments do you want to change?', impacts, counts }) => (
  <Dialog isOpen={isOpen} onClose={onClose} title={title} footer={<div className="flex justify-end"><Button variant="ghost" onPress={onClose}>Cancel</Button></div>}>
    <p className="type-body mb-4 text-muted">{message}</p>
    <div className="flex flex-col gap-2">
      <Button onPress={onEditSingle}>Just this one</Button>
      <ScopeCount count={counts?.single} />
      <ImpactLine impact={impacts?.single} />
      {onEditFuture && <Button variant="secondary" onPress={onEditFuture}>This one and later</Button>}
      {onEditFuture && <ScopeCount count={counts?.future} />}
      {onEditFuture && <ImpactLine impact={impacts?.future} />}
      <Button variant="secondary" onPress={onEditSeries}>The whole series</Button>
      <ScopeCount count={counts?.series} />
      <ImpactLine impact={impacts?.series} />
    </div>
  </Dialog>
);

export default EditRecurrenceModal;
