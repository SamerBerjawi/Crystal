import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Page } from '../types';
import { formatCurrency, getMainCurrency } from '../utils';
import { AssistantError, runAssistantTurn, systemPrompt, type ChatMessage, type ToolStep } from '../utils/assistantAgent';
import { fetchAssistantSettings, runServerAgent, serverChat, type AssistantSettings } from '../utils/assistantApi';
import { explainUnavailable, type Unavailable } from '../utils/apiError';
import { buildAssistantTools, type AssistantData } from '../utils/assistantTools';
import { addProposal, buildProposalTools } from '../utils/assistantProposals';
import { useInvoicesContext, useAccountsContext, usePreferencesContext, useTransactionsContext, useWarrantsContext } from '../contexts/DomainProviders';
import { useBudgetsContext, useCategoryContext, useGoalsContext, useScheduleContext } from '../contexts/FinancialDataContext';
import { Button, IconButton } from './ui/Actions';
import { Badge } from './ui/Display';
import { controlStyles } from './ui/Fields';
import Icon from './ui/Icon';
import { PrivacyContext } from './ui/Money';
import { SidePanel } from './ui/Overlays';
import { Banner } from './ui/States';
import { cn } from '../lib/utils';

interface UiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  steps: ToolStep[];
  notices?: string[];
  unverified: string[];
  error?: { message: string; code?: string };
  pending?: boolean;
  stopped?: boolean;
}

type Readiness = 'loading' | 'ready' | 'setup' | 'unavailable';

/** How many earlier messages the model is shown. A small model loses the thread in a long one. */
const HISTORY_LIMIT = 8;

const TOOL_LABEL: Record<string, string> = {
  get_overview: 'Overview', list_accounts: 'Accounts', list_categories: 'Categories', spending: 'Spending', income: 'Income', search_transactions: 'Transactions',
  budget_status: 'Budgets', safe_to_spend: 'Safe to spend', forecast: 'Forecast', can_afford: 'Can I afford it', subscriptions: 'Subscriptions',
  net_worth_history: 'Net worth', net_worth_bridge: 'Net worth bridge', debt_payoff_plan: 'Debt payoff', trips_summary: 'Trips',
  get_investments: 'Investments', get_planning: 'Planning', search_merchants: 'Merchants', propose_recategorise: 'Suggestion', propose_rename_merchant: 'Suggestion',
};

/** **bold** is the only inline formatting kept. The model's text is never treated as markup. */
const inline = (text: string) => text.split(/(\*\*[^*]+\*\*)/g).map((part, index) => (part.startsWith('**') && part.endsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : <React.Fragment key={index}>{part}</React.Fragment>));

/** Renders safe paragraphs and bullet lists (- / *) with **bold** inline spans. */
const renderMessageText = (text: string, isPrivate: boolean) => {
  const lines = text.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let bullets: string[] = [];

  const flushBullets = (keyPrefix: string) => {
    if (bullets.length === 0) return;
    blocks.push(
      <ul key={keyPrefix} className={cn('my-1.5 list-disc space-y-1 pl-4 type-body text-ink', isPrivate && 'privacy-blur')}>
        {bullets.map((item, idx) => <li key={idx} className="break-words">{inline(item)}</li>)}
      </ul>,
    );
    bullets = [];
  };

  lines.forEach((line, index) => {
    const bulletMatch = /^\s*[-*•]\s+(.+)$/.exec(line);
    if (bulletMatch) {
      bullets.push(bulletMatch[1]);
      return;
    }
    flushBullets(`ul-${index}`);
    if (!line.trim()) {
      if (blocks.length > 0) blocks.push(<div key={`gap-${index}`} className="h-2" />);
      return;
    }
    blocks.push(
      <p key={`p-${index}`} className={cn('type-body break-words text-ink', index > 0 && 'mt-1', isPrivate && 'privacy-blur')}>
        {inline(line)}
      </p>,
    );
  });
  flushBullets('ul-end');
  return blocks;
};

const argsText = (args: Record<string, unknown>) => Object.entries(args).map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`).join(', ');

const hasQueuedProposal = (steps: ToolStep[]) =>
  steps.some(
    step =>
      (step.name === 'propose_recategorise' || step.name === 'propose_rename_merchant') &&
      step.status === 'done' &&
      Boolean((step.result as Record<string, unknown> | undefined)?.proposed),
  );

interface AskCrystalPanelProps {
  isOpen: boolean;
  onClose: () => void;
  /** Opens Settings, Connections, where the model is chosen. */
  onOpenSettings: () => void;
  /** Current page in Crystal so suggested prompts adapt to context. */
  currentPage?: Page;
  /** Navigates directly to the Tidy-ups queue tab when a proposal was queued. */
  onOpenTidyUps?: () => void;
  /** Optional prompt pre-submitted from the Dashboard when the panel opens. */
  initialPrompt?: string | null;
  onConsumeInitialPrompt?: () => void;
}

/** Plain-language questions about your own money. The answers are worked out in your browser from your data. */
const AskCrystalPanel: React.FC<AskCrystalPanelProps> = ({ isOpen, onClose, onOpenSettings, currentPage, onOpenTidyUps, initialPrompt, onConsumeInitialPrompt }) => {
  const isPrivate = useContext(PrivacyContext);
  const { transactions, setCleanupProposals } = useTransactionsContext();
  const { accounts } = useAccountsContext();
  const { preferences } = usePreferencesContext();
  const { warrants } = useWarrantsContext();
  const { incomeCategories, expenseCategories } = useCategoryContext();
  const { budgets } = useBudgetsContext();
  const { financialGoals, goalOrder } = useGoalsContext();
  const { invoices } = useInvoicesContext();
  const { recurringTransactions, recurringTransactionOverrides, billsAndPayments, loanPaymentOverrides } = useScheduleContext();

  // Read when a question is asked, so the answer uses the data as it is then, not as it was when the panel mounted.
  const dataRef = useRef<Omit<AssistantData, 'today'> | undefined>(undefined);
  dataRef.current = {
    accounts, transactions, incomeCategories, expenseCategories, budgets, recurringTransactions, recurringOverrides: recurringTransactionOverrides,
    bills: billsAndPayments, invoices, loanPaymentOverrides, warrants, goals: financialGoals, goalOrder, preferences,
  };

  const [readiness, setReadiness] = useState<Readiness>('loading');
  const [settings, setSettings] = useState<AssistantSettings | null>(null);
  const [problem, setProblem] = useState<Unavailable | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [isBusy, setBusy] = useState(false);
  const history = useRef<ChatMessage[]>([]);
  const controller = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setProblem(null);
    setReadiness(current => (current === 'ready' ? current : 'loading'));
    fetchAssistantSettings()
      .then(next => {
        if (cancelled) return;
        setSettings(next);
        const connected = next.provider === 'custom' ? !!next.baseUrl : next.builtin.reachable;
        setReadiness(connected && next.model ? 'ready' : 'setup');
      })
      .catch(error => { if (!cancelled) { setProblem(explainUnavailable(error, 'Ask Crystal')); setReadiness('unavailable'); } });
    return () => { cancelled = true; };
  }, [isOpen, attempt]);

  useEffect(() => { if (isOpen && readiness === 'ready') setTimeout(() => input.current?.focus(), 50); }, [isOpen, readiness]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages]);

  const currency = getMainCurrency();
  const suggestions = useMemo(() => {
    const extraAmt = formatCurrency(200, currency);
    switch (currentPage) {
      case 'Debt Payoff':
        return [
          'Compare avalanche vs. snowball for my current debt',
          `How much interest does ${extraAmt} extra a month save me?`,
          'What is safe to spend right now?',
        ];
      case 'Trips':
        return [
          'Summarize my detected trips and spending',
          'Which country cost the most per day?',
          'What did I spend on travel and dining this year?',
        ];
      case 'FIRE':
        return [
          'What moved my net worth this year?',
          'How has my net worth changed over the last 12 months?',
          'How much did I save last month?',
        ];
      case 'Tax Pack':
        return [
          'What income did I earn this year?',
          'Show my spending by category this year',
          'List my accounts and current balances',
        ];
      case 'Investments':
        return [
          'How are my investments and portfolio doing?',
          'What moved my net worth last month?',
          'What is safe to spend right now?',
        ];
      case 'Subscriptions':
        return [
          'Which subscriptions cost the most?',
          'Are any subscriptions worth reviewing?',
          'What is safe to spend right now?',
        ];
      case 'Budget':
        return [
          'How are my budgets doing?',
          'What did I spend last month?',
          'Where did my food spending go this month?',
        ];
      case 'Reports':
        return [
          'What moved my net worth last month?',
          'How has my net worth changed this year?',
          'Break down my spending by category last month',
        ];
      default:
        return [
          'What did I spend last month?',
          'How are my budgets doing?',
          `Can I afford ${formatCurrency(500, currency)} next week?`,
          'What is safe to spend right now?',
          'What moved my net worth this month?',
        ];
    }
  }, [currency, currentPage]);

  const patch = useCallback((id: string, change: Partial<UiMessage> | ((message: UiMessage) => Partial<UiMessage>)) => {
    setMessages(list => list.map(message => (message.id === id ? { ...message, ...(typeof change === 'function' ? change(message) : change) } : message)));
  }, []);

  const ask = useCallback(async (raw: string) => {
    const question = raw.trim();
    if (!question || isBusy || !dataRef.current) return;
    const stamp = Date.now();
    const answerId = `a${stamp}`;
    setMessages(list => [...list, { id: `q${stamp}`, role: 'user', text: question, steps: [], unverified: [] }, { id: answerId, role: 'assistant', text: '', steps: [], unverified: [], pending: true }]);
    setDraft('');
    setBusy(true);
    const abort = new AbortController();
    controller.current = abort;
    const today = new Date();
    try {
      const turn = {
        question,
        history: history.current.slice(-HISTORY_LIMIT),
        tools: [
          ...buildAssistantTools({ ...dataRef.current, today }),
          // Suggestions only: they wait in the Tidy-ups queue until you approve them.
          ...buildProposalTools({ ...dataRef.current, now: () => new Date().toISOString() }, item => setCleanupProposals(list => addProposal(list, item))),
        ],
        signal: abort.signal,
        onRoundStart: () => patch(answerId, { text: '' }),
        onText: (visible: string) => patch(answerId, { text: visible }),
        onStep: (step: ToolStep) => patch(answerId, message => ({ steps: message.steps.some(s => s.id === step.id) ? message.steps.map(s => (s.id === step.id ? step : s)) : [...message.steps, step] })),
      };
      // The server runs the loop when it can (and can use outside MCP servers). Older servers and the dev mock use the browser's.
      const result = settings?.agent
        ? await runServerAgent({ ...turn, today, onNotice: notice => patch(answerId, message => ({ notices: [...(message.notices ?? []), notice] })) })
        : await runAssistantTurn({ ...turn, chat: serverChat, system: systemPrompt(today, currency, settings?.model) });
      history.current = [...history.current, ...result.remember].slice(-HISTORY_LIMIT);
      patch(answerId, { text: result.answer, steps: result.steps, unverified: result.unverified, pending: false });
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') patch(answerId, message => ({ pending: false, stopped: true, text: message.text }));
      else patch(answerId, { pending: false, error: { message: error instanceof Error ? error.message : 'Something went wrong.', code: error instanceof AssistantError ? error.code : undefined } });
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }, [currency, isBusy, patch, settings?.agent, settings?.model]);

  const stop = () => controller.current?.abort();
  const clear = () => { controller.current?.abort(); history.current = []; setMessages([]); };

  useEffect(() => {
    if (!isOpen || readiness !== 'ready' || !initialPrompt || isBusy) return;
    onConsumeInitialPrompt?.();
    void ask(initialPrompt);
  }, [isOpen, readiness, initialPrompt, isBusy, ask, onConsumeInitialPrompt]);

  const submit = (event: React.FormEvent) => { event.preventDefault(); void ask(draft); };
  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void ask(draft); }
  };

  const composer = readiness === 'ready' ? (
    <form onSubmit={submit} className="flex items-end gap-2">
      <label className="sr-only" htmlFor="ask-crystal-input">Ask Crystal a question</label>
      <textarea
        id="ask-crystal-input"
        ref={input}
        rows={1}
        value={draft}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Ask about your money"
        className={cn(controlStyles, 'max-h-32 min-h-11 resize-none px-3 py-2.5 text-[.9375rem] font-medium max-md:text-base')}
      />
      {isBusy
        ? <IconButton icon="stop" label="Stop" onPress={stop} />
        : <Button type="submit" icon="arrow-up-01" isDisabled={!draft.trim()}>Ask</Button>}
    </form>
  ) : null;

  return (
    <SidePanel isOpen={isOpen} onClose={onClose} title="Ask Crystal" description="Answers come from your own numbers, worked out on this device." footer={composer}>
      <div className="flex min-h-full flex-col gap-4" role="log" aria-live="polite" aria-label="Conversation">
        {readiness === 'loading' && <p className="type-caption text-muted">Checking the assistant...</p>}

        {readiness === 'unavailable' && (
          <Banner tone="attention" actionLabel="Try again" onAction={() => setAttempt(count => count + 1)}>
            <span className="type-body-strong">{problem?.title ?? 'Ask Crystal is not available'}.</span> {problem?.detail ?? 'Ask Crystal needs your Crystal server.'}
          </Banner>
        )}

        {readiness === 'setup' && (
          <div className="surface-card rounded-[var(--radius-xl)] p-5">
            <h3 className="type-card-title text-ink">Choose a model to start</h3>
            <p className="type-body mt-1 text-muted">
              {settings && settings.provider === 'builtin' && !settings.builtin.reachable
                ? 'The built-in engine is not running. You can start it, or connect a model server you already have.'
                : 'Download a model, or connect one you already run. Your questions go only to the model you pick.'}
            </p>
            <Button className="mt-3" icon="settings-05" onPress={() => { onClose(); onOpenSettings(); }}>Set up the assistant</Button>
          </div>
        )}

        {readiness === 'ready' && messages.length === 0 && (
          <div>
            <p className="type-body text-muted">Ask in your own words. Crystal looks the numbers up in your data, so they match what you see in the app.</p>
            <ul className="mt-3 flex flex-col gap-2" aria-label="Suggested questions">
              {suggestions.map(text => (
                <li key={text}>
                  <button type="button" onClick={() => void ask(text)} className="w-full cursor-pointer rounded-[var(--radius-md)] border border-line bg-inset px-3 py-2.5 text-left type-body text-ink transition-colors hover:bg-pill-hover hover:text-on-pill">{text}</button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {messages.map(message => message.role === 'user' ? (
          <div key={message.id} className="ml-auto max-w-[85%] rounded-[var(--radius-lg)] bg-pill px-3.5 py-2.5 type-body text-on-pill">{message.text}</div>
        ) : (
          <div key={message.id} className="max-w-full">
            <div className="rounded-[var(--radius-lg)] bg-inset px-3.5 py-3">
              {message.pending && !message.text && (
                <p className="type-caption text-muted">{message.steps.length ? `Looking up ${TOOL_LABEL[message.steps[message.steps.length - 1].name]?.toLowerCase() ?? 'your data'}...` : 'Thinking...'}</p>
              )}
              {message.text && <div>{renderMessageText(message.text, isPrivate)}</div>}
              {!message.pending && onOpenTidyUps && hasQueuedProposal(message.steps) && (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-[var(--radius-md)] border border-line bg-solid px-3 py-2">
                  <span className="type-caption text-muted">Suggestion queued in Tidy-ups</span>
                  <Button size="sm" variant="secondary" icon="arrow-right-01" onPress={onOpenTidyUps}>Review in Tidy-ups queue</Button>
                </div>
              )}
              {message.stopped && <p className="type-caption text-muted">Stopped.</p>}
              {message.error && (
                <div className="space-y-2">
                  <p className="type-body text-ink">{message.error.message}</p>
                  {(message.error.code === 'NO_TOOLS' || message.error.code === 'NO_MODEL') && (
                    <Button size="sm" variant="secondary" onPress={() => { onClose(); onOpenSettings(); }}>Choose another model</Button>
                  )}
                </div>
              )}
            </div>
            {message.unverified.length > 0 && (
              <p className="mt-1.5 flex items-start gap-1.5 type-caption text-muted">
                <Icon name="warning" size={16} className="mt-0.5 shrink-0" />
                <span>I could not match {message.unverified.length === 1 ? 'this figure' : 'these figures'} to your data: <span className={isPrivate ? 'privacy-blur' : undefined}>{message.unverified.join(', ')}</span>. Check {message.unverified.length === 1 ? 'it' : 'them'} against the lookups below.</span>
              </p>
            )}
            {message.notices?.map(notice => <p key={notice} className="type-caption text-muted">{notice}</p>)}
            {message.steps.length > 0 && !message.pending && (
              <details className="mt-1.5 type-caption text-muted">
                <summary className="cursor-pointer select-none">How I found this ({message.steps.length} {message.steps.length === 1 ? 'lookup' : 'lookups'})</summary>
                <ol className="mt-1.5 space-y-2">
                  {message.steps.map(step => (
                    <li key={step.id} className="rounded-[var(--radius-sm)] border border-line px-2.5 py-2">
                      <p className="flex flex-wrap items-center gap-2 text-ink">
                        <span className="type-body-strong">{TOOL_LABEL[step.name] ?? step.name}</span>
                        {step.origin === 'external' && <Badge tone="blue">Outside server</Badge>}
                        {step.status === 'error' && <Badge tone="attention">Retried</Badge>}
                      </p>
                      {Object.keys(step.args).length > 0 && <p className="break-words">{argsText(step.args)}</p>}
                      {step.summary && <p className={cn('mt-0.5 break-words', isPrivate && 'privacy-blur')}>{step.summary}</p>}
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>
      {messages.length > 0 && (
        <div className="mt-3 flex justify-end">
          <Button size="sm" variant="ghost" icon="delete-02" onPress={clear}>Clear conversation</Button>
        </div>
      )}
    </SidePanel>
  );
};

export default AskCrystalPanel;
