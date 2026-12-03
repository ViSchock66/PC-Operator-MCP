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
});
