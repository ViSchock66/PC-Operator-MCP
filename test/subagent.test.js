import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { ConfigManager } from '../src/config.js';
import { createMcpAppServer } from '../src/server.js';
import { SubagentRunner } from '../src/subagent.js';
import { TaskQueueManager } from '../src/taskQueue.js';
import { ClientSessionStore, WorkspaceHarness } from '../src/workspace.js';

function startMockOpenAiServer(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const result = await handler(body, req);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    });
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}/v1`,
        close: () => new Promise((r) => srv.close(r))
      });
    });
  });
}

describe('SubagentRunner + TaskQueue integration', () => {
  const tempDirs = [];
  const cleanups = [];

  const makeTempDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-op-sub-'));
    tempDirs.push(dir);
    return dir;
  };

  after(async () => {
    for (const fn of cleanups) {
      await fn().catch(() => {});
    }
    for (const d of tempDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('masks apiKey in public config and executes multi-step read/edit loop + task completion', async () => {
    const root = makeTempDir();
    const ws = path.join(root, 'ws');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(path.join(ws, 'hello.txt'), 'hello world\n', 'utf8');

    let turn = 0;
    const mockServer = await startMockOpenAiServer((body, req) => {
      assert.equal(req.headers.authorization, 'Bearer sk-test-secret-key-9999');
      turn++;
      if (turn === 1) {
        return {
          model: body.model,
          usage: { prompt_tokens: 100, completion_tokens: 20 },
          choices: [
            {
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'read_file',
                      arguments: JSON.stringify({ path: 'hello.txt' })
                    }
                  }
                ]
              }
            }
          ]
        };
      }
      if (turn === 2) {
        return {
          model: body.model,
          usage: { prompt_tokens: 150, completion_tokens: 25 },
          choices: [
            {
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    id: 'call_2',
                    type: 'function',
                    function: {
                      name: 'edit_file',
                      arguments: JSON.stringify({
                        path: 'hello.txt',
                        target: 'hello world',
                        replacement: 'hello byok'
                      })
                    }
                  }
                ]
              }
            }
          ]
        };
      }
      return {
        model: body.model,
        usage: { prompt_tokens: 180, completion_tokens: 15 },
        choices: [
          {
            message: {
              role: 'assistant',
              content: 'Actualizado hello.txt a hello byok.'
            }
          }
        ]
      };
    });
    cleanups.push(mockServer.close);

    const configManager = new ConfigManager({ dataDir, initialWorkspace: ws });
    configManager.updateSubagentsConfig({ enabled: true, maxStepsDefault: 6 });
    configManager.upsertSubagentProvider({
      id: 'mock',
      name: 'Mock DeepSeek',
      preset: 'deepseek',
      baseUrl: mockServer.url,
      apiKey: 'sk-test-secret-key-9999',
      defaultModel: 'deepseek-chat'
    });

    const pub = configManager.getPublicSubagentsConfig();
    assert.equal(pub.providers[0].hasApiKey, true);
    assert.equal(pub.providers[0].apiKey, undefined);
    assert.doesNotMatch(pub.providers[0].apiKeyPreview, /9999.*secret/);

    const taskQueue = new TaskQueueManager({ dataDir, configManager });
    const { task } = taskQueue.enqueueTask({
      title: 'Cambiar saludo',
      instructions: 'Reemplaza hello world por hello byok en hello.txt',
      workspace: ws
    });

    const harness = new WorkspaceHarness(configManager, { sessionStore: new ClientSessionStore() }).forSession('s1', 'Test');
    const runner = new SubagentRunner({ configManager, taskQueue });

    const res = await runner.runTask({
      taskId: task.id,
      toolset: 'code',
      harness
    });

    assert.equal(res.ok, true);
    assert.equal(res.taskId, task.id);
    assert.equal(res.steps, 3);
    assert.deepEqual(res.filesModified, ['hello.txt']);
    assert.equal(fs.readFileSync(path.join(ws, 'hello.txt'), 'utf8'), 'hello byok\n');

    const completedTask = taskQueue.getTask(task.id);
    assert.equal(completedTask.status, 'completed');
    assert.deepEqual(completedTask.result.filesModified, ['hello.txt']);
  });

  it('enforces readonly toolset and exposes task_enqueue / subagent_list_providers over /mcp', async () => {
    const root = makeTempDir();
    const ws = path.join(root, 'ws');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(ws, { recursive: true });

    let receivedToolNames = [];
    const mockServer = await startMockOpenAiServer((body) => {
      receivedToolNames = (body.tools || []).map((t) => t.function.name);
      return {
        model: body.model,
        choices: [{ message: { role: 'assistant', content: 'Solo lectura OK.' } }]
      };
    });
    cleanups.push(mockServer.close);

    const appServer = await createMcpAppServer({
      port: 0,
      dataDir,
      initialWorkspace: ws,
      operatorEnabled: false
    });
    cleanups.push(appServer.close);

    appServer.configManager.updateSubagentsConfig({ enabled: true });
    appServer.configManager.upsertSubagentProvider({
      id: 'mock-ro',
      name: 'Mock RO',
      preset: 'custom',
      baseUrl: mockServer.url,
      defaultModel: 'ro-model'
    });

    const { token } = appServer.configManager.createApiKey('test-client');
    const callMcp = async (method, params = {}) => {
      const r = await fetch(`http://127.0.0.1:${appServer.port}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      });
      return r.json();
    };

    const listRes = await callMcp('tools/list');
    const toolNames = (listRes.result?.tools || []).map((t) => t.name);
    assert.ok(toolNames.includes('task_enqueue'));
    assert.ok(toolNames.includes('task_claim'));
    assert.ok(toolNames.includes('subagent_list_providers'));
    assert.ok(toolNames.includes('subagent_run'));

    const runRes = await callMcp('tools/call', {
      name: 'subagent_run',
      arguments: { task: 'Inspecciona el workspace', toolset: 'readonly' }
    });
    assert.equal(runRes.result?.isError, undefined);
    assert.ok(receivedToolNames.includes('read_file'));
    assert.ok(!receivedToolNames.includes('write_file'));
    assert.ok(!receivedToolNames.includes('run_command'));
  });

  it('exposes only agents-profile tools on /mcp/agents and supports workspace override in subagent_run', async () => {
    const root = makeTempDir();
    const wsA = path.join(root, 'ws_a');
    const wsB = path.join(root, 'ws_b');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(wsA, { recursive: true });
    fs.mkdirSync(wsB, { recursive: true });
    fs.writeFileSync(path.join(wsB, 'target.txt'), 'desde ws_b\n', 'utf8');

    let step = 0;
    const mockServer = await startMockOpenAiServer((body) => {
      step += 1;
      if (step === 1) {
        return {
          model: body.model,
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{
                id: 'call_ws_read',
                type: 'function',
                function: { name: 'read_file', arguments: JSON.stringify({ path: 'target.txt' }) }
              }]
            }
          }]
        };
      }
      const toolMsg = body.messages.find((m) => m.role === 'tool');
      return {
        model: body.model,
        choices: [{ message: { role: 'assistant', content: `Leido: ${toolMsg?.content || ''}` } }]
      };
    });
    cleanups.push(mockServer.close);

    const appServer = await createMcpAppServer({
      port: 0,
      dataDir,
      initialWorkspace: wsA,
      operatorEnabled: false
    });
    cleanups.push(appServer.close);

    appServer.configManager.addWorkspace(wsB);
    appServer.configManager.updateSubagentsConfig({ enabled: true });
    appServer.configManager.upsertSubagentProvider({
      id: 'mock-agents',
      name: 'Mock Agents',
      preset: 'custom',
      baseUrl: mockServer.url,
      defaultModel: 'agents-model'
    });

    const { token } = appServer.configManager.createApiKey('antigravity-local');
    const callAgents = async (method, params = {}) => {
      const r = await fetch(`http://127.0.0.1:${appServer.port}/mcp/agents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      });
      return r.json();
    };

    const listRes = await callAgents('tools/list');
    const toolNames = (listRes.result?.tools || []).map((t) => t.name).sort();
    assert.deepEqual(toolNames, [
      'handoff_list',
      'handoff_resume',
      'handoff_save',
      'subagent_list_providers',
      'subagent_run',
      'subagent_run_parallel',
      'task_claim',
      'task_complete',
      'task_enqueue',
      'task_get',
      'task_list'
    ]);

    const runRes = await callAgents('tools/call', {
      name: 'subagent_run',
      arguments: {
        task: 'Lee target.txt',
        workspace: 'ws_b',
        toolset: 'readonly'
      }
    });
    assert.equal(runRes.result?.isError, undefined);
    const payload = JSON.parse(runRes.result.content[0].text);
    assert.equal(payload.ok, true);
    assert.match(payload.summary, /desde ws_b/);
  });

  it('exposes nvidia preset, sends disableThinking flag, and supports async: true background execution', async () => {
    const root = makeTempDir();
    const ws = path.join(root, 'ws_async');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(ws, { recursive: true });

    let capturedBody = null;
    const mockServer = await startMockOpenAiServer((body) => {
      capturedBody = body;
      return {
        model: body.model,
        choices: [{ message: { role: 'assistant', content: 'Async Nemotron OK.' } }]
      };
    });
    cleanups.push(mockServer.close);

    const appServer = await createMcpAppServer({
      port: 0,
      dataDir,
      initialWorkspace: ws,
      operatorEnabled: false
    });
    cleanups.push(appServer.close);

    appServer.configManager.updateSubagentsConfig({ enabled: true });
    appServer.configManager.upsertSubagentProvider({
      id: 'nvidia',
      name: 'NVIDIA NIM',
      preset: 'nvidia',
      baseUrl: mockServer.url,
      defaultModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b'
    });

    const { token } = appServer.configManager.createApiKey('async-client');
    const callAgents = async (method, params = {}) => {
      const r = await fetch(`http://127.0.0.1:${appServer.port}/mcp/agents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      });
      return r.json();
    };

    const provRes = await callAgents('tools/call', { name: 'subagent_list_providers', arguments: {} });
    const provData = JSON.parse(provRes.result.content[0].text);
    assert.ok(provData.presets.some((p) => p.id === 'nvidia'));

    const startRes = await callAgents('tools/call', {
      name: 'subagent_run',
      arguments: { task: 'Prueba async', provider: 'nvidia', async: true }
    });
    assert.equal(startRes.result?.isError, undefined);
    const startPayload = JSON.parse(startRes.result.content[0].text);
    assert.equal(startPayload.ok, true);
    assert.equal(startPayload.started, true);
    assert.equal(startPayload.async, true);
    assert.ok(startPayload.taskId >= 1);

    // Poll task_get until background completion
    let taskState = null;
    for (let i = 0; i < 20; i++) {
      const getRes = await callAgents('tools/call', {
        name: 'task_get',
        arguments: { id: startPayload.taskId }
      });
      taskState = JSON.parse(getRes.result.content[0].text);
      if (taskState.status === 'completed' || taskState.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 50));
    }

    assert.equal(taskState?.status, 'completed');
    assert.match(taskState?.result?.summary || '', /Async Nemotron OK/);
    assert.deepEqual(capturedBody?.chat_template_kwargs, { enable_thinking: false });
  });

  it('runs 2 independent Nemotron agents in true parallel with isolated workspaces, Operator sessions, and round-robin', async () => {
    const root = makeTempDir();
    const wsParent = path.join(root, 'ws_parent');
    const wsA = path.join(root, 'ws_a');
    const wsB = path.join(root, 'ws_b');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(wsParent, { recursive: true });
    fs.mkdirSync(wsA, { recursive: true });
    fs.mkdirSync(wsB, { recursive: true });
    fs.writeFileSync(path.join(wsA, 'info.txt'), 'agente-1-wsA\n', 'utf8');
    fs.writeFileSync(path.join(wsB, 'info.txt'), 'agente-2-wsB\n', 'utf8');

    let inFlight = 0;
    let maxConcurrent = 0;
    const seenTokens = [];
    const stepByToken = new Map();

    const mockServer = await startMockOpenAiServer(async (body, req) => {
      const auth = req.headers.authorization || '';
      seenTokens.push(auth);
      const count = (stepByToken.get(auth) || 0) + 1;
      stepByToken.set(auth, count);

      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      await new Promise((r) => setTimeout(r, 150));
      inFlight -= 1;

      if (count === 1) {
        return {
          model: body.model,
          choices: [{
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [{
                id: `call_${count}`,
                type: 'function',
                function: { name: 'read_file', arguments: JSON.stringify({ path: 'info.txt' }) }
              }]
            }
          }]
        };
      }
      const toolMsg = body.messages.find((m) => m.role === 'tool');
      return {
        model: body.model,
        choices: [{ message: { role: 'assistant', content: `OK(${auth.slice(-4)}): ${toolMsg?.content?.trim()}` } }]
      };
    });
    cleanups.push(mockServer.close);

    const operatorSessionsSeen = [];
    const fakeOperatorPool = {
      forClient(sessionKey, clientLabel) {
        operatorSessionsSeen.push({ sessionKey, clientLabel });
        return {
          sessionKey,
          clientLabel,
          getTools: async () => [],
          callTool: async () => ({ content: [] })
        };
      }
    };

    const configManager = new ConfigManager({ dataDir, initialWorkspace: wsParent });
    configManager.addWorkspace(wsA, { activate: false });
    configManager.addWorkspace(wsB, { activate: false });
    configManager.updateSubagentsConfig({ enabled: true });
    configManager.upsertSubagentProvider({
      id: 'nvidia',
      name: 'Nemotron 1',
      preset: 'nvidia',
      baseUrl: mockServer.url,
      apiKey: 'nvapi-key-one-1111',
      defaultModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      role: 'Agente 1',
      temperature: 0.2
    });
    configManager.upsertSubagentProvider({
      id: 'nvidia-dfc2',
      name: 'Nemotron 2',
      preset: 'nvidia',
      baseUrl: mockServer.url,
      apiKey: 'nvapi-key-two-2222',
      defaultModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      role: 'Agente 2',
      temperature: 0.2
    });
    configManager.updateSubagentsConfig({ defaultProviderId: 'nvidia' });

    const sessionStore = new ClientSessionStore();
    const parentHarness = new WorkspaceHarness(configManager, { sessionStore }).forSession('parent-chat', 'Parent');
    const runner = new SubagentRunner({
      configManager,
      operatorBridgePool: fakeOperatorPool,
      rootHarness: parentHarness
    });

    // Omit provider on both jobs to verify round-robin assignment across Nemotron 1 & Nemotron 2
    const res = await runner.runParallelTasks({
      jobs: [
        { task: 'Lee info.txt', workspace: 'ws_a', toolset: 'readonly' },
        { task: 'Lee info.txt', workspace: 'ws_b', toolset: 'readonly' }
      ],
      harness: parentHarness,
      sessionKey: 'parent-chat',
      clientLabel: 'Parent'
    });

    assert.equal(res.ok, true);
    assert.equal(res.succeeded, 2);
    assert.equal(res.failed, 0);
    assert.ok(maxConcurrent >= 2, `Expected concurrent overlap >= 2, got ${maxConcurrent}`);
    assert.equal(res.results[0].provider, 'nvidia');
    assert.equal(res.results[1].provider, 'nvidia-dfc2');
    assert.equal(res.results[0].operatorSession, 'subagent:nvidia');
    assert.equal(res.results[1].operatorSession, 'subagent:nvidia-dfc2');
    assert.match(res.results[0].summary, /agente-1-wsA/);
    assert.match(res.results[1].summary, /agente-2-wsB/);
    assert.ok(seenTokens.includes('Bearer nvapi-key-one-1111'));
    assert.ok(seenTokens.includes('Bearer nvapi-key-two-2222'));
    assert.ok(operatorSessionsSeen.some((s) => s.sessionKey === 'subagent:nvidia'));
    assert.ok(operatorSessionsSeen.some((s) => s.sessionKey === 'subagent:nvidia-dfc2'));
    // Parent workspace must remain untouched
    assert.equal(path.basename(parentHarness.getActiveRoot()), 'ws_parent');
  });

  it('compacts older large tool outputs when compactHistory is true and retries transient HTTP 429', async () => {
    const root = makeTempDir();
    const ws = path.join(root, 'ws_compact');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(path.join(ws, 'big.txt'), 'X'.repeat(3000), 'utf8');

    let calls = 0;
    let lastRequestMessages = [];
    const srv = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      calls += 1;

      // Simulate transient HTTP 429 on call #2
      if (calls === 2) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'rate limit' } }));
        return;
      }

      lastRequestMessages = body.messages || [];
      const toolCount = lastRequestMessages.filter((m) => m.role === 'tool').length;
      if (toolCount < 5) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          model: body.model,
          choices: [{
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [{
                id: `call_big_${toolCount + 1}`,
                type: 'function',
                function: { name: 'read_file', arguments: JSON.stringify({ path: 'big.txt' }) }
              }]
            }
          }]
        }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        model: body.model,
        choices: [{ message: { role: 'assistant', content: 'Compactacion y retry OK.' } }]
      }));
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise((r) => srv.close(r)));
    const port = srv.address().port;

    const configManager = new ConfigManager({ dataDir, initialWorkspace: ws });
    configManager.updateSubagentsConfig({ enabled: true, maxStepsDefault: 12 });
    configManager.upsertSubagentProvider({
      id: 'mock-compact',
      name: 'Mock Compact',
      preset: 'custom',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      defaultModel: 'm1'
    });

    const harness = new WorkspaceHarness(configManager, { sessionStore: new ClientSessionStore() }).forSession('s-cmp', 'Test');
    const runner = new SubagentRunner({ configManager });
    const res = await runner.runTask({
      task: 'Lee big.txt 5 veces',
      toolset: 'readonly',
      compactHistory: true,
      harness
    });

    assert.equal(res.ok, true);
    assert.match(res.summary, /Compactacion y retry OK/);
    const toolMsgs = lastRequestMessages.filter((m) => m.role === 'tool');
    assert.equal(toolMsgs.length, 5);
    assert.match(toolMsgs[0].content, /salida anterior compactada/);
    assert.match(toolMsgs[1].content, /salida anterior compactada/);
    assert.doesNotMatch(toolMsgs[2].content, /salida anterior compactada/);
    assert.doesNotMatch(toolMsgs[3].content, /salida anterior compactada/);
    assert.doesNotMatch(toolMsgs[4].content, /salida anterior compactada/);
  });

  it('resolves getSubagentProvider by exact id before shared name or preset', () => {
    const root = makeTempDir();
    const ws = path.join(root, 'ws_prov');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(ws, { recursive: true });

    const cm = new ConfigManager({ dataDir, initialWorkspace: ws });
    cm.upsertSubagentProvider({
      id: 'nvidia',
      name: 'NVIDIA NIM',
      preset: 'nvidia',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      apiKey: 'k1',
      defaultModel: 'm1'
    });
    cm.upsertSubagentProvider({
      id: 'nvidia-dfc2',
      name: 'NVIDIA NIM',
      preset: 'nvidia',
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      apiKey: 'k2',
      defaultModel: 'm1'
    });

    assert.equal(cm.getSubagentProvider('nvidia')?.apiKey, 'k1');
    assert.equal(cm.getSubagentProvider('nvidia-dfc2')?.apiKey, 'k2');
  });

  it('auto-disables thinking for nvidia providers in code_with_operator unless explicitly overridden', async () => {
    const root = makeTempDir();
    const ws = path.join(root, 'ws_think');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(ws, { recursive: true });

    const seenBodies = [];
    const mockServer = await startMockOpenAiServer((body) => {
      seenBodies.push(body);
      return {
        model: body.model,
        choices: [{ message: { role: 'assistant', content: 'OK' } }]
      };
    });
    cleanups.push(mockServer.close);

    const cm = new ConfigManager({ dataDir, initialWorkspace: ws });
    cm.updateSubagentsConfig({ enabled: true, allowOperator: true });
    cm.upsertSubagentProvider({
      id: 'nvidia-deep',
      name: 'Nemotron 2',
      preset: 'nvidia',
      baseUrl: mockServer.url,
      apiKey: 'nvapi-test',
      defaultModel: 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      disableThinking: false
    });

    const harness = new WorkspaceHarness(cm, { sessionStore: new ClientSessionStore() }).forSession('s-think', 'Test');
    const runner = new SubagentRunner({ configManager: cm });

    // 1. readonly keeps provider.disableThinking (false -> no chat_template_kwargs)
    await runner.runTask({ provider: 'nvidia-deep', task: 'Solo lectura', toolset: 'readonly', harness });
    assert.equal(seenBodies[0]?.chat_template_kwargs, undefined);

    // 2. code_with_operator auto-disables thinking (enable_thinking: false)
    await runner.runTask({ provider: 'nvidia-deep', task: 'Web operator', toolset: 'code_with_operator', harness });
    assert.deepEqual(seenBodies[1]?.chat_template_kwargs, { enable_thinking: false });

    // 3. explicit disableThinking: false in code_with_operator is honored
    await runner.runTask({
      provider: 'nvidia-deep',
      task: 'Web operator con thinking explicito',
      toolset: 'code_with_operator',
      disableThinking: false,
      harness
    });
    assert.equal(seenBodies[2]?.chat_template_kwargs, undefined);
  });
});
