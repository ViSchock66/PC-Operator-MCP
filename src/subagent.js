import path from 'node:path';
import { redactSecrets } from './handoff.js';

const MAX_TOOL_OUTPUT_CHARS = 16000;

export const SUBAGENT_PRESETS = {
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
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
    'read_files',
    'Lee múltiples archivos de texto en lote (máximo 10).',
    {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' } },
        maxLinesPerFile: { type: 'integer' }
      },
      required: ['paths']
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
      'Reemplaza un bloque exacto en un archivo existente.',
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

async function callChatCompletions({ baseUrl, apiKey, preset, model, messages, tools, maxTokens, timeoutMs, disableThinking = false }) {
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
    ...(disableThinking ? { chat_template_kwargs: { enable_thinking: false } } : {})
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(Math.max(5000, Number(timeoutMs) || 60000))
  });

  const rawText = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    // Keep null.
  }

  if (!res.ok) {
    const apiErr = parsed?.error?.message || parsed?.message || rawText.slice(0, 300);
    throw new Error(`HTTP ${res.status} (${endpoint}): ${apiErr}`);
  }

  if (!parsed || !Array.isArray(parsed.choices) || parsed.choices.length === 0) {
    throw new Error(`Respuesta inválida del proveedor ${endpoint}: falta choices.`);
  }

  return parsed;
}

/**
 * Executes delegated coding/inspection tasks against any OpenAI-compatible BYOK provider
 * using the session's isolated WorkspaceHarness and optional OperatorBridge.
 */
export class SubagentRunner {
  constructor({ configManager, taskQueue = null, logger = null } = {}) {
    this.configManager = configManager;
    this.taskQueue = taskQueue;
    this.logger = typeof logger === 'function' ? logger : null;
  }

  listPublicProviders() {
    return {
      presets: Object.values(SUBAGENT_PRESETS),
      config: this.configManager.getPublicSubagentsConfig()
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
        let targetWorkspace = harness?.getActiveRoot?.() || '';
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
          activeWorkspace: harness?.getActiveRoot?.() || ''
        });
        targetTaskId = created.task.id;
      }
      setImmediate(() => {
        this.runTask({
          task,
          taskId: targetTaskId,
          workspace,
          provider: providerQuery,
          model: modelOverride,
          toolset: effectiveToolset,
          maxSteps,
          systemPrompt,
          disableThinking,
          async: false,
          harness,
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
        model: activeModel,
        toolset: effectiveToolset
      };
    }

    const effectiveMaxSteps = Math.max(
      1,
      Math.min(Number(maxSteps) || subCfg.maxStepsDefault || 15, 40)
    );
    const timeoutMs = subCfg.timeoutMs || 120000;

    let claimedTask = null;
    let effectivePrompt = String(task || '').trim();

    if (taskId !== null && taskId !== undefined && taskId !== '') {
      if (!this.taskQueue) {
        throw new Error('Cola de tareas no disponible.');
      }
      const claimRes = this.taskQueue.claimTask({
        id: Number(taskId),
        sessionKey,
        clientLabel: `BYOK:${provider.id}`,
        harness,
        force: true
      });
      claimedTask = claimRes.task;
      const taskParts = [
        `Tarea #${claimedTask.id}: ${claimedTask.title}`,
        `Workspace: ${claimedTask.workspace || harness.getActiveRoot()}`,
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
    if (requestedWorkspace && harness && !claimedTask) {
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
      harness.selectWorkspace(resolvedWorkspace);
    }

    if (!effectivePrompt) {
      throw new Error('Debes indicar "task" o un "taskId" válido para ejecutar.');
    }

    const allowCommands = Boolean(cfg.permissions?.allowCommands && subCfg.allowCommands);
    const allowOperator = Boolean(cfg.operator?.enabled && subCfg.allowOperator && operatorBridge);
    const { defs: tools, handlers } = buildOpenAiTools({
      harness,
      operatorBridge,
      operatorTools,
      toolset: effectiveToolset,
      allowCommands,
      allowOperator
    });

    const activeRoot = harness.getActiveRoot();
    const baseSystem = [
      'Eres un subagente ejecutor autónomo trabajando en un workspace local de Windows 11.',
      `Workspace activo: ${activeRoot}`,
      `Perfil de herramientas: ${effectiveToolset}`,
      'Reglas: lee antes de editar, haz cambios mínimos y precisos, verifica tu trabajo si corresponde y entrega un resumen conciso de lo realizado.',
      systemPrompt ? `Instrucciones extra:\n${systemPrompt}` : ''
    ]
      .filter(Boolean)
      .join('\n\n');

    const messages = [
      { role: 'system', content: baseSystem },
      { role: 'user', content: effectivePrompt }
    ];

    const startedAt = Date.now();
    const toolsUsedSet = new Set();
    const filesModifiedSet = new Set();
    let promptTokens = 0;
    let completionTokens = 0;
    let steps = 0;
    let finalSummary = '';

    this.logger?.(
      'info',
      'subagent',
      `[${clientLabel}] Subagente ${provider.id}/${activeModel} iniciado (toolset=${effectiveToolset}${claimedTask ? `, tarea=#${claimedTask.id}` : ''})`
    );

    try {
      while (steps < effectiveMaxSteps) {
        if (Date.now() - startedAt > timeoutMs) {
          throw new Error(`Tiempo máximo excedido (${timeoutMs} ms) en paso ${steps}.`);
        }
        steps++;

        const response = await callChatCompletions({
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          preset: provider.preset,
          model: activeModel,
          messages,
          tools,
          timeoutMs: Math.min(60000, timeoutMs),
          disableThinking: disableThinking !== null && disableThinking !== undefined
            ? Boolean(disableThinking)
            : Boolean(provider.disableThinking || provider.preset === 'nvidia')
        });

        if (response.usage) {
          promptTokens += Number(response.usage.prompt_tokens || 0);
          completionTokens += Number(response.usage.completion_tokens || 0);
        }

        const msg = response.choices[0]?.message || {};
        const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];

        messages.push({
          role: 'assistant',
          content: msg.content || '',
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {})
        });

        if (toolCalls.length === 0) {
          finalSummary = String(msg.content || '').trim() || 'Tarea completada sin texto adicional.';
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
            if (['write_file', 'edit_file', 'delete_path'].includes(fnName) && parsedArgs.path) {
              filesModifiedSet.add(String(parsedArgs.path));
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
      const usage = {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens
      };
      const toolsUsed = Array.from(toolsUsedSet);
      const filesModified = Array.from(filesModifiedSet);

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
          sessionKey,
          clientLabel: `BYOK:${provider.id}`
        });
      }

      this.logger?.(
        'ok',
        'subagent',
        `[${clientLabel}] Subagente ${provider.id}/${activeModel} terminó en ${steps} pasos (${durationMs}ms, ${usage.totalTokens} tok)`
      );

      return {
        ok: true,
        ...(claimedTask ? { taskId: claimedTask.id } : {}),
        provider: provider.id,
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
            sessionKey,
            clientLabel: `BYOK:${provider.id}`
          });
        } catch {
          // Ignore task completion error during failure handling.
        }
      }
      this.logger?.('warn', 'subagent', `[${clientLabel}] Subagente ${provider.id} falló: ${errMsg}`);
      throw err;
    }
  }
}
