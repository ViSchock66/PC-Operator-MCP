import { useState } from 'preact/hooks';
import {
  clearCompletedTasks,
  createDelegatedTask,
  deleteDelegatedTask,
  deleteSubagentProvider,
  fetchSubagentModels,
  getTaskPrompt,
  runTaskWithByok,
  saveSubagentsConfig,
  testSubagentProvider,
  upsertSubagentProvider,
} from '../api/endpoints';
import type { SubagentPreset, SubagentProviderPublic, TaskItem } from '../api/types';
import { languageSignal, t } from '../i18n';
import { copyToClipboard } from '../lib/clipboard';
import { baseName, formatRelativeTime } from '../lib/format';
import { navigate, routeSignal, type AgentsSubtab } from '../state/router';
import { applyStateUpdate, stateSignal } from '../state/store';
import { Button, IconButton } from '../ui/Button';
import { ContentDialog } from '../ui/ContentDialog';
import { Select, TextField } from '../ui/FormControls';
import { Icon } from '../ui/Icon';
import { PageHeader } from '../ui/NavView';
import { SettingsCard, SettingsGroup } from '../ui/Settings';
import { StatusGlyph } from '../ui/Status';
import { pushToast } from '../ui/Toast';
import { ToggleSwitch } from '../ui/ToggleSwitch';
import { HandoffPage } from './Handoff';

function taskSeverity(status: string): 'success' | 'caution' | 'critical' | 'neutral' {
  if (status === 'completed') return 'success';
  if (status === 'in_progress') return 'caution';
  if (status === 'failed') return 'critical';
  return 'neutral';
}

function TasksSubtab() {
  const s = stateSignal.value!;
  const lang = languageSignal.value;
  const tasksState = s.tasks || { pendingCount: 0, inProgressCount: 0, completedCount: 0, tasks: [] };
  const tasks = tasksState.tasks || [];
  const subCfg = s.subagents?.config;
  const enabledProviders = (subCfg?.providers || []).filter((p) => p.enabled);
  const byokReady = Boolean(subCfg?.enabled && enabledProviders.length > 0);

  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [workspace, setWorkspace] = useState('');
  const [verification, setVerification] = useState('');
  const [selectedProvider, setSelectedProvider] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [busyForm, setBusyForm] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const handleCreate = async () => {
    if (!title.trim() || !instructions.trim()) {
      pushToast(t('agents.taskRequired'), 'error');
      return;
    }
    setBusyForm(true);
    try {
      const res = await createDelegatedTask({
        title: title.trim(),
        instructions: instructions.trim(),
        workspace: workspace.trim() || s.workspaces.active,
        verification: verification.trim() || undefined,
      });
      applyStateUpdate(res.state);
      setTitle('');
      setInstructions('');
      setVerification('');
      if (res.claimPrompt) {
        await copyToClipboard(res.claimPrompt, t('agents.toastTaskCreatedCopied'));
      } else {
        pushToast(t('agents.toastTaskCreated'));
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyForm(false);
    }
  };

  const handleCopyPrompt = async (task: TaskItem) => {
    try {
      const prompt = task.claimPrompt || (await getTaskPrompt(task.id)).prompt;
      await copyToClipboard(prompt, t('agents.toastPromptCopied'));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleRunByok = async (task: TaskItem) => {
    setBusyId(task.id);
    try {
      const res = await runTaskWithByok(task.id, {
        provider: selectedProvider || undefined,
      });
      applyStateUpdate(res.state);
      setExpandedId(task.id);
      pushToast(t('agents.toastByokDone', { id: task.id }));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: number) => {
    setBusyId(id);
    try {
      const res = await deleteDelegatedTask(id);
      applyStateUpdate(res.state);
      pushToast(t('agents.toastTaskDeleted'));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleClearCompleted = async () => {
    setBusyForm(true);
    try {
      const res = await clearCompletedTasks();
      applyStateUpdate(res.state);
      pushToast(t('agents.toastClearedTasks', { count: res.removed }));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusyForm(false);
    }
  };

  return (
    <div>
      <SettingsGroup title={t('agents.groupNewTask')}>
        <div class="rounded border border-stroke-card bg-card p-4 space-y-3">
          <div class="grid gap-3 min-[760px]:grid-cols-2">
            <TextField
              value={title}
              onValueChange={setTitle}
              placeholder={t('agents.taskTitlePlaceholder')}
            />
            <Select
              ariaLabel={t('agents.taskWorkspaceLabel')}
              value={workspace || s.workspaces.active}
              onValueChange={setWorkspace}
              options={(s.workspaces.allowed || []).map((w) => ({
                value: w,
                label: `${baseName(w)} (${w})`,
              }))}
            />
          </div>
          <textarea
            value={instructions}
            onInput={(e) => setInstructions((e.target as HTMLTextAreaElement).value)}
            placeholder={t('agents.taskInstructionsPlaceholder')}
            rows={3}
            class="w-full rounded border border-stroke-ctrl bg-ctrl px-3 py-2 text-[13px] text-fg outline-none focus:border-accent"
          />
          <div class="flex flex-wrap items-center gap-2">
            <div class="min-w-[220px] flex-1">
              <TextField
                value={verification}
                onValueChange={setVerification}
                placeholder={t('agents.taskVerificationPlaceholder')}
              />
            </div>
            <Button variant="accent" onClick={handleCreate} disabled={busyForm}>
              {t('agents.createTaskBtn')}
            </Button>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup
        title={t('agents.groupTaskQueue', {
          pending: tasksState.pendingCount,
          running: tasksState.inProgressCount,
        })}
        action={
          <div class="flex flex-wrap items-center gap-2">
            {enabledProviders.length > 0 ? (
              <Select
                ariaLabel={t('agents.taskProviderAuto')}
                value={selectedProvider}
                onValueChange={setSelectedProvider}
                options={[
                  { value: '', label: t('agents.taskProviderAuto') },
                  ...enabledProviders.map((p) => ({
                    value: p.id,
                    label: `${p.name} (${p.id})`,
                  })),
                ]}
              />
            ) : null}
            <Button onClick={handleClearCompleted} disabled={busyForm || tasks.length === 0}>
              {t('agents.clearCompletedBtn')}
            </Button>
          </div>
        }
      >
        {tasks.length === 0 ? (
          <div class="rounded border border-stroke-card bg-card px-4 py-3 text-[13px] text-fg-3">
            {t('agents.tasksEmpty')}
          </div>
        ) : (
          tasks.map((task) => {
            const isOpen = expandedId === task.id;
            const isBusy = busyId === task.id;
            return (
              <div key={task.id} class="rounded border border-stroke-card bg-card overflow-hidden">
                <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div class="flex min-w-0 flex-1 items-start gap-3">
                    <span class="mt-0.5 shrink-0">
                      <StatusGlyph severity={taskSeverity(task.status)} size={18} />
                    </span>
                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="font-mono text-[12px] font-semibold text-accent">#{task.id}</span>
                        <span class="text-[14px] font-semibold text-fg">{task.title}</span>
                        <span class="rounded bg-subtle px-2 py-0.5 text-[11px] text-fg-2">
                          {task.status}
                        </span>
                        {task.claimedBy ? (
                          <span class="text-[12px] text-fg-3">· {task.claimedBy}</span>
                        ) : null}
                        <span class="text-[12px] text-fg-3">
                          · {formatRelativeTime(task.updatedAt, lang)}
                        </span>
                      </div>
                      <div class="mt-0.5 truncate font-mono text-[12px] text-fg-3">
                        {baseName(task.workspace)} — {task.instructions}
                      </div>
                    </div>
                  </div>
                  <div class="flex shrink-0 items-center gap-2">
                    <Button onClick={() => handleCopyPrompt(task)} disabled={isBusy}>
                      {t('agents.copyPromptBtn')}
                    </Button>
                    {task.status === 'pending' || task.status === 'in_progress' ? (
                      <Button
                        variant="accent"
                        onClick={() => handleRunByok(task)}
                        disabled={isBusy || !byokReady}
                        title={!byokReady ? t('agents.byokDisabledHint') : undefined}
                      >
                        {isBusy ? t('agents.runningBtn') : t('agents.runByokBtn')}
                      </Button>
                    ) : null}
                    <IconButton
                      icon={isOpen ? 'chevron_down' : 'chevron_right'}
                      label={t('agents.toggleDetails')}
                      onClick={() => setExpandedId(isOpen ? null : task.id)}
                    />
                    <IconButton
                      icon="delete"
                      label={t('agents.deleteTaskBtn')}
                      onClick={() => handleDelete(task.id)}
                      disabled={isBusy}
                    />
                  </div>
                </div>
                {isOpen ? (
                  <div class="border-t border-stroke-card bg-bg/50 px-4 py-3 text-[12px] space-y-2">
                    <div>
                      <span class="font-semibold text-fg-2">{t('agents.detailInstructions')}: </span>
                      <span class="whitespace-pre-wrap text-fg-2">{task.instructions}</span>
                    </div>
                    {task.verification ? (
                      <div>
                        <span class="font-semibold text-fg-2">{t('agents.detailVerification')}: </span>
                        <span class="font-mono text-fg-3">{task.verification}</span>
                      </div>
                    ) : null}
                    {task.result ? (
                      <div class="rounded border border-stroke-card bg-card p-3 space-y-1">
                        <div class="font-semibold text-fg">
                          {t('agents.detailResult')}
                          {task.result.provider ? ` (${task.result.provider}/${task.result.model || ''})` : ''}
                        </div>
                        <div class="whitespace-pre-wrap text-fg-2">{task.result.summary}</div>
                        {task.result.filesModified?.length ? (
                          <div class="font-mono text-fg-3">
                            {t('agents.detailFiles')}: {task.result.filesModified.join(', ')}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </SettingsGroup>
    </div>
  );
}

function ByokSubtab() {
  const s = stateSignal.value!;
  const subState = s.subagents;
  const presets: SubagentPreset[] = subState?.presets || [];
  const cfg = subState?.config || {
    enabled: false,
    defaultProviderId: '',
    maxStepsDefault: 15,
    timeoutMs: 120000,
    allowCommands: true,
    allowOperator: false,
    providers: [],
  };

  const [preset, setPreset] = useState('deepseek');
  const [name, setName] = useState('DeepSeek');
  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com/v1');
  const [defaultModel, setDefaultModel] = useState('deepseek-chat');
  const [apiKey, setApiKey] = useState('');
  const [role, setRole] = useState('');
  const [agentSystemPrompt, setAgentSystemPrompt] = useState('');
  const [thinkingMode, setThinkingMode] = useState<'auto' | 'off' | 'on'>('auto');
  const [agentMaxSteps, setAgentMaxSteps] = useState('');
  const [agentTimeoutSec, setAgentTimeoutSec] = useState('');
  const [agentTemp, setAgentTemp] = useState('');
  const [maxSteps, setMaxSteps] = useState(String(cfg.maxStepsDefault || 20));
  const [timeoutSec, setTimeoutSec] = useState(String(Math.round((cfg.timeoutMs || 240000) / 1000)));
  const [busy, setBusy] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<SubagentProviderPublic | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [modelFilter, setModelFilter] = useState('');
  const [fetchingModels, setFetchingModels] = useState(false);

  const handlePresetChange = (nextPreset: string) => {
    setPreset(nextPreset);
    setAvailableModels([]);
    setModelFilter('');
    const found = presets.find((p) => p.id === nextPreset);
    if (found) {
      if (!editingId) setName(found.name);
      if (found.baseUrl) setBaseUrl(found.baseUrl);
      if (found.defaultModel) setDefaultModel(found.defaultModel);
    }
  };

  const handleFetchModels = async () => {
    if (!baseUrl.trim()) {
      pushToast(t('agents.providerRequired'), 'error');
      return;
    }
    setFetchingModels(true);
    try {
      const res = await fetchSubagentModels({
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
        providerId: editingId || undefined,
      });
      if (res.ok && Array.isArray(res.models)) {
        setAvailableModels(res.models);
        setModelFilter('');
        pushToast(`${res.models.length} modelos cargados`);
      } else {
        pushToast(res.error || 'No se pudieron cargar los modelos', 'error');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setFetchingModels(false);
    }
  };

  const handleStartEdit = (p: SubagentProviderPublic) => {
    setEditingId(p.id);
    setPreset(p.preset || 'custom');
    setName(p.name);
    setBaseUrl(p.baseUrl);
    setDefaultModel(p.defaultModel);
    setApiKey('');
    setRole(p.role || '');
    setAgentSystemPrompt(p.systemPrompt || '');
    setThinkingMode(p.disableThinking === true ? 'off' : p.disableThinking === false ? 'on' : 'auto');
    setAgentMaxSteps(p.maxSteps ? String(p.maxSteps) : '');
    setAgentTimeoutSec(p.timeoutMs ? String(Math.round(p.timeoutMs / 1000)) : '');
    setAgentTemp(p.temperature !== null && p.temperature !== undefined ? String(p.temperature) : '');
    setAvailableModels([]);
    setModelFilter('');
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setApiKey('');
    setRole('');
    setAgentSystemPrompt('');
    setThinkingMode('auto');
    setAgentMaxSteps('');
    setAgentTimeoutSec('');
    setAgentTemp('');
    setAvailableModels([]);
    setModelFilter('');
  };

  const handleSaveConfig = async (patch: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await saveSubagentsConfig(patch);
      applyStateUpdate(res.state);
      pushToast(t('agents.toastConfigSaved'));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddProvider = async () => {
    if (!baseUrl.trim() || !defaultModel.trim()) {
      pushToast(t('agents.providerRequired'), 'error');
      return;
    }
    setBusy(true);
    try {
      const parsedMaxSteps = agentMaxSteps.trim() ? Number(agentMaxSteps) : null;
      const parsedTimeoutMs = agentTimeoutSec.trim() ? Number(agentTimeoutSec) * 1000 : null;
      const parsedTemp = agentTemp.trim() ? Number(agentTemp) : null;
      const res = await upsertSubagentProvider({
        id: editingId || undefined,
        name: name.trim() || preset,
        preset,
        baseUrl: baseUrl.trim(),
        defaultModel: defaultModel.trim(),
        apiKey: apiKey.trim() || undefined,
        role: role.trim(),
        systemPrompt: agentSystemPrompt.trim(),
        disableThinking: thinkingMode === 'off' ? true : thinkingMode === 'on' ? false : null,
        maxSteps: parsedMaxSteps !== null && Number.isFinite(parsedMaxSteps) ? parsedMaxSteps : null,
        timeoutMs: parsedTimeoutMs !== null && Number.isFinite(parsedTimeoutMs) ? parsedTimeoutMs : null,
        temperature: parsedTemp !== null && Number.isFinite(parsedTemp) ? parsedTemp : null,
      });
      applyStateUpdate(res.state);
      handleCancelEdit();
      pushToast(t('agents.toastProviderSaved'));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    try {
      const res = await testSubagentProvider(id);
      if (res.ok) {
        pushToast(
          t('agents.toastTestOk', {
            model: res.model || id,
            ms: res.latencyMs || 0,
          }),
        );
      } else {
        pushToast(res.error || 'Error', 'error');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      const res = await deleteSubagentProvider(confirmDelete.id);
      applyStateUpdate(res.state);
      pushToast(t('agents.toastProviderDeleted'));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <SettingsGroup title={t('agents.groupByokGeneral')}>
        <SettingsCard
          icon="plug_connected"
          title={t('agents.byokEnableTitle')}
          description={t('agents.byokEnableDesc')}
          action={
            <ToggleSwitch
              checked={cfg.enabled}
              disabled={busy}
              label={t('agents.byokEnableTitle')}
              onChange={(next) => handleSaveConfig({ enabled: next })}
            />
          }
        />
        <SettingsCard
          icon="window_console"
          title={t('agents.byokCommandsTitle')}
          description={t('agents.byokCommandsDesc')}
          action={
            <ToggleSwitch
              checked={cfg.allowCommands}
              disabled={busy}
              label={t('agents.byokCommandsTitle')}
              onChange={(next) => handleSaveConfig({ allowCommands: next })}
            />
          }
        />
        <SettingsCard
          icon="globe"
          title={t('agents.byokOperatorTitle')}
          description={t('agents.byokOperatorDesc')}
          action={
            <ToggleSwitch
              checked={cfg.allowOperator}
              disabled={busy}
              label={t('agents.byokOperatorTitle')}
              onChange={(next) => handleSaveConfig({ allowOperator: next })}
            />
          }
        />
        <SettingsCard
          icon="options"
          title={t('agents.byokMaxStepsTitle')}
          description={t('agents.byokMaxStepsDesc')}
          action={
            <div class="flex items-center gap-2">
              <div class="w-20">
                <TextField value={maxSteps} onValueChange={setMaxSteps} />
              </div>
              <Button
                onClick={() => handleSaveConfig({ maxStepsDefault: Number(maxSteps) || 20 })}
                disabled={busy}
              >
                {t('agents.saveBtn')}
              </Button>
            </div>
          }
        />
        <SettingsCard
          icon="options"
          title={t('agents.byokTimeoutTitle')}
          description={t('agents.byokTimeoutDesc')}
          action={
            <div class="flex items-center gap-2">
              <div class="w-24">
                <TextField value={timeoutSec} onValueChange={setTimeoutSec} />
              </div>
              <Button
                onClick={() => handleSaveConfig({ timeoutMs: (Number(timeoutSec) || 240) * 1000 })}
                disabled={busy}
              >
                {t('agents.saveBtn')}
              </Button>
            </div>
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t('agents.groupAddProvider')}>
        <div class="rounded border border-stroke-card bg-card p-4 space-y-3">
          <div class="grid gap-3 min-[760px]:grid-cols-2">
            <Select
              ariaLabel={t('agents.presetLabel')}
              value={preset}
              onValueChange={handlePresetChange}
              options={presets.map((p) => ({ value: p.id, label: p.name }))}
            />
            <TextField
              value={name}
              onValueChange={setName}
              placeholder={t('agents.providerNamePlaceholder')}
            />
          </div>
          <div class="grid gap-3 min-[760px]:grid-cols-2">
            <TextField
              value={baseUrl}
              onValueChange={setBaseUrl}
              placeholder="https://api.deepseek.com/v1"
            />
            <div class="flex items-center gap-2">
              <div class="flex-1">
                <TextField
                  value={defaultModel}
                  onValueChange={setDefaultModel}
                  placeholder="deepseek-chat"
                />
              </div>
              <Button
                onClick={handleFetchModels}
                disabled={
                  fetchingModels ||
                  busy ||
                  (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(baseUrl.trim()) &&
                    !apiKey.trim() &&
                    !(editingId && cfg.providers.find((p) => p.id === editingId)?.hasApiKey))
                }
              >
                {fetchingModels ? 'Cargando...' : 'Cargar modelos'}
              </Button>
            </div>
          </div>
          {availableModels.length > 0 ? (() => {
            const q = modelFilter.trim().toLowerCase();
            const filtered = q
              ? availableModels.filter((m) => m.toLowerCase().includes(q))
              : availableModels;
            const visible = filtered.slice(0, 80);
            return (
              <div class="grid gap-2 min-[760px]:grid-cols-2">
                <TextField
                  value={modelFilter}
                  onValueChange={setModelFilter}
                  placeholder={`Filtrar ${availableModels.length} modelos (ej. nemotron, qwen)...`}
                />
                <Select
                  ariaLabel="Modelos disponibles"
                  value={visible.includes(defaultModel) ? defaultModel : ''}
                  onValueChange={(val) => {
                    if (val) setDefaultModel(val);
                  }}
                  options={[
                    { value: '', label: `Seleccionar modelo (${filtered.length})` },
                    ...visible.map((m) => ({ value: m, label: m })),
                  ]}
                />
              </div>
            );
          })() : null}
          <div class="grid gap-3 min-[760px]:grid-cols-2">
            <TextField
              value={role}
              onValueChange={setRole}
              placeholder={t('agents.agentRolePlaceholder')}
            />
            <div class="grid grid-cols-4 gap-2">
              <Select
                ariaLabel={t('agents.agentThinkingLabel')}
                value={thinkingMode}
                onValueChange={(v) => setThinkingMode((v as 'auto' | 'off' | 'on') || 'auto')}
                options={[
                  { value: 'auto', label: t('agents.agentThinkingAuto') },
                  { value: 'off', label: t('agents.agentThinkingOff') },
                  { value: 'on', label: t('agents.agentThinkingOn') },
                ]}
              />
              <TextField
                value={agentTemp}
                onValueChange={setAgentTemp}
                placeholder={t('agents.agentTempPlaceholder')}
              />
              <TextField
                value={agentMaxSteps}
                onValueChange={setAgentMaxSteps}
                placeholder={t('agents.agentMaxStepsPlaceholder')}
              />
              <TextField
                value={agentTimeoutSec}
                onValueChange={setAgentTimeoutSec}
                placeholder={t('agents.agentTimeoutPlaceholder')}
              />
            </div>
          </div>
          <textarea
            value={agentSystemPrompt}
            onInput={(e) => setAgentSystemPrompt((e.target as HTMLTextAreaElement).value)}
            placeholder={t('agents.agentSystemPromptPlaceholder')}
            rows={2}
            class="w-full rounded border border-stroke-ctrl bg-ctrl px-3 py-2 text-[13px] text-fg outline-none focus:border-accent"
          />
          <div class="flex flex-wrap items-center gap-2">
            <div class="min-w-[220px] flex-1">
              <TextField
                value={apiKey}
                onValueChange={setApiKey}
                type="password"
                placeholder={t('agents.apiKeyPlaceholder')}
              />
            </div>
            {editingId ? (
              <Button onClick={handleCancelEdit} disabled={busy}>
                {t('common.cancel')}
              </Button>
            ) : null}
            <Button variant="accent" onClick={handleAddProvider} disabled={busy}>
              {editingId ? t('agents.saveBtn') : t('agents.addProviderBtn')}
            </Button>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title={t('agents.groupProviders')}>
        {cfg.providers.length === 0 ? (
          <div class="rounded border border-stroke-card bg-card px-4 py-3 text-[13px] text-fg-3">
            {t('agents.providersEmpty')}
          </div>
        ) : (
          cfg.providers.map((p) => {
            const isDefault = cfg.defaultProviderId === p.id;
            const isTesting = testingId === p.id;
            const rt = p.runtime;
            const isRunning = rt?.status === 'running' && (rt.activeCount || 0) > 0;
            const metaParts = [
              `id=${p.id}`,
              p.role || '',
              p.hasApiKey ? p.apiKeyPreview : t('agents.noApiKey'),
              rt ? `${rt.totalRuns} runs` : '',
              p.temperature !== null && p.temperature !== undefined ? `temp=${p.temperature}` : '',
              p.maxSteps ? `steps=${p.maxSteps}` : '',
              p.timeoutMs ? `${Math.round(p.timeoutMs / 1000)}s` : '',
            ].filter(Boolean);
            return (
              <SettingsCard
                key={p.id}
                icon="key"
                title={`${p.name} (${p.defaultModel})`}
                description={`${metaParts.join(' · ')}`}
                action={
                  <div class="flex flex-wrap items-center gap-2">
                    <span
                      class={`rounded px-2 py-1 text-[11px] font-semibold ${
                        isRunning ? 'bg-amber-500/20 text-amber-400' : 'bg-subtle text-fg-2'
                      }`}
                    >
                      {isRunning
                        ? t('agents.agentStatusRunning', { count: rt?.activeCount || 1 })
                        : t('agents.agentStatusIdle')}
                    </span>
                    {isDefault ? (
                      <span class="rounded bg-accent/15 px-2 py-1 text-[11px] font-semibold text-accent">
                        {t('agents.defaultBadge')}
                      </span>
                    ) : (
                      <Button
                        onClick={() => handleSaveConfig({ defaultProviderId: p.id })}
                        disabled={busy}
                      >
                        {t('agents.setDefaultBtn')}
                      </Button>
                    )}
                    <Button onClick={() => handleStartEdit(p)} disabled={busy}>
                      Editar
                    </Button>
                    <Button onClick={() => handleTest(p.id)} disabled={isTesting || busy}>
                      {isTesting ? t('agents.testingBtn') : t('agents.testBtn')}
                    </Button>
                    <IconButton
                      icon="delete"
                      label={t('agents.deleteProviderBtn')}
                      onClick={() => setConfirmDelete(p)}
                      disabled={busy}
                    />
                  </div>
                }
              />
            );
          })
        )}
      </SettingsGroup>

      <ContentDialog
        open={Boolean(confirmDelete)}
        title={t('agents.confirmDeleteProviderTitle')}
        confirmLabel={t('agents.deleteProviderBtn')}
        cancelLabel={t('common.cancel')}
        onClose={() => setConfirmDelete(null)}
        onConfirm={handleDelete}
      >
        {t('agents.confirmDeleteProviderBody', { name: confirmDelete?.name || '' })}
      </ContentDialog>
    </div>
  );
}

export function AgentsPage() {
  const s = stateSignal.value;
  const subtab = routeSignal.value.subtab;
  const activeTab: AgentsSubtab =
    subtab === 'handoff' || subtab === 'byok' ? subtab : 'tasks';

  if (!s) {
    return (
      <div>
        <PageHeader title={t('nav.agents')} />
      </div>
    );
  }

  const tabs: Array<{ id: AgentsSubtab; label: string }> = [
    { id: 'tasks', label: t('agents.tabTasks') },
    { id: 'handoff', label: t('agents.tabHandoff') },
    { id: 'byok', label: t('agents.tabByok') },
  ];

  return (
    <div>
      <PageHeader title={t('nav.agents')} />

      <div role="tablist" class="mb-6 flex items-center gap-6 border-b border-stroke-card">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active ? 'true' : 'false'}
              onClick={() => navigate('agents', tab.id)}
              class={`relative pb-2.5 text-[14px] leading-5 transition-colors duration-[83ms] cursor-pointer bg-transparent border-0 ${
                active ? 'font-semibold text-fg' : 'text-fg-2 hover:text-fg'
              }`}
            >
              {tab.label}
              {active ? (
                <span class="absolute right-0 bottom-[-1px] left-0 h-[3px] rounded-full bg-accent" />
              ) : null}
            </button>
          );
        })}
      </div>

      {activeTab === 'tasks' ? <TasksSubtab /> : null}
      {activeTab === 'handoff' ? <HandoffPage embedded /> : null}
      {activeTab === 'byok' ? <ByokSubtab /> : null}
    </div>
  );
}
