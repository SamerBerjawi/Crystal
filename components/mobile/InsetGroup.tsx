import React from 'react';
import Icon from '../ui/Icon';
import { cn } from '../../lib/utils';

export interface InsetSectionProps {
  label?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

/** iOS Settings / Health-style section wrapper with subtle uppercase header and optional footnote. */
export const InsetSection: React.FC<InsetSectionProps> = ({ label, footer, className, children }) => (
  <section className={className}>
    {label && (
      <h2 className="type-caption mb-2 px-4 uppercase tracking-[0.06em] text-muted">{label}</h2>
    )}
    <InsetGroup>{children}</InsetGroup>
    {footer && (
      <p className="type-caption mt-2 px-4 text-muted">{footer}</p>
    )}
  </section>
);

export const InsetGroup: React.FC<{ className?: string; children: React.ReactNode }> = ({ className, children }) => (
  <div className={cn('surface-card divide-y divide-line overflow-hidden rounded-[var(--radius-xl)]', className)}>
    {children}
  </div>
);

export interface InsetRowProps {
  icon?: string;
  visual?: React.ReactNode;
  iconBg?: string;
  iconClass?: string;
  label: React.ReactNode;
  subtitle?: React.ReactNode;
  value?: React.ReactNode;
  trailing?: React.ReactNode;
  tone?: 'default' | 'danger';
  onPress?: () => void;
  className?: string;
}

/** Reusable >=52px mobile inset-grouped list row with optional icon tile, value, and disclosure chevron. */
export const InsetRow: React.FC<InsetRowProps> = ({
  icon,
  visual,
  iconBg = 'bg-inset',
  iconClass = 'text-ink',
  label,
  subtitle,
  value,
  trailing,
  tone = 'default',
  onPress,
  className,
}) => {
  const content = (
    <>
      {visual ? (
        <span className="shrink-0">{visual}</span>
      ) : icon ? (
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-[10px]', iconBg)}>
          <Icon name={icon} size={18} className={iconClass} />
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className={cn('type-body-strong block truncate', tone === 'danger' ? 'text-money-out' : 'text-ink')}>
          {label}
        </span>
        {subtitle && <span className="type-caption block truncate text-muted">{subtitle}</span>}
      </span>
      {value !== undefined && (
        <span className="type-body shrink-0 text-muted">{value}</span>
      )}
      {trailing ?? (onPress ? <Icon name="chevron_right" size={18} className="shrink-0 text-muted" /> : null)}
    </>
  );

  const rowClass = cn('flex min-h-[52px] w-full items-center gap-3.5 px-4 py-2 text-left', className);

  if (!onPress) {
    return <div className={rowClass}>{content}</div>;
  }

  return (
    <button
      type="button"
      onClick={onPress}
      className={cn(rowClass, 'touch-feedback cursor-pointer transition-colors active:bg-inset')}
    >
      {content}
    </button>
  );
};
