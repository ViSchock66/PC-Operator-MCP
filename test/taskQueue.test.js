import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { ConfigManager } from '../src/config.js';
import { TaskQueueManager } from '../src/taskQueue.js';
import { ClientSessionStore, WorkspaceHarness } from '../src/workspace.js';

describe('TaskQueueManager', () => {
  const tempDirs = [];
  const makeTempDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-op-tasks-'));
    tempDirs.push(dir);
    return dir;
  };

  after(() => {
    for (const d of tempDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('enqueues, claims (switching session workspace), completes, and persists tasks with secret redaction', () => {
    const root = makeTempDir();
    const wsA = path.join(root, 'wsA');
    const wsB = path.join(root, 'wsB');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(wsA, { recursive: true });
    fs.mkdirSync(wsB, { recursive: true });

    const configManager = new ConfigManager({ dataDir, initialWorkspace: wsA });
    configManager.addWorkspace(wsB, { activate: false });
    const sessionStore = new ClientSessionStore();
    const baseHarness = new WorkspaceHarness(configManager, { sessionStore });

    const queue = new TaskQueueManager({ dataDir, configManager });

    const created = queue.enqueueTask({
      title: 'Actualizar config en wsB',
      instructions: 'Editar archivo app.txt en wsB',
      workspace: wsB,
      files: ['app.txt'],
      verification: 'node --check app.txt',
      sessionKey: 'antigravity-1',
      clientLabel: 'Antigravity',
      activeWorkspace: wsA
    });

    assert.equal(created.ok, true);
    assert.equal(created.task.id, 1);
    assert.equal(created.task.status, 'pending');
    assert.equal(created.task.workspace.toLowerCase(), fs.realpathSync(wsB).toLowerCase());
    assert.match(created.claimPrompt, /task_claim\(\{ id: 1 \}\)/);

    // Claude session starts in wsA, claims task #1, and switches automatically to wsB.
    const claudeHarness = baseHarness.forSession('claude-1', 'Claude');
    assert.equal(claudeHarness.getActiveRoot().toLowerCase(), fs.realpathSync(wsA).toLowerCase());

    const claimed = queue.claimTask({
      id: 1,
      sessionKey: 'claude-1',
      clientLabel: 'Claude',
      harness: claudeHarness
    });
    assert.equal(claimed.ok, true);
    assert.equal(claimed.workspaceSwitched, true);
    assert.equal(claimed.task.status, 'in_progress');
    assert.equal(claudeHarness.getActiveRoot().toLowerCase(), fs.realpathSync(wsB).toLowerCase());

    const completed = queue.completeTask({
      id: 1,
      summary: 'Listo con token sk-secret1234567890abcdef',
      filesModified: ['app.txt'],
      verificationResult: 'OK',
      sessionKey: 'claude-1',
      clientLabel: 'Claude'
    });
    assert.equal(completed.task.status, 'completed');
    assert.doesNotMatch(completed.task.result.summary, /secret1234567890abcdef/);
    assert.match(completed.task.result.summary, /\[REDACTED\]/);

    // Reload from disk to verify persistence.
    const reloaded = new TaskQueueManager({ dataDir, configManager });
    const fetched = reloaded.getTask(1);
    assert.equal(fetched.status, 'completed');
    assert.deepEqual(fetched.result.filesModified, ['app.txt']);

    const cleared = reloaded.clearCompleted();
    assert.equal(cleared.removed, 1);
    assert.equal(reloaded.listTasks().total, 0);
  });
});
