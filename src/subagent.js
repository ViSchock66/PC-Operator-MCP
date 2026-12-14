import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from './handoff.js';

const MAX_TOOL_OUTPUT_CHARS = 16000;

function isDeepSeekApiTarget(preset, baseUrl) {
  return preset === 'deepseek' || /api\.deepseek\.com/i.test(String(baseUrl || ''));
}

export function isDeepSeekPeakUtc(date = new Date()) {
  const day = date.getUTCDay();
  if (day === 0 || day === 6) return false;
  const hour = date.getUTCHours();
  return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
}

export function estimateSubagentCostUsd({ preset, baseUrl, model, cacheHitTokens = 0, cacheMissTokens = 0, completionTokens = 0, date = new Date() }) {
  if (!isDeepSeekApiTarget(preset, baseUrl)) return 0;
  const m = String(model || '').toLowerCase();
  const mult = isDeepSeekPeakUtc(date) ? 2 : 1;
  const rates = m.includes('pro')
    ? { hit: 0.022, miss: 0.66, out: 1.98 }
    : { hit: 0.003, miss: 0.15, out: 0.60 };
  const usd =
    (cacheHitTokens / 1e6) * rates.hit * mult +
    (cacheMissTokens / 1e6) * rates.miss * mult +
    (completionTokens / 1e6) * rates.out * mult;
  return Number(usd.toFixed(6));
}


export const SUBAGENT_PRESETS = {
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-flash',
    requiresApiKey: true
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-chat',
    requiresApiKey: true
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini API',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    requiresApiKey: true
  },
  nvidia: {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
    requiresApiKey: true
  },
  ollama: {
    id: 'ollama',
    name: 'Ollama (Local)',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5-coder:7b',
    requiresApiKey: false
  },
  lmstudio: {
    id: 'lmstudio',
    name: 'LM Studio (Local)',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
    requiresApiKey: false
  },
  custom: {
    id: 'custom',
    name: 'Personalizado',
    baseUrl: '',
    defaultModel: '',
    requiresApiKey: true
  }
};

function serializeToolResult(res) {
  let text = '';
  if (res && typeof res === 'object' && Array.isArray(res.content)) {
    const parts = [];
    for (const item of res.content) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'text' && typeof item.text === 'string') {
        parts.push(item.text);
      } else if (item.type === 'image') {
        parts.push(`[Imagen ${item.mimeType || 'image'} adjunta]`);
      }
    }
    text = parts.join('\n');
  } else if (typeof res === 'string') {
    text = res;
  } else {
    try {
      text = JSON.stringify(res, null, 2);
    } catch {
      text = String(res ?? '');
    }
  }
  const clean = redactSecrets(text);
  if (clean.length <= MAX_TOOL_OUTPUT_CHARS) return clean;
  return `${clean.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n...[salida truncada a ${MAX_TOOL_OUTPUT_CHARS} caracteres]`;
}

function buildOpenAiTools({ harness, operatorBridge, operatorTools, toolset, allowCommands, allowOperator }) {
  const defs = [];
  const handlers = new Map();

  const addTool = (name, description, parameters, fn) => {
    defs.push({
      type: 'function',
      function: { name, description, parameters }
    });
    handlers.set(name, fn);
  };

  // Readonly tools (always included)
  addTool(
    'workspace_info',
    'Devuelve el workspace activo, permisos y estado Git resumido.',
    { type: 'object', properties: {} },
    () => harness.workspaceInfo()
  );

  addTool(
    'list_dir',
    'Lista archivos y subcarpetas dentro del workspace activo.',
    {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Ruta relativa (defecto ".")' },
        depth: { type: 'integer', description: 'Profundidad 1-5 (defecto 2)' }
      }
    },
    (args) => harness.listDir(args)
  );

  addTool(
    'find_files',
    'Busca archivos por patrón glob dentro del workspace.',
    {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Patrón glob, ej. "**/*.js"' },
        path: { type: 'string', description: 'Subcarpeta inicial (defecto ".")' }
      },
      required: ['pattern']
    },
    (args) => harness.findFiles(args)
  );

  addTool(
    'search_text',
    'Busca texto o regex dentro de archivos del workspace.',
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Texto o regex a buscar' },
        path: { type: 'string', description: 'Subcarpeta o archivo (defecto ".")' },
        isRegex: { type: 'boolean' },
        filePattern: { type: 'string' }
      },
      required: ['query']
    },
    (args) => harness.searchText(args)
  );

  addTool(
    'read_file',
    'Lee un archivo del workspace por rango de líneas.',
    {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Ruta relativa al workspace' },
        startLine: { type: 'integer' },
        endLine: { type: 'integer' }
      },
      required: ['path']
    },
    (args) => harness.readFile(args)
  );

  addTool(
    'file_outline',
    'Devuelve clases, funciones, métodos o encabezados con sus líneas (1 a 10 archivos) para localizar bloques rápidamente.',
    {
      type: 'object',
      properties: {
        path: { type: 'string' },
        paths: { type: 'array', items: { type: 'string' } },
        maxSymbols: { type: 'integer' }
      }
    },
    (args) => harness.fileOutline(args)
  );

  addTool(
    'read_files',
    'Lee múltiples archivos de texto en lote (máximo 10, con rangos opcionales startLine/endLine o "ruta:inicio-fin").',
    {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' } },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              startLine: { type: 'integer' },
              endLine: { type: 'integer' }
            },
            required: ['path']
          }
        },
        maxLinesPerFile: { type: 'integer' }
      }
    },
    (args) => harness.readFiles(args)
  );

  addTool(
    'git_harness',
    'Ejecuta operaciones Git de solo lectura (status, diff, log, branches).',
    {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['status', 'diff', 'log', 'branches'] },
        path: { type: 'string' },
        count: { type: 'integer' }
      }
    },
    (args) => harness.gitHarness(args)
  );

  if (toolset === 'code' || toolset === 'code_with_operator') {
    addTool(
      'write_file',
      'Crea o sobrescribe un archivo dentro del workspace.',
      {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
          append: { type: 'boolean' }
        },
        required: ['path', 'content']
      },
      (args) => harness.writeFile(args)
    );

    addTool(
      'edit_file',
      'Reemplaza un bloque exacto en un archivo existente (para 2+ cambios usa apply_edits).',
      {
        type: 'object',
        properties: {
          path: { type: 'string' },
          target: { type: 'string' },
          replacement: { type: 'string' },
          replaceAll: { type: 'boolean' }
        },
        required: ['path', 'target', 'replacement']
      },
      (args) => harness.editFile(args)
    );

    addTool(
      'apply_edits',
      'Aplica múltiples reemplazos exactos en uno o varios archivos de forma atómica en una sola llamada, con verifyCommand opcional.',
      {
        type: 'object',
        properties: {
          edits: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string' },
                target: { type: 'string' },
                replacement: { type: 'string' },
                replaceAll: { type: 'boolean' }
              },
              required: ['path', 'target', 'replacement']
            }
          },
          verifyCommand: { type: 'string' },
          verifyCwd: { type: 'string' },
          verifyTimeoutMs: { type: 'integer' }
        },
        required: ['edits']
      },
      (args) => harness.applyEdits(args)
    );

    addTool(
      'move_path',
      'Mueve o renombra un archivo o carpeta dentro del workspace.',
      {
        type: 'object',
        properties: {
          source: { type: 'string' },
          destination: { type: 'string' }
        },
        required: ['source', 'destination']
      },
      (args) => harness.movePath(args)
    );

    addTool(
      'delete_path',
      'Elimina un archivo o carpeta dentro del workspace.',
      {
        type: 'object',
        properties: {
          path: { type: 'string' },
          recursive: { type: 'boolean' }
        },
        required: ['path']
      },
      (args) => harness.deletePath(args)
    );

    if (allowCommands) {
      addTool(
        'run_command',
        'Ejecuta un comando PowerShell en el workspace activo.',
        {
          type: 'object',
          properties: {
            command: { type: 'string' },
            cwd: { type: 'string' },
            timeoutMs: { type: 'integer' }
          },
          required: ['command']
        },
        (args) => harness.runCommand(args)
      );
    }
  }

  if (toolset === 'code_with_operator' && allowOperator && operatorBridge && Array.isArray(operatorTools)) {
    for (const opTool of operatorTools) {
      if (!opTool?.name || handlers.has(opTool.name)) continue;
      addTool(
        opTool.name,
        opTool.description || `Herramienta Operator: ${opTool.name}`,
        opTool.inputSchema && typeof opTool.inputSchema === 'object'
          ? opTool.inputSchema
          : { type: 'object', properties: {} },
        (args) => operatorBridge.callTool(opTool.name, args)
      );
    }
  }

  return { defs, handlers };
}

const RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504]);

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function compactMessagesForModel(
  messages,
  { keepRecentTools = 3, compactThresholdChars = 1200, compactHeadChars = 600 } = {}
) {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const toolIndices = [];
  for (let i = 0; i < messages.length; i++) {
    if (messages[i]?.role === 'tool') {
      toolIndices.push(i);
    }
  }
  const keepThresholdIndex = toolIndices.length > keepRecentTools
    ? toolIndices[toolIndices.length - keepRecentTools]
    : 0;

  return messages.map((msg, idx) => {
    if (
      msg?.role === 'tool' &&
      idx < keepThresholdIndex &&
      typeof msg.content === 'string' &&
      msg.content.length > compactThresholdChars
    ) {
      return {
        ...msg,
        content: `${msg.content.slice(0, compactHeadChars)}\n...[salida anterior compactada (${msg.content.length} chars) para ahorrar contexto]`
      };
    }
    return msg;
  });
}

async function callChatCompletions({
  baseUrl,
  apiKey,
  preset,
  model,
  messages,
  tools,
  maxTokens,
  temperature,
  timeoutMs,
  disableThinking = false,
  maxRetries = 2,
  overallDeadlineMs = null
}) {
  const endpoint = `${String(baseUrl || '').replace(/\/+$/, '')}/chat/completions`;
  const headers = {
    'Content-Type': 'application/json'
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (preset === 'openrouter') {
    headers['HTTP-Referer'] = 'https://github.com/ViSchock66/PC-Operator-MCP';
    headers['X-Title'] = 'PC-Operator-MCP Subagent';
  }

  const body = {
    model,
    messages,
    ...(Array.isArray(tools) && tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
    ...(Number.isFinite(maxTokens) ? { max_tokens: maxTokens } : {}),
    ...(Number.isFinite(temperature) ? { temperature } : {}),
    ...(disableThinking ? (isDeepSeekApiTarget(preset, baseUrl) ? { thinking: { type: 'disabled' } } : { chat_template_kwargs: { enable_thinking: false } }) : {})
  };
  const payloadJson = JSON.stringify(body);

  let attempt = 0;
  while (true) {
    const remainingOverall = overallDeadlineMs ? overallDeadlineMs - Date.now() : Infinity;
    if (overallDeadlineMs && remainingOverall <= 0) {
      throw new Error('Tiempo máximo total excedido antes de completar la llamada al modelo.');
    }
    const perCallTimeout = Math.max(5000, Math.min(Number(timeoutMs) || 60000, remainingOverall));

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: payloadJson,
        signal: AbortSignal.timeout(perCallTimeout)
      });

      const rawText = await res.text();
      let parsed = null;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        // Keep null.
      }

      if (!res.ok) {
        if (RETRYABLE_HTTP_STATUSES.has(res.status) && attempt < maxRetries) {
          const backoffMs = Math.min(1500 * (2 ** attempt), overallDeadlineMs ? Math.max(0, overallDeadlineMs - Date.now() - 1000) : 5000);
          if (backoffMs >= 200) {
            attempt++;
            await sleepMs(backoffMs);
            continue;
          }
        }
        const apiErr = parsed?.error?.message || parsed?.message || rawText.slice(0, 300);
        throw new Error(`HTTP ${res.status} (${endpoint}): ${apiErr}`);
      }

      if (!parsed || !Array.isArray(parsed.choices) || parsed.choices.length === 0) {
        throw new Error(`Respuesta inválida del proveedor ${endpoint}: falta choices.`);
      }

      return parsed;
    } catch (err) {
      const isTimeoutOrAbort = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      const isDeadlineExpired = overallDeadlineMs && Date.now() >= overallDeadlineMs;
      const isTransientNetwork = !isTimeoutOrAbort && !isDeadlineExpired && !String(err?.message || '').startsWith('HTTP ');
      if (isTransientNetwork && attempt < maxRetries) {
        const backoffMs = Math.min(1500 * (2 ** attempt), overallDeadlineMs ? Math.max(0, overallDeadlineMs - Date.now() - 1000) : 5000);
        if (backoffMs >= 200) {
          attempt++;
          await sleepMs(backoffMs);
          continue;
        }
      }
      throw err;
    }
  }
}

/**
 * Executes delegated coding/inspection tasks against any OpenAI-compatible BYOK provider
 * using the session's isolated WorkspaceHarness and optional OperatorBridge.
 */
export class SubagentRunner {
  constructor({ configManager, taskQueue = null, operatorBridgePool = null, rootHarness = null, logger = null } = {}) {
    this.configManager = configManager;
    this.taskQueue = taskQueue;
    this.operatorBridgePool = operatorBridgePool;
    this.rootHarness = rootHarness;
    this.logger = typeof logger === 'function' ? logger : null;
    this.agentRuntime = new Map();
  }

  #ensureRuntime(providerId) {
    const key = String(providerId || 'default');
    let rec = this.agentRuntime.get(key);
    if (!rec) {
      rec = {
        activeRuns: [],
        totalRuns: 0,
        succeededRuns: 0,
        failedRuns: 0,
        totalTokens: 0,
        lastDurationMs: null,
        lastError: null,
        lastRunAt: null
      };
      this.agentRuntime.set(key, rec);
    }
    return rec;
  }

  getAgentRuntime(providerId) {
    const rec = this.#ensureRuntime(providerId);
    return {
      status: rec.activeRuns.length > 0 ? 'running' : 'idle',
      activeCount: rec.activeRuns.length,
      activeRuns: rec.activeRuns.map((r) => ({ ...r })),
      totalRuns: rec.totalRuns,
      succeededRuns: rec.succeededRuns,
      failedRuns: rec.failedRuns,
      totalTokens: rec.totalTokens,
      lastDurationMs: rec.lastDurationMs,
      lastError: rec.lastError,
      lastRunAt: rec.lastRunAt
    };
  }


  #getUsageLogPath() {
    const dataDir = this.configManager?.dataDir
      || (this.configManager?.configPath ? path.dirname(this.configManager.configPath) : null)
      || path.resolve(process.cwd(), 'data');
    return path.join(dataDir, 'subagent_usage.jsonl');
  }

  #appendUsageLog(entry) {
    try {
      const logPath = this.#getUsageLogPath();
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
      fs.appendFileSync(logPath, JSON.stringify(entry) + '\n', 'utf8');
    } catch {
      // Non-fatal telemetry write error.
    }
  }

  getUsageSummary() {
    const logPath = this.#getUsageLogPath();
    const entries = [];
    if (fs.existsSync(logPath)) {
      const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        try {
          entries.push(JSON.parse(line));
        } catch {
          // Skip malformed lines.
        }
      }
    }
    const now = Date.now();
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const weekAgo = now - 7 * 24 * 60 * 60 * 1000;
    const agg = (list) => {
      let runs = 0, promptTokens = 0, cacheHitTokens = 0, cacheMissTokens = 0, completionTokens = 0, totalTokens = 0, estCostUsd = 0;
      for (const e of list) {
        runs += 1;
        promptTokens += Number(e.promptTokens || 0);
        cacheHitTokens += Number(e.cacheHitTokens || 0);
        cacheMissTokens += Number(e.cacheMissTokens || 0);
        completionTokens += Number(e.completionTokens || 0);
        totalTokens += Number(e.totalTokens || 0);
        estCostUsd += Number(e.estCostUsd || 0);
      }
      const cacheHitRate = promptTokens > 0 ? Number((cacheHitTokens / promptTokens).toFixed(4)) : 0;
      return { runs, promptTokens, cacheHitTokens, cacheMissTokens, completionTokens, totalTokens, cacheHitRate, estCostUsd: Number(estCostUsd.toFixed(6)) };
    };
    const byWorkspace = {};
    for (const e of entries) {
      const ws = e.workspace || 'default';
      if (!byWorkspace[ws]) byWorkspace[ws] = [];
      byWorkspace[ws].push(e);
    }
    const workspaces = Object.fromEntries(Object.entries(byWorkspace).map(([k, v]) => [k, agg(v)]));
    return {
      ok: true,
      logPath,
      last24h: agg(entries.filter((e) => Date.parse(e.ts || '') >= dayAgo)),
      last7d: agg(entries.filter((e) => Date.parse(e.ts || '') >= weekAgo)),
      allTime: agg(entries),
      byWorkspace: workspaces,
      recent: entries.slice(-15).reverse()
    };
  }

  async getProviderBalance(providerId) {
    const provider = this.configManager.getSubagentProvider(providerId);
    if (!provider) {
      throw new Error(`Proveedor '${providerId}' no encontrado.`);
    }
    if (!isDeepSeekApiTarget(provider.preset, provider.baseUrl)) {
      return { ok: true, supported: false, provider: provider.id, message: 'Consulta de saldo solo disponible para DeepSeek API.' };
    }
    if (!provider.apiKey) {
      throw new Error('El proveedor DeepSeek no tiene API key configurada.');
    }
    const res = await fetch('https://api.deepseek.com/user/balance', {
      method: 'GET',
      headers: { Authorization: `Bearer ${provider.apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000)
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`DeepSeek balance HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    const data = JSON.parse(text);
    return {
      ok: true,
      supported: true,
      provider: provider.id,
      isAvailable: Boolean(data.is_available),
      balanceInfos: Array.isArray(data.balance_infos) ? data.balance_infos : []
    };
  }

  listPublicProviders() {
    const publicCfg = this.configManager.getPublicSubagentsConfig();
    let activeRunsCount = 0;
    const providers = (publicCfg.providers || []).map((p) => {
      const runtime = this.getAgentRuntime(p.id);
      activeRunsCount += runtime.activeCount;
      return {
        ...p,
        runtime
      };
    });
    return {
      presets: Object.values(SUBAGENT_PRESETS),
      activeRunsCount,
      config: {
        ...publicCfg,
        providers
      }
    };
  }

  async testProvider(providerId) {
    const provider = this.configManager.getSubagentProvider(providerId);
    if (!provider) {
      throw new Error(`Proveedor BYOK no encontrado: ${providerId}`);
    }
    const started = Date.now();
    const data = await callChatCompletions({
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey,
      preset: provider.preset,
      model: provider.defaultModel,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      maxTokens: 16,
      timeoutMs: 25000
    });
    const reply = String(data.choices?.[0]?.message?.content || '').trim();
    return {
      ok: true,
      providerId: provider.id,
      model: data.model || provider.defaultModel,
      latencyMs: Date.now() - started,
      reply
    };
  }

  async runTask({
    task = '',
    taskId = null,
    workspace = '',
    provider: providerQuery = '',
    model: modelOverride = '',
    toolset = 'code',
    maxSteps = null,
    timeoutMs: timeoutOverride = null,
    temperature: temperatureOverride = null,
    maxTokens: maxTokensOverride = null,
    compactHistory = true,
    systemPrompt = '',
    disableThinking = null,
    async: runAsync = false,
    harness,
    operatorBridge = null,
    operatorTools = [],
    sessionKey = 'default',
    clientLabel = 'MCP'
  } = {}) {
    const cfg = this.configManager.get();
    const subCfg = this.configManager.getPublicSubagentsConfig();
    if (!subCfg.enabled) {
      throw new Error('Los subagentes BYOK están deshabilitados. Actívalos en /admin -> Agentes -> Subagentes BYOK.');
    }

    const provider = this.configManager.getSubagentProvider(providerQuery);
    if (!provider || provider.enabled === false) {
      throw new Error(
        providerQuery
          ? `Proveedor BYOK '${providerQuery}' no encontrado o deshabilitado.`
          : 'No hay proveedores BYOK activos configurados en /admin.'
      );
    }

    const activeModel = String(modelOverride || provider.defaultModel || '').trim();
    if (!activeModel) {
      throw new Error(`El proveedor '${provider.name}' no tiene modelo configurado.`);
    }

    const effectiveToolset = ['readonly', 'code', 'code_with_operator'].includes(toolset)
      ? toolset
      : 'code';
    const baseHarness = harness || this.rootHarness;

    if (runAsync) {
      let targetTaskId = taskId !== null && taskId !== undefined && taskId !== '' ? Number(taskId) : null;
      if (!targetTaskId) {
        if (!this.taskQueue) {
          throw new Error('Modo async requiere TaskQueue disponible.');
        }
        const rawPrompt = String(task || '').trim();
        if (!rawPrompt) {
          throw new Error('Debes indicar task o taskId para ejecutar un subagente en modo async.');
        }
        let targetWorkspace = baseHarness?.getActiveRoot?.() || '';
        const reqWs = String(workspace || '').trim();
        if (reqWs) {
          let resolvedPath = reqWs;
          if (!/[\\/]/.test(reqWs)) {
            const allowed = this.configManager.get().allowedWorkspaces || [];
            const byName = allowed.filter((w) => path.basename(w).toLowerCase() === reqWs.toLowerCase());
            if (byName.length === 1) resolvedPath = byName[0];
          }
          targetWorkspace = this.configManager.resolveAllowedWorkspace(resolvedPath);
        }
        const created = this.taskQueue.enqueueTask({
          title: rawPrompt.slice(0, 72),
          instructions: rawPrompt,
          workspace: targetWorkspace,
          sessionKey,
          clientLabel,
          activeWorkspace: baseHarness?.getActiveRoot?.() || ''
        });
        targetTaskId = created.task.id;
      }
      setImmediate(() => {
        this.runTask({
          task,
          taskId: targetTaskId,
          workspace,
          provider: provider.id,
          model: modelOverride,
          toolset: effectiveToolset,
          maxSteps,
          timeoutMs: timeoutOverride,
          temperature: temperatureOverride,
          maxTokens: maxTokensOverride,
          compactHistory,
          systemPrompt,
          disableThinking,
          async: false,
          harness: this.rootHarness || baseHarness,
          operatorBridge,
          operatorTools,
          sessionKey,
          clientLabel
        }).catch((err) => {
          this.logger?.('error', 'subagent', `[${clientLabel}] Error en subagente async (tarea #${targetTaskId}): ${err?.message || err}`);
        });
      });
      return {
        ok: true,
        started: true,
        async: true,
        taskId: targetTaskId,
        provider: provider.id,
        agentName: provider.name,
        model: activeModel,
        toolset: effectiveToolset
      };
    }

    const effectiveMaxSteps = Math.max(
      1,
      Math.min(Number(maxSteps) || Number(provider.maxSteps) || subCfg.maxStepsDefault || 20, 60)
    );
    const timeoutMs = Math.max(
      10000,
      Math.min(Number(timeoutOverride) || Number(provider.timeoutMs) || subCfg.timeoutMs || 240000, 600000)
    );
    const effectiveDisableThinking = disableThinking !== null && disableThinking !== undefined
      ? Boolean(disableThinking)
      : (provider.preset === 'nvidia' && effectiveToolset === 'code_with_operator'
          ? true
          : (typeof provider.disableThinking === 'boolean'
              ? provider.disableThinking
              : provider.preset === 'nvidia'));

    const rawTemp = temperatureOverride !== null && temperatureOverride !== undefined && temperatureOverride !== ''
      ? Number(temperatureOverride)
      : (provider.temperature !== null && provider.temperature !== undefined && provider.temperature !== ''
          ? Number(provider.temperature)
          : NaN);
    const effectiveTemperature = Number.isFinite(rawTemp) ? Math.max(0, Math.min(rawTemp, 2)) : undefined;

    const rawMaxTokens = maxTokensOverride !== null && maxTokensOverride !== undefined && maxTokensOverride !== ''
      ? Number(maxTokensOverride)
      : (provider.maxTokens !== null && provider.maxTokens !== undefined && provider.maxTokens !== ''
          ? Number(provider.maxTokens)
          : NaN);
    const effectiveMaxTokens = Number.isFinite(rawMaxTokens) ? Math.max(64, Math.min(Math.floor(rawMaxTokens), 32768)) : undefined;

    const runId = crypto.randomBytes(4).toString('hex');
    const runSessionKey = `subagent:${provider.id}:${runId}`;
    const operatorSessionKey = `subagent:${provider.id}`;
    let agentHarness = baseHarness;
    if (baseHarness && typeof baseHarness.forSession === 'function') {
      const inheritedRoot = baseHarness.getActiveRoot();
      agentHarness = baseHarness.forSession(runSessionKey, `Agent:${provider.name}`);
      if (baseHarness.sessionStore && inheritedRoot) {
        baseHarness.sessionStore.setWorkspaceOverride(runSessionKey, inheritedRoot, `Agent:${provider.name}`);
      }
    }

    let claimedTask = null;
    let effectivePrompt = String(task || '').trim();
    const runtimeRec = this.#ensureRuntime(provider.id);
    const activeRunEntry = {
      runId,
      provider: provider.id,
      model: activeModel,
      toolset: effectiveToolset,
      startedAt: new Date().toISOString(),
      step: 0,
      lastTool: null
    };
    runtimeRec.activeRuns.push(activeRunEntry);

    const startedAt = Date.now();
    const toolsUsedSet = new Set();
    const filesModifiedSet = new Set();
    let promptTokens = 0;
    let completionTokens = 0;
      let cacheHitTokens = 0;
      let cacheMissTokens = 0;
    let steps = 0;
    let finalSummary = '';

    try {
      if (taskId !== null && taskId !== undefined && taskId !== '') {
        if (!this.taskQueue) {
          throw new Error('Cola de tareas no disponible.');
        }
        const claimRes = this.taskQueue.claimTask({
          id: Number(taskId),
          sessionKey: runSessionKey,
          clientLabel: `BYOK:${provider.id}`,
          harness: agentHarness,
          force: true
        });
        claimedTask = claimRes.task;
        const taskParts = [
          `Tarea #${claimedTask.id}: ${claimedTask.title}`,
          `Workspace: ${claimedTask.workspace || agentHarness.getActiveRoot()}`,
          `Instrucciones:\n${claimedTask.instructions}`
        ];
        if (claimedTask.files?.length) {
          taskParts.push(`Archivos relevantes: ${claimedTask.files.join(', ')}`);
        }
        if (claimedTask.verification) {
          taskParts.push(`Verificación esperada: ${claimedTask.verification}`);
        }
        if (effectivePrompt) {
          taskParts.push(`Notas adicionales del orquestador: ${effectivePrompt}`);
        }
        effectivePrompt = taskParts.join('\n\n');
      }

      const requestedWorkspace = String(workspace || '').trim();
      if (requestedWorkspace && agentHarness && !claimedTask) {
        let targetPath = requestedWorkspace;
        if (!/[\\/]/.test(requestedWorkspace)) {
          const allowed = this.configManager.get().allowedWorkspaces || [];
          const byName = allowed.filter(
            (w) => path.basename(w).toLowerCase() === requestedWorkspace.toLowerCase()
          );
          if (byName.length === 1) {
            targetPath = byName[0];
          }
        }
        const resolvedWorkspace = this.configManager.resolveAllowedWorkspace(targetPath);
        agentHarness.selectWorkspace(resolvedWorkspace);
      }

      if (!effectivePrompt) {
        throw new Error('Debes indicar "task" o un "taskId" válido para ejecutar.');
      }

      const allowCommands = Boolean(cfg.permissions?.allowCommands && subCfg.allowCommands);
      let effectiveOperatorBridge = operatorBridge;
      let effectiveOperatorTools = operatorTools;
      if (this.operatorBridgePool && typeof this.operatorBridgePool.forClient === 'function') {
        effectiveOperatorBridge = this.operatorBridgePool.forClient(
          operatorSessionKey,
          `Agent:${provider.name} (${provider.id})`
        );
        effectiveOperatorTools = (effectiveToolset === 'code_with_operator' && cfg.operator?.enabled && subCfg.allowOperator)
          ? await effectiveOperatorBridge.getTools()
          : [];
      }

      const allowOperator = Boolean(cfg.operator?.enabled && subCfg.allowOperator && effectiveOperatorBridge);
      const { defs: tools, handlers } = buildOpenAiTools({
        harness: agentHarness,
        operatorBridge: effectiveOperatorBridge,
        operatorTools: effectiveOperatorTools,
        toolset: effectiveToolset,
        allowCommands,
        allowOperator
      });

      const activeRoot = agentHarness.getActiveRoot();
      const baseSystem = [
        'Eres un subagente ejecutor autónomo trabajando en un workspace local de Windows 11.',
        `Identidad de agente: ${provider.name} (id=${provider.id})${provider.role ? ` — ${provider.role}` : ''}`,
        `Workspace activo: ${activeRoot}`,
        `Perfil de herramientas: ${effectiveToolset}`,
        'Reglas generales: elige la herramienta más directa según la tarea (usa file_outline/read_files por rangos para explorar rápido, apply_edits con verifyCommand para múltiples cambios en una sola ronda, o run_command para scripts/tests), haz cambios mínimos y precisos, y entrega un resumen conciso.',
        'Disciplina de herramientas: solo usa herramientas de archivos del workspace (`workspace_info`, `list_dir`, `read_file`, etc.) si la tarea pide trabajar sobre archivos locales; si es una tarea web o autocontenida en memoria, ve directo al objetivo sin explorar el workspace.',
        effectiveToolset === 'code_with_operator'
          ? 'Regla Operator web: para investigación web pública sin login usa SIEMPRE `engine: "playwright"` en `operator_chrome_open` y cierra tus pestañas con `operator_chrome_close_tab` al terminar.'
          : '',
        provider.systemPrompt ? `Instrucciones del agente:\n${provider.systemPrompt}` : '',
        systemPrompt ? `Instrucciones extra:\n${systemPrompt}` : ''
      ]
        .filter(Boolean)
        .join('\n\n');

      const messages = [
        { role: 'system', content: baseSystem },
        { role: 'user', content: effectivePrompt }
      ];

      this.logger?.(
        'info',
        'subagent',
        `[${clientLabel}] Subagente ${provider.name} (${provider.id}/${activeModel}, run=${runId}) iniciado (toolset=${effectiveToolset}${claimedTask ? `, tarea=#${claimedTask.id}` : ''})`
      );

      const overallDeadlineMs = startedAt + timeoutMs;
      while (steps < effectiveMaxSteps) {
        const remainingMs = overallDeadlineMs - Date.now();
        if (remainingMs <= 0) {
          throw new Error(`Tiempo máximo excedido (${timeoutMs} ms) en paso ${steps}.`);
        }
        steps++;
        activeRunEntry.step = steps;

        const reqTimeoutMs = Math.min(90000, Math.max(5000, remainingMs));
        const messagesToSend = compactHistory ? compactMessagesForModel(messages) : messages;

        const response = await callChatCompletions({
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          preset: provider.preset,
          model: activeModel,
          messages: messagesToSend,
          tools,
          maxTokens: effectiveMaxTokens,
          temperature: effectiveTemperature,
          timeoutMs: reqTimeoutMs,
          disableThinking: effectiveDisableThinking,
          overallDeadlineMs
        });

        if (response.usage) {
          const pTok = Number(response.usage.prompt_tokens || 0);
          const cTok = Number(response.usage.completion_tokens || 0);
          const hitTok = Number(
            response.usage.prompt_cache_hit_tokens ??
            response.usage.prompt_tokens_details?.cached_tokens ??
            0
          );
          const missTok = Number(
            response.usage.prompt_cache_miss_tokens ??
            Math.max(0, pTok - hitTok)
          );
          promptTokens += pTok;
          completionTokens += cTok;
          cacheHitTokens += hitTok;
          cacheMissTokens += missTok;
        }

        const msg = response.choices[0]?.message || {};
        const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];

        messages.push({
          role: 'assistant',
          content: msg.content || '',
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {})
        });

        if (toolCalls.length === 0) {
          finalSummary = String(msg.content || msg.reasoning_content || '').trim() || 'Tarea completada sin texto adicional.';
          break;
        }

        for (const tc of toolCalls) {
          const fnName = tc?.function?.name;
          const rawArgs = tc?.function?.arguments || '{}';
          let toolOutput = '';
          try {
            const handler = handlers.get(fnName);
            if (!handler) {
              throw new Error(`Herramienta '${fnName}' no habilitada en toolset '${effectiveToolset}'.`);
            }
            const parsedArgs = typeof rawArgs === 'string' ? JSON.parse(rawArgs || '{}') : (rawArgs || {});
            toolsUsedSet.add(fnName);
            activeRunEntry.lastTool = fnName;
            if (['write_file', 'edit_file', 'delete_path'].includes(fnName) && parsedArgs.path) {
              filesModifiedSet.add(String(parsedArgs.path));
            } else if (fnName === 'apply_edits' && Array.isArray(parsedArgs.edits)) {
              for (const ed of parsedArgs.edits) {
                if (ed?.path) filesModifiedSet.add(String(ed.path));
              }
            } else if (fnName === 'move_path' && parsedArgs.destination) {
              filesModifiedSet.add(String(parsedArgs.destination));
            }
            const res = await handler(parsedArgs);
            toolOutput = serializeToolResult(res);
          } catch (toolErr) {
            toolOutput = `Error ejecutando ${fnName}: ${toolErr instanceof Error ? toolErr.message : String(toolErr)}`;
          }

          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: toolOutput
          });
        }
      }

      if (!finalSummary) {
        finalSummary = `Se alcanzó el límite de ${effectiveMaxSteps} pasos sin respuesta final del modelo.`;
      }

      const durationMs = Date.now() - startedAt;
      const estCostUsd = estimateSubagentCostUsd({
        preset: provider.preset,
        baseUrl: provider.baseUrl,
        model: activeModel,
        cacheHitTokens,
        cacheMissTokens,
        completionTokens
      });
      const usage = {
        promptTokens,
        completionTokens,
        cacheHitTokens,
        cacheMissTokens,
        totalTokens: promptTokens + completionTokens,
        estCostUsd
      };
      this.#appendUsageLog({
        ts: new Date().toISOString(),
        runId,
        provider: provider.id,
        model: activeModel,
        workspace: path.basename(String(harness?.getActiveWorkspace?.() || workspace || '')),
        toolset: effectiveToolset,
        steps,
        durationMs,
        ok: true,
        promptTokens,
        cacheHitTokens,
        cacheMissTokens,
        completionTokens,
        totalTokens: usage.totalTokens,
        isPeakUtc: isDeepSeekPeakUtc(),
        estCostUsd
      });
      const toolsUsed = Array.from(toolsUsedSet);
      const filesModified = Array.from(filesModifiedSet);

      runtimeRec.totalRuns += 1;
      runtimeRec.succeededRuns += 1;
      runtimeRec.totalTokens += usage.totalTokens;
      runtimeRec.lastDurationMs = durationMs;
      runtimeRec.lastError = null;
      runtimeRec.lastRunAt = new Date().toISOString();

      if (claimedTask && this.taskQueue) {
        this.taskQueue.completeTask({
          id: claimedTask.id,
          summary: finalSummary,
          status: 'completed',
          filesModified,
          durationMs,
          provider: provider.id,
          model: activeModel,
          usage,
          sessionKey: runSessionKey,
          clientLabel: `BYOK:${provider.id}`
        });
      }

      this.logger?.(
        'ok',
        'subagent',
        `[${clientLabel}] Subagente ${provider.name} (${provider.id}/${activeModel}, run=${runId}) terminó en ${steps} pasos (${durationMs}ms, ${usage.totalTokens} tok)`
      );

      return {
        ok: true,
        ...(claimedTask ? { taskId: claimedTask.id } : {}),
        provider: provider.id,
        agentName: provider.name,
        runId,
        operatorSession: operatorSessionKey,
        model: activeModel,
        toolset: effectiveToolset,
        steps,
        durationMs,
        usage,
        toolsUsed,
        filesModified,
        summary: redactSecrets(finalSummary)
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      runtimeRec.totalRuns += 1;
      runtimeRec.failedRuns += 1;
      runtimeRec.totalTokens += promptTokens + completionTokens;
      runtimeRec.lastDurationMs = Date.now() - startedAt;
      runtimeRec.lastError = errMsg;
      runtimeRec.lastRunAt = new Date().toISOString();

      if (claimedTask && this.taskQueue) {
        try {
          this.taskQueue.completeTask({
            id: claimedTask.id,
            summary: `Error en subagente BYOK: ${errMsg}`,
            status: 'failed',
            filesModified: Array.from(filesModifiedSet),
            durationMs: Date.now() - startedAt,
            provider: provider.id,
            model: activeModel,
            sessionKey: runSessionKey,
            clientLabel: `BYOK:${provider.id}`
          });
        } catch {
          // Ignore task completion error during failure handling.
        }
      }
      this.logger?.('warn', 'subagent', `[${clientLabel}] Subagente ${provider.name} (${provider.id}) falló: ${errMsg}`);
      throw err;
    } finally {
      const idx = runtimeRec.activeRuns.findIndex((r) => r.runId === runId);
      if (idx >= 0) {
        runtimeRec.activeRuns.splice(idx, 1);
      }
      if (baseHarness?.sessionStore?.sessions) {
        baseHarness.sessionStore.sessions.delete(runSessionKey);
      }
    }
  }

  async runParallelTasks({
    jobs = [],
    async: runAsync = false,
    harness,
    operatorBridge = null,
    operatorTools = [],
    sessionKey = 'default',
    clientLabel = 'MCP'
  } = {}) {
    if (!Array.isArray(jobs) || jobs.length === 0) {
      throw new Error('Debes proporcionar al menos 1 tarea en "jobs" para ejecución paralela.');
    }
    if (jobs.length > 8) {
      throw new Error('Máximo 8 tareas simultáneas permitidas en "jobs".');
    }

    const enabledProviders = this.configManager.getEnabledSubagentProviders();
    if (enabledProviders.length === 0) {
      throw new Error('No hay proveedores/agentes BYOK activos configurados en /admin.');
    }

    const wallStart = Date.now();
    const assignedJobs = jobs.map((job, idx) => {
      const item = job && typeof job === 'object' ? job : {};
      const providerId = String(item.provider || '').trim() || enabledProviders[idx % enabledProviders.length].id;
      return { idx, item, providerId };
    });

    const settled = await Promise.allSettled(
      assignedJobs.map(({ item, providerId }) => this.runTask({
        ...item,
        provider: providerId,
        async: runAsync,
        harness,
        operatorBridge,
        operatorTools,
        sessionKey,
        clientLabel
      }))
    );

    let succeeded = 0;
    let failed = 0;
    const results = settled.map((entry, idx) => {
      const assignedProvider = assignedJobs[idx].providerId;
      if (entry.status === 'fulfilled') {
        succeeded += 1;
        return {
          index: idx,
          ...entry.value
        };
      }
      failed += 1;
      return {
        index: idx,
        ok: false,
        provider: assignedProvider,
        error: entry.reason instanceof Error ? entry.reason.message : String(entry.reason)
      };
    });

    return {
      ok: failed === 0,
      async: Boolean(runAsync),
      totalJobs: jobs.length,
      succeeded,
      failed,
      wallDurationMs: Date.now() - wallStart,
      results
    };
  }
}
