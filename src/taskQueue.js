import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync } from './config.js';
import { redactSecrets } from './handoff.js';

const MAX_TASKS = 100;
const VALID_STATUSES = new Set(['pending', 'in_progress', 'completed', 'failed', 'cancelled']);

function clampText(val, maxLen = 4000) {
  const s = redactSecrets(String(val ?? '')).trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen - 1)}…`;
}

function normalizeFilesList(input, maxItems = 30) {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => clampText(item, 300))
    .filter(Boolean)
    .slice(0, maxItems);
}

/**
 * Persistent queue of numbered delegated tasks (#1, #2, #3...) shared across
 * MCP clients (Antigravity, Claude, ChatGPT, Gemini Web) and local BYOK subagents.
 */
export class TaskQueueManager {
  constructor({ dataDir, configManager, logger, onStateChange } = {}) {
    this.dataDir = path.resolve(dataDir || configManager?.dataDir || path.join(process.cwd(), 'data'));
    this.filePath = path.join(this.dataDir, 'tasks.json');
    this.configManager = configManager || null;
    this.logger = typeof logger === 'function' ? logger : null;
    this.onStateChange = typeof onStateChange === 'function' ? onStateChange : null;
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.state = this.#load();
  }

  #load() {
    if (fs.existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        const tasks = Array.isArray(parsed?.tasks) ? parsed.tasks : [];
        const maxId = tasks.reduce((acc, t) => Math.max(acc, Number(t?.id) || 0), 0);
        const nextId = Math.max(Number(parsed?.nextId) || 1, maxId + 1);
        return { version: 1, nextId, tasks };
      } catch {
        // Fall through to empty state.
      }
    }
    return { version: 1, nextId: 1, tasks: [] };
  }

  #save() {
    if (this.state.tasks.length > MAX_TASKS) {
      // Keep active/pending tasks first, prune oldest finished tasks.
      const active = this.state.tasks.filter((t) => t.status === 'pending' || t.status === 'in_progress');
      const finished = this.state.tasks
        .filter((t) => t.status !== 'pending' && t.status !== 'in_progress')
        .slice(-Math.max(0, MAX_TASKS - active.length));
      this.state.tasks = [...active, ...finished].sort((a, b) => a.id - b.id);
    }
    atomicWriteFileSync(this.filePath, JSON.stringify(this.state, null, 2));
    this.onStateChange?.();
  }

  #resolveWorkspacePath(requestedWorkspace, fallbackWorkspace) {
    const raw = String(requestedWorkspace || '').trim();
    if (raw && this.configManager) {
      return this.configManager.resolveAllowedWorkspace(raw);
    }
    if (raw) {
      return path.resolve(raw);
    }
    return fallbackWorkspace || this.configManager?.get()?.activeWorkspace || '';
  }

  buildClaimPrompt(task) {
    if (!task) return '';
    const wsName = task.workspace ? path.basename(task.workspace) : 'workspace activo';
    return (
      `Toma y ejecuta la tarea #${task.id} ("${task.title}") en PC-Operator-MCP (${wsName}). ` +
      `Llama primero a task_claim({ id: ${task.id} }), ejecuta los cambios y verificaciones indicadas, ` +
      `y al terminar reporta el resultado con task_complete({ id: ${task.id}, summary: "...", filesModified: [...] }).`
    );
  }

  enqueueTask({
    title,
    instructions,
    workspace = '',
    files = [],
    verification = '',
    sessionKey = 'default',
    clientLabel = 'MCP',
    activeWorkspace = ''
  } = {}) {
    const cleanTitle = clampText(title, 180);
    const cleanInstructions = clampText(instructions, 12000);
    if (!cleanTitle) {
      throw new Error('El título de la tarea (title) es obligatorio.');
    }
    if (!cleanInstructions) {
      throw new Error('Las instrucciones de la tarea (instructions) son obligatorias.');
    }

    const resolvedWorkspace = this.#resolveWorkspacePath(workspace, activeWorkspace);
    const now = new Date().toISOString();
    const task = {
      id: this.state.nextId++,
      title: cleanTitle,
      instructions: cleanInstructions,
      workspace: resolvedWorkspace,
      files: normalizeFilesList(files),
      verification: clampText(verification, 1000),
      status: 'pending',
      createdBy: String(clientLabel || 'MCP').slice(0, 64),
      createdBySession: String(sessionKey || 'default'),
      claimedBy: null,
      claimedBySession: null,
      claimedAt: null,
      completedAt: null,
      result: null,
      createdAt: now,
      updatedAt: now
    };

    this.state.tasks.push(task);
    this.#save();
    this.logger?.('info', 'tasks', `[${task.createdBy}] Tarea #${task.id} creada: ${task.title}`);

    return {
      ok: true,
      task,
      claimPrompt: this.buildClaimPrompt(task)
    };
  }

  listTasks({ status = '', workspace = '', limit = 30 } = {}) {
    const statusFilter = String(status || '').trim().toLowerCase();
    const wsFilter = String(workspace || '').trim().toLowerCase();
    const cap = Math.max(1, Math.min(Number(limit) || 30, 100));

    let items = [...this.state.tasks];
    if (statusFilter && VALID_STATUSES.has(statusFilter)) {
      items = items.filter((t) => t.status === statusFilter);
    }
    if (wsFilter) {
      items = items.filter((t) => {
        const full = String(t.workspace || '').toLowerCase();
        const base = path.basename(full);
        return full === wsFilter || base === wsFilter || full.includes(wsFilter);
      });
    }

    // Newest first for listing
    items.sort((a, b) => b.id - a.id);
    const sliced = items.slice(0, cap);

    return {
      total: items.length,
      tasks: sliced.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        workspace: t.workspace,
        files: t.files,
        createdBy: t.createdBy,
        claimedBy: t.claimedBy,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
        completedAt: t.completedAt,
        hasResult: Boolean(t.result)
      }))
    };
  }

  getTask(id) {
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      throw new Error(`ID de tarea inválido: ${id}`);
    }
    const task = this.state.tasks.find((t) => t.id === numId);
    if (!task) {
      throw new Error(`Tarea #${numId} no encontrada.`);
    }
    return {
      ...task,
      claimPrompt: this.buildClaimPrompt(task)
    };
  }

  claimTask({ id, sessionKey = 'default', clientLabel = 'MCP', harness = null, force = false } = {}) {
    const numId = Number(id);
    const task = this.state.tasks.find((t) => t.id === numId);
    if (!task) {
      throw new Error(`Tarea #${numId} no encontrada.`);
    }
    if (task.status === 'completed' || task.status === 'cancelled') {
      throw new Error(`La tarea #${numId} ya está en estado "${task.status}".`);
    }
    if (task.status === 'in_progress' && !force && task.claimedBySession && task.claimedBySession !== sessionKey) {
      throw new Error(
        `La tarea #${numId} ya está en curso por ${task.claimedBy || 'otra sesión'}. Usa force=true si deseas reasignarla.`
      );
    }

    let workspaceSwitched = false;
    let workspaceWarning = null;
    if (harness && task.workspace) {
      try {
        harness.selectWorkspace(task.workspace);
        workspaceSwitched = true;
      } catch (err) {
        workspaceWarning = err instanceof Error ? err.message : String(err);
      }
    }

    const now = new Date().toISOString();
    task.status = 'in_progress';
    task.claimedBy = String(clientLabel || 'MCP').slice(0, 64);
    task.claimedBySession = String(sessionKey || 'default');
    task.claimedAt = now;
    task.updatedAt = now;
    this.#save();

    this.logger?.('info', 'tasks', `[${task.claimedBy}] Reclamó tarea #${task.id}: ${task.title}`);

    return {
      ok: true,
      workspaceSwitched,
      ...(workspaceWarning ? { workspaceWarning } : {}),
      task: { ...task },
      nextStep: `Ejecuta la tarea en ${task.workspace || 'el workspace activo'} y al finalizar llama a task_complete({ id: ${task.id}, summary: "...", filesModified: [...], verificationResult: "..." }).`
    };
  }

  completeTask({
    id,
    summary,
    status = 'completed',
    filesModified = [],
    verificationResult = '',
    durationMs = null,
    provider = null,
    model = null,
    usage = null,
    sessionKey = 'default',
    clientLabel = 'MCP'
  } = {}) {
    const numId = Number(id);
    const task = this.state.tasks.find((t) => t.id === numId);
    if (!task) {
      throw new Error(`Tarea #${numId} no encontrada.`);
    }
    const finalStatus = status === 'failed' || status === 'cancelled' ? status : 'completed';
    const cleanSummary = clampText(summary, 8000);
    if (!cleanSummary) {
      throw new Error('El resumen (summary) es obligatorio para cerrar la tarea.');
    }

    const now = new Date().toISOString();
    task.status = finalStatus;
    if (!task.claimedBy) {
      task.claimedBy = String(clientLabel || 'MCP').slice(0, 64);
      task.claimedBySession = String(sessionKey || 'default');
      task.claimedAt = now;
    }
    task.completedAt = now;
    task.updatedAt = now;
    task.result = {
      summary: cleanSummary,
      filesModified: normalizeFilesList(filesModified, 50),
      verificationResult: clampText(verificationResult, 4000),
      ...(Number.isFinite(durationMs) ? { durationMs: Math.max(0, Math.round(durationMs)) } : {}),
      ...(provider ? { provider: String(provider) } : {}),
      ...(model ? { model: String(model) } : {}),
      ...(usage && typeof usage === 'object' ? { usage } : {})
    };

    this.#save();
    this.logger?.(
      finalStatus === 'completed' ? 'ok' : 'warn',
      'tasks',
      `[${task.claimedBy || clientLabel}] Tarea #${task.id} -> ${finalStatus}`
    );

    return {
      ok: true,
      task: { ...task }
    };
  }

  deleteTask(id) {
    const numId = Number(id);
    const before = this.state.tasks.length;
    this.state.tasks = this.state.tasks.filter((t) => t.id !== numId);
    if (this.state.tasks.length === before) {
      throw new Error(`Tarea #${numId} no encontrada.`);
    }
    this.#save();
    return true;
  }

  clearCompleted() {
    const before = this.state.tasks.length;
    this.state.tasks = this.state.tasks.filter((t) => t.status === 'pending' || t.status === 'in_progress');
    const removed = before - this.state.tasks.length;
    if (removed > 0) this.#save();
    return { removed };
  }

  getAdminSummary() {
    let pendingCount = 0;
    let inProgressCount = 0;
    let completedCount = 0;
    for (const t of this.state.tasks) {
      if (t.status === 'pending') pendingCount++;
      else if (t.status === 'in_progress') inProgressCount++;
      else if (t.status === 'completed') completedCount++;
    }
    const tasks = [...this.state.tasks]
      .sort((a, b) => b.id - a.id)
      .slice(0, 40)
      .map((t) => ({
        ...t,
        claimPrompt: this.buildClaimPrompt(t)
      }));
    return {
      pendingCount,
      inProgressCount,
      completedCount,
      tasks
    };
  }
}
