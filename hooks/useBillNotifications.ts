import { useLocalDay } from "./useLocalDay";
import { useMemo, useState, useEffect } from 'react';
import { RecurringTransaction, BillPayment, Currency, Task } from '../types';
import { adjustDateForWeekend, parseLocalDate, round2, safeSubtract } from '../utils';

export interface BillNotificationItem {
  id: string;
  sourceType: 'recurring' | 'bill' | 'task';
  description: string;
  amount: number;
  currency: Currency;
  dueDateStr: string;
  dueDate: Date;
  daysUntilDue: number; // <= 3
  statusText: string;
  urgency: 'overdue' | 'today' | 'soon';
  originalItem: RecurringTransaction | BillPayment | Task;
}

export interface UseBillNotificationsProps {
  recurringTransactions: RecurringTransaction[];
  billsAndPayments: BillPayment[];
  tasks?: Task[];
  dismissedIds: string[];
  onDismiss?: (ids: string[]) => void;
}

export function useBillNotifications({
  recurringTransactions = [],
  billsAndPayments = [],
  tasks = [],
  dismissedIds,
  onDismiss,
}: UseBillNotificationsProps) {
  const todayStr = useLocalDay();
  const upcomingBillNotifications = useMemo(() => {
    const today = parseLocalDate(todayStr);

    const notifications: BillNotificationItem[] = [];

    // Process Unpaid Bills
    billsAndPayments.forEach((bill) => {
      if (bill.status !== 'unpaid' && bill.status !== 'partial') return;
      const remaining = round2(safeSubtract(Math.abs(bill.amount), bill.status === 'partial' ? bill.paidAmount ?? 0 : 0));
      if (remaining <= 0) return;
      const dueDate = parseLocalDate(bill.dueDate);
      const diffTime = dueDate.getTime() - today.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      // Alert if due in <= 3 days and >= -7 days (within last 7 days overdue)
      if (diffDays <= 3 && diffDays >= -7) {
        let urgency: 'overdue' | 'today' | 'soon' = 'soon';
        let statusText = `Due in ${diffDays} day${diffDays > 1 ? 's' : ''}`;

        if (diffDays < 0) {
          urgency = 'overdue';
          statusText = `Overdue by ${Math.abs(diffDays)} day${Math.abs(diffDays) > 1 ? 's' : ''}`;
        } else if (diffDays === 0) {
          urgency = 'today';
          statusText = 'Due Today!';
        } else if (diffDays === 1) {
          urgency = 'soon';
          statusText = 'Due Tomorrow!';
        }

        notifications.push({
          id: `bill-${bill.id}-${bill.dueDate}`,
          sourceType: 'bill',
          description: bill.description,
          amount: remaining,
          currency: bill.currency || 'EUR',
          dueDateStr: bill.dueDate,
          dueDate,
          daysUntilDue: diffDays,
          statusText,
          urgency,
          originalItem: bill,
        });
      }
    });

    // Process Recurring Transactions (Expenses / Transfers)
    recurringTransactions.forEach((rt) => {
      if (rt.type === 'income') return; // Only process bills/expenses/transfers
      if (!rt.nextDueDate) return;

      const expected = Array.isArray(rt.nonBusinessDates) && rt.nonBusinessDates.length
        ? adjustDateForWeekend(rt.nextDueDate, rt.weekendAdjustment, rt.nonBusinessDates)
        : rt.nextDueDate;
      const dueDate = parseLocalDate(expected);
      const diffTime = dueDate.getTime() - today.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      const remindDays = rt.notifyDaysBefore ?? 3;
      const graceDays = rt.overdueGraceDays ?? 0;

      if (diffDays <= remindDays && diffDays >= -7) {
        let urgency: 'overdue' | 'today' | 'soon' = 'soon';
        let statusText = `Due in ${diffDays} day${diffDays > 1 ? 's' : ''}`;

        if (diffDays < 0 && -diffDays > graceDays) {
          urgency = 'overdue';
          statusText = `Overdue by ${Math.abs(diffDays)} day${Math.abs(diffDays) > 1 ? 's' : ''}`;
        } else if (diffDays <= 0) {
          urgency = 'today';
          statusText = diffDays === 0 ? 'Due Today!' : `Due ${Math.abs(diffDays)} day${Math.abs(diffDays) > 1 ? 's' : ''} ago`;
        } else if (diffDays === 1) {
          urgency = 'soon';
          statusText = 'Due Tomorrow!';
        }

        notifications.push({
          id: `recurring-${rt.id}-${rt.nextDueDate}`,
          sourceType: 'recurring',
          description: rt.description,
          amount: Math.abs(rt.amount),
          currency: rt.currency || 'EUR',
          dueDateStr: expected,
          dueDate,
          daysUntilDue: diffDays,
          statusText,
          urgency,
          originalItem: rt,
        });
      }
    });

    // Free trials about to turn into a charge
    recurringTransactions.forEach((rt) => {
      if (!rt.trialEndsOn || rt.pausedAt) return;
      const dueDate = parseLocalDate(rt.trialEndsOn);
      const diffDays = Math.ceil((dueDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays > (rt.notifyDaysBefore ?? 3) || diffDays < 0) return;
      notifications.push({
        id: `trial-${rt.id}-${rt.trialEndsOn}`,
        sourceType: 'recurring',
        description: `${rt.description} free trial ends`,
        amount: Math.abs(rt.amount),
        currency: rt.currency || 'EUR',
        dueDateStr: rt.trialEndsOn,
        dueDate,
        daysUntilDue: diffDays,
        statusText: diffDays === 0 ? 'Trial ends today!' : diffDays === 1 ? 'Trial ends tomorrow!' : `Trial ends in ${diffDays} days`,
        urgency: diffDays === 0 ? 'today' : 'soon',
        originalItem: rt,
      });
    });

    // Process Tasks (reminderDate or dueDate)
    if (Array.isArray(tasks)) {
      tasks.forEach((task) => {
        if (task.status === 'Done') return;
        const targetStr = task.reminderDate || task.dueDate;
        if (!targetStr) return;

        const targetDate = parseLocalDate(targetStr);
        const diffTime = targetDate.getTime() - today.getTime();
        const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
        const isReminder = Boolean(task.reminderDate);

        if ((isReminder && diffDays <= 0 && diffDays >= -7) || (!isReminder && diffDays <= 3 && diffDays >= -7)) {
          let urgency: 'overdue' | 'today' | 'soon' = 'soon';
          let statusText = isReminder ? 'Task reminder' : `Task due in ${diffDays} day${diffDays > 1 ? 's' : ''}`;

          if (diffDays < 0) {
            urgency = 'overdue';
            statusText = isReminder
              ? `Reminder from ${Math.abs(diffDays)} day${Math.abs(diffDays) > 1 ? 's' : ''} ago`
              : `Task overdue by ${Math.abs(diffDays)} day${Math.abs(diffDays) > 1 ? 's' : ''}`;
          } else if (diffDays === 0) {
            urgency = 'today';
            statusText = isReminder ? 'Task reminder today!' : 'Task due today!';
          } else if (diffDays === 1) {
            urgency = 'soon';
            statusText = 'Task due tomorrow!';
          }

          notifications.push({
            id: `task-${task.id}-${targetStr}`,
            sourceType: 'task',
            description: task.title,
            amount: 0,
            currency: 'EUR',
            dueDateStr: targetStr,
            dueDate: targetDate,
            daysUntilDue: diffDays,
            statusText,
            urgency,
            originalItem: task,
          });
        }
      });
    }

    // Sort by urgency and date (overdue first, then today, then upcoming)
    return notifications
      .filter((item) => !dismissedIds.includes(item.id))
      .sort((a, b) => a.daysUntilDue - b.daysUntilDue);
  }, [todayStr, recurringTransactions, billsAndPayments, tasks, dismissedIds]);

  const dismissNotification = (id: string) => {
    onDismiss?.([id]);
  };

  const clearAllNotifications = () => {
    const allIds = upcomingBillNotifications.map((item) => item.id);
    onDismiss?.(allIds);
  };

  return {
    upcomingBillNotifications,
    notificationCount: upcomingBillNotifications.length,
    dismissNotification,
    clearAllNotifications,
  };
}
