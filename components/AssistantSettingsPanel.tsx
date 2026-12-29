import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  describePullStatus, fetchAssistantSettings, listInstalledModels, modelSupportsTools, pullModel, removeModel, saveAssistantSettings, testAssistant,
  type AssistantSettings, type InstalledModel, type PullProgress,
} from '../utils/assistantApi';
import { explainUnavailable, type Unavailable } from '../utils/apiError';
import { Button, TextLink } from './ui/Actions';
import { Badge } from './ui/Display';
import { TextInput } from './ui/Fields';
import { ConfirmDialog } from './ui/Overlays';
import { Select } from './ui/Pickers';
import { Banner } from './ui/States';
import McpServersPanel from './McpServersPanel';

type ProviderChoice = 'openai' | 'gemini' | 'anthropic' | 'openrouter' | 'builtin' | 'custom';

interface ProviderPreset {
  id: ProviderChoice;
  label: string;
  description: string;
  baseUrl?: string;
  keyLabel?: string;
  keyPlaceholder?: string;
  docsUrl?: string;
  suggestedModels?: { id: string; label: string; description?: string }[];
  defaultModel?: string;
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    label: 'ChatGPT (OpenAI)',
    description: 'GPT-4.1, GPT-4o, GPT-5, or o4-mini using your OpenAI API key.',
    baseUrl: 'https://api.openai.com/v1',
    keyLabel: 'OpenAI API key',
    keyPlaceholder: 'sk-...',
    docsUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-4.1-mini',
    suggestedModels: [
      { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini', description: 'Fast, low cost, reliable tool calling' },
      { id: 'gpt-4.1', label: 'gpt-4.1', description: 'High accuracy for complex finance questions' },
      { id: 'gpt-4o', label: 'gpt-4o', description: 'Balanced all-rounder' },
      { id: 'gpt-5-mini', label: 'gpt-5-mini', description: 'Reasoning model (slower, thorough)' },
      { id: 'o4-mini', label: 'o4-mini', description: 'Reasoning model for multi-step math' },
    ],
  },
  {
    id: 'gemini',
    label: 'Gemini (Google)',
    description: 'Gemini 2.5 Flash or Pro using your Google AI Studio key.',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyLabel: 'Gemini API key',
    keyPlaceholder: 'AIza...',
    docsUrl: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-2.5-flash',
    suggestedModels: [
      { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash', description: 'Fast, generous free tier, strong tools' },
      { id: 'gemini-2.5-pro', label: 'gemini-2.5-pro', description: 'Deep reasoning for complex analysis' },
      { id: 'gemini-2.0-flash', label: 'gemini-2.0-flash', description: 'Lightweight and fast' },
    ],
  },
  {
    id: 'anthropic',
    label: 'Claude (Anthropic)',
    description: 'Claude Sonnet, Opus, or Haiku via Anthropic’s OpenAI-compatible API.',
    baseUrl: 'https://api.anthropic.com/v1',
    keyLabel: 'Anthropic API key',
    keyPlaceholder: 'sk-ant-...',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-sonnet-4-5',
    suggestedModels: [
      { id: 'claude-sonnet-4-5', label: 'claude-sonnet-4-5', description: 'Best balance of speed, cost, and tool use' },
      { id: 'claude-haiku-4-5', label: 'claude-haiku-4-5', description: 'Fast and inexpensive' },
      { id: 'claude-opus-4-5', label: 'claude-opus-4-5', description: 'Highest quality for complex questions' },
    ],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    description: 'One key for OpenAI, Claude, Gemini, Llama, and Qwen models.',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyLabel: 'OpenRouter API key',
    keyPlaceholder: 'sk-or-...',
    docsUrl: 'https://openrouter.ai/keys',
    defaultModel: 'google/gemini-2.5-flash',
    suggestedModels: [
      { id: 'google/gemini-2.5-flash', label: 'google/gemini-2.5-flash', description: 'Fast & affordable' },
      { id: 'openai/gpt-4.1-mini', label: 'openai/gpt-4.1-mini', description: 'Reliable tool calling' },
      { id: 'anthropic/claude-sonnet-4.5', label: 'anthropic/claude-sonnet-4.5', description: 'Strong reasoning' },
    ],
  },
  {
    id: 'builtin',
    label: 'Built-in engine (Ollama)',
    description: 'Crystal runs the model next to your data. Nothing leaves your server.',
  },
  {
    id: 'custom',
    label: 'Custom / local server',
    description: 'Ollama, LM Studio, llama.cpp, vLLM, or any OpenAI-compatible URL.',
    keyLabel: 'API key (optional)',
    keyPlaceholder: '',
  },
];

const detectPreset = (provider: 'builtin' | 'custom', baseUrl: string): ProviderChoice => {
  if (provider === 'builtin') return 'builtin';
  const lower = baseUrl.toLowerCase();
  if (lower.includes('api.openai.com')) return 'openai';
  if (lower.includes('generativelanguage.googleapis.com')) return 'gemini';
  if (lower.includes('api.anthropic.com')) return 'anthropic';
  if (lower.includes('openrouter.ai')) return 'openrouter';
  return 'custom';
};

const gigabytes = (bytes?: number) => (bytes ? `${(bytes / 1e9).toFixed(1)} GB` : '');
const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

const Progress: React.FC<{ percent: number | null; label: string }> = ({ percent, label }) => (
  <div>
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined} className="h-1.5 overflow-hidden rounded-full bg-inset">
      <div className="h-full rounded-full bg-primary transition-[width] duration-[var(--duration-slow)]" style={{ width: `${percent ?? 4}%` }} />
    </div>
  </div>
);

/** Which language model Ask Crystal uses: ChatGPT, Gemini, Claude, OpenRouter, built-in Ollama, or any OpenAI-compatible server. */
const AssistantSettingsPanel: React.FC = () => {
  const [settings, setSettings] = useState<AssistantSettings | null>(null);
  const [problem, setProblem] = useState<Unavailable | null>(null);
  const alive = useRef(true);
  const [choice, setChoice] = useState<ProviderChoice>('openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [modelName, setModelName] = useState('');
  const [showAdvancedUrl, setShowAdvancedUrl] = useState(false);
  const [models, setModels] = useState<InstalledModel[]>([]);
  const [customName, setCustomName] = useState('');
  const [pull, setPull] = useState<{ name: string; progress: PullProgress | null } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  const refreshModels = useCallback(async () => {
    try {
      const list = await listInstalledModels();
      setModels(list);
      return list;
    } catch (err) {
      setModels([]);
      throw err;
    }
  }, []);

  const apply = useCallback((next: AssistantSettings) => {
    setSettings(next);
    setChoice(detectPreset(next.provider, next.baseUrl));
    setBaseUrl(next.baseUrl);
    setModelName(next.model);
    setApiKey('');
  }, []);

  const load = useCallback(async () => {
    setProblem(null);
    try {
      const next = await fetchAssistantSettings();
      if (!alive.current) return;
      apply(next);
      if ((next.provider === 'builtin' && next.builtin.reachable) || (next.provider === 'custom' && next.baseUrl)) {
        void refreshModels().catch(() => undefined);
      }
    } catch (err) {
      if (alive.current) setProblem(explainUnavailable(err, 'Ask Crystal'));
    }
  }, [apply, refreshModels]);

  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; abort.current?.abort(); };
  }, [load]);

  if (problem) {
    return (
      <Banner tone="attention" actionLabel="Try again" onAction={() => void load()}>
        <span className="type-body-strong">{problem.title}.</span> {problem.detail}
      </Banner>
    );
  }
  if (!settings) return <p className="type-caption text-muted" role="status">Checking the assistant...</p>;

  const activePreset = PROVIDER_PRESETS.find(p => p.id === choice) ?? PROVIDER_PRESETS[0];
  const isBuiltin = choice === 'builtin';
  const savedChoice = detectPreset(settings.provider, settings.baseUrl);
  const sameSavedProvider = choice === savedChoice;
  const isMockDev = settings.builtin.version === 'mock';

  const clearMessages = () => { setError(null); setWarning(null); setNotice(null); };

  const save = async (change: Partial<{ provider: 'builtin' | 'custom'; baseUrl: string; model: string | null; apiKey: string }> = {}, success = 'Saved.') => {
    clearMessages();
    setBusy(true);
    try {
      const nextProvider = change.provider ?? (isBuiltin ? 'builtin' : 'custom');
      const next = await saveAssistantSettings({
        provider: nextProvider,
        baseUrl: nextProvider === 'custom' ? (change.baseUrl ?? baseUrl) : undefined,
        model: change.model === undefined ? (modelName.trim() || null) : change.model,
        ...((change.apiKey ?? apiKey).trim() ? { apiKey: (change.apiKey ?? apiKey).trim() } : {}),
      });
      apply(next);
      setNotice(success);
      return next;
    } catch (err) {
      setError(messageOf(err, 'Could not save.'));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const chooseProvider = (id: string) => {
    const next = id as ProviderChoice;
    const preset = PROVIDER_PRESETS.find(p => p.id === next);
    setChoice(next);
    clearMessages();
    setModels([]);
    setShowAdvancedUrl(false);
    if (next === savedChoice) {
      setBaseUrl(settings.baseUrl);
      setModelName(settings.model);
      setApiKey('');
      return;
    }
    setApiKey('');
    if (next === 'builtin') {
      setBaseUrl('');
      setModelName('');
      if (settings.builtin.reachable) void refreshModels().catch(() => undefined);
    } else if (preset?.baseUrl) {
      setBaseUrl(preset.baseUrl);
      setModelName(preset.defaultModel ?? '');
    } else {
      setBaseUrl('');
      setModelName('');
    }
  };

  const useModel = async (name: string) => {
    const saved = await save({ provider: 'builtin', model: name }, `Ask Crystal will use ${name}.`);
    if (saved) await checkTools(name);
  };

  const checkTools = async (name: string) => {
    const supported = await modelSupportsTools(name).catch(() => null);
    if (supported === false) setWarning(`${name} does not support tools, which Ask Crystal needs to look up your numbers. Choose another model.`);
  };

  const download = async (rawName: string) => {
    const name = rawName.trim();
    if (!name || pull) return;
    clearMessages();
    const controller = new AbortController();
    abort.current = controller;
    setPull({ name, progress: null });
    try {
      await pullModel(name, progress => setPull({ name, progress }), controller.signal);
      await refreshModels().catch(() => undefined);
      setCustomName('');
      setNotice(`${name} is ready.`);
      const supported = await modelSupportsTools(name).catch(() => null);
      if (supported === false) setWarning(`${name} downloaded, but it does not support tools, which Ask Crystal needs. Choose another model.`);
      else if (!settings.model) await save({ provider: 'builtin', model: name }, `${name} is ready, and Ask Crystal will use it.`);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') setNotice('Download cancelled. Starting it again resumes where it stopped.');
      else setError(messageOf(err, 'The download failed.'));
    } finally {
      abort.current = null;
      setPull(null);
    }
  };

  const remove = async (name: string) => {
    setRemoving(null);
    clearMessages();
    try {
      await removeModel(name);
      await refreshModels().catch(() => undefined);
      apply(await fetchAssistantSettings());
      setNotice(`${name} was removed.`);
    } catch (err) {
      setError(messageOf(err, 'Could not remove the model.'));
    }
  };

  const loadModelsFromServer = async () => {
    clearMessages();
    setBusy(true);
    try {
      const saved = await saveAssistantSettings({
        provider: 'custom',
        baseUrl: baseUrl.trim(),
        model: modelName.trim() || null,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      apply(saved);
      const list = await refreshModels();
      if (list.length === 0) setWarning('Connected, but the provider returned no chat models. Type a model name below.');
      else {
        setNotice(`Loaded ${list.length} ${list.length === 1 ? 'model' : 'models'} from ${activePreset.label}.`);
        if (!saved.model) setModelName(list[0].name);
      }
    } catch (err) {
      setError(messageOf(err, 'Could not load models from that provider.'));
    } finally {
      setBusy(false);
    }
  };

  const saveAndTest = async () => {
    clearMessages();
    setBusy(true);
    try {
      const saved = await saveAssistantSettings({
        provider: 'custom',
        baseUrl: baseUrl.trim(),
        model: modelName.trim() || null,
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      });
      apply(saved);
      const result = await testAssistant();
      if (result.supportsTools === false) {
        setWarning('Saved, but the model does not support tools, which Ask Crystal needs. Choose another model.');
      } else {
        setNotice(`Connected to ${saved.model}. Reply: "${result.reply.trim() || 'ok'}". Ask Crystal is ready.`);
      }
    } catch (err) {
      setError(messageOf(err, 'Could not connect to that model.'));
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    clearMessages();
    setBusy(true);
    try {
      const result = await testAssistant();
      if (result.supportsTools === false) setWarning('The model answered, but it does not support tools, which Ask Crystal needs. Choose another model.');
      else setNotice(`The model answered: "${result.reply.trim() || 'ok'}". Ask Crystal is ready.`);
    } catch (err) {
      setError(messageOf(err, 'The model did not answer.'));
    } finally {
      setBusy(false);
    }
  };

  const isReady = !!settings.model && (settings.provider === 'custom' ? !!settings.baseUrl : settings.builtin.reachable);
  const installedNames = new Set(models.map(m => m.name));
  const catalog = settings.catalog.filter(entry => !installedNames.has(entry.name) && !installedNames.has(`${entry.name}:latest`));
  const needsKey = choice !== 'custom' && choice !== 'builtin';
  const hasEffectiveKey = Boolean(apiKey.trim() || (sameSavedProvider && settings.hasKey));
  const canConnect = Boolean(baseUrl.trim() && (!needsKey || hasEffectiveKey));
  const modelOptions = models.length > 0
    ? models.map(m => ({ id: m.name, label: m.name }))
    : (activePreset.suggestedModels ?? []);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="type-body-strong text-ink">Ask Crystal</h3>
        <Badge tone={isReady ? 'positive' : 'attention'}>{isReady ? 'Ready' : 'Not set up'}</Badge>
        {isReady && settings.model && <Badge tone="neutral">{settings.model}</Badge>}
        {isReady && <Badge tone="neutral">{PROVIDER_PRESETS.find(p => p.id === savedChoice)?.label ?? 'Custom'}</Badge>}
      </div>
      <p className="type-body text-muted">
        Connect ChatGPT, Gemini, Claude, OpenRouter, or a local model to ask questions about your finances. Crystal looks up the exact numbers from your data; the model only picks which lookup to run and words the answer.
      </p>

      {isMockDev && (
        <Banner tone="attention">
          You are running the local dev mock server (<code className="rounded bg-inset px-1 py-0.5">npm run dev</code> without <code className="rounded bg-inset px-1 py-0.5">VITE_BACKEND_URL</code>). External providers like Gemini, Claude, and ChatGPT are simulated here until Crystal talks to the real backend server.
        </Banner>
      )}
      {error && <Banner tone="error">{error}</Banner>}
      {warning && <Banner tone="attention">{warning}</Banner>}
      {notice && <Banner tone="info">{notice}</Banner>}

      <Select
        label="Provider"
        value={choice}
        onChange={chooseProvider}
        options={PROVIDER_PRESETS.map(({ id, label, description }) => ({ id, label, description }))}
        isDisabled={isBusy || !!pull}
      />

      {isBuiltin ? (
        <div className="space-y-4">
          {!settings.builtin.reachable ? (
            <Banner tone="attention">
              The built-in engine is not running. Start it next to Crystal with <code className="rounded bg-inset px-1.5 py-0.5">docker compose --profile ai up -d</code>, or choose ChatGPT, Gemini, Claude, or OpenRouter above instead.
            </Banner>
          ) : (
            <>
              {pull && (
                <div className="surface-card space-y-2 rounded-[var(--radius-lg)] p-3" aria-live="polite">
                  <p className="type-body-strong text-ink">Downloading {pull.name}{pull.progress?.percent != null ? `, ${pull.progress.percent}%` : ''}</p>
                  <Progress percent={pull.progress?.percent ?? null} label={`Downloading ${pull.name}`} />
                  <p className="type-caption text-muted">
                    {pull.progress?.totalBytes ? `${gigabytes(pull.progress.completedBytes)} of ${gigabytes(pull.progress.totalBytes)}. ` : ''}
                    {describePullStatus(pull.progress?.status ?? '')}. Keep this page open. If it stops, start the download again and it carries on where it left off.
                  </p>
                  <Button size="sm" variant="ghost" onPress={() => abort.current?.abort()}>Cancel</Button>
                </div>
              )}
              {models.length > 0 && (
                <div>
                  <h4 className="type-label text-muted">Installed</h4>
                  <ul className="mt-1 divide-y divide-line">
                    {models.map(model => (
                      <li key={model.name} className="flex flex-wrap items-center gap-3 py-3">
                        <div className="min-w-0 flex-1">
                          <p className="type-body-strong break-words text-ink">{model.name}</p>
                          <p className="type-caption text-muted">{[gigabytes(model.sizeBytes), model.parameterSize, model.quantization].filter(Boolean).join(' · ')}</p>
                        </div>
                        {settings.model === model.name
                          ? <Badge tone="positive">In use</Badge>
                          : <Button size="sm" variant="secondary" isDisabled={isBusy || !!pull} onPress={() => void useModel(model.name)}>Use</Button>}
                        <Button size="sm" variant="ghost" isDisabled={!!pull} onPress={() => setRemoving(model.name)}>Remove</Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <h4 className="type-label text-muted">{models.length > 0 ? 'Download another' : 'Download a model'}</h4>
                <p className="type-caption mt-1 text-muted">Models need tool support. Sizes are approximate.</p>
                <ul className="mt-1 divide-y divide-line">
                  {catalog.map(entry => (
                    <li key={entry.name} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="type-body-strong text-ink">{entry.label} <span className="type-caption font-normal text-muted">about {entry.approxGb} GB</span></p>
                        <p className="type-caption text-muted">{entry.note}</p>
                      </div>
                      <Button size="sm" variant="secondary" icon="download-04" isDisabled={!!pull || isBusy} onPress={() => void download(entry.name)}>Download</Button>
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <TextInput className="min-w-52 flex-1" label="Any other model" autoComplete="off" value={customName} onChange={setCustomName} placeholder="for example qwen3:14b" />
                  <Button variant="secondary" icon="download-04" isDisabled={!customName.trim() || !!pull || isBusy} onPress={() => void download(customName)}>Download</Button>
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="type-label text-ink">{activePreset.keyLabel ?? 'API key'}</span>
                {activePreset.docsUrl && (
                  <TextLink href={activePreset.docsUrl} target="_blank" rel="noopener noreferrer" className="type-caption">
                    Get API key
                  </TextLink>
                )}
              </div>
              <TextInput
                label={<span className="sr-only">{activePreset.keyLabel ?? 'API key'}</span>}
                type="password"
                autoComplete="new-password"
                value={apiKey}
                onChange={setApiKey}
                placeholder={sameSavedProvider && settings.hasKey ? 'Saved. Type to replace it.' : (activePreset.keyPlaceholder ?? '')}
                help="Stored encrypted on the server and never shown again."
              />
            </div>

            <TextInput
              label="Model"
              autoComplete="off"
              value={modelName}
              onChange={setModelName}
              placeholder={activePreset.defaultModel ?? 'for example qwen3:8b'}
              help="Pick a suggested model below, load from the API, or type any model ID."
            />
          </div>

          {modelOptions.length > 0 && (
            <Select
              label={models.length > 0 ? `Models returned by ${activePreset.label}` : 'Recommended models'}
              value={modelOptions.some(o => o.id === modelName) ? modelName : null}
              onChange={id => { if (id) setModelName(id); }}
              options={modelOptions}
              placeholder="Choose a model"
            />
          )}

          {(choice === 'custom' || showAdvancedUrl) ? (
            <TextInput
              label="Server address"
              autoComplete="off"
              value={baseUrl}
              onChange={value => { setBaseUrl(value); if (models.length > 0) setModels([]); }}
              placeholder={activePreset.baseUrl ?? 'http://192.168.1.10:11434'}
              help={settings.privateUrlsAllowed ? 'Any OpenAI-compatible base URL. Local network addresses are allowed.' : 'Any OpenAI-compatible base URL. Local network addresses require ASSISTANT_ALLOW_PRIVATE_URLS=true.'}
            />
          ) : (
            <p className="type-caption text-muted">
              Endpoint: <code className="rounded bg-inset px-1.5 py-0.5">{baseUrl}</code>{' '}
              <button type="button" onClick={() => setShowAdvancedUrl(true)} className="cursor-pointer underline hover:text-ink">
                Edit
              </button>
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button isBusy={isBusy} isDisabled={!canConnect || !modelName.trim()} onPress={() => void saveAndTest()}>
              Save & test
            </Button>
            <Button variant="secondary" isDisabled={!canConnect || isBusy} onPress={() => void loadModelsFromServer()}>
              Load models
            </Button>
            <Button variant="ghost" isDisabled={!canConnect || !modelName.trim() || isBusy} onPress={() => void save({ provider: 'custom' })}>
              Save only
            </Button>
          </div>
        </div>
      )}

      {isBuiltin && (
        <div>
          <Button variant="ghost" icon="checkmark-circle-02" isBusy={isBusy && !pull} isDisabled={!isReady || !!pull} onPress={() => void test()}>Test the model</Button>
        </div>
      )}

      {settings.agent && <McpServersPanel />}

      <ConfirmDialog
        isOpen={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing)}
        title={`Remove ${removing ?? 'this model'}?`}
        message="It is deleted from the built-in engine and frees its disk space. You can download it again later."
        confirmLabel="Remove"
        isDestructive
      />
    </div>
  );
};

export default AssistantSettingsPanel;
