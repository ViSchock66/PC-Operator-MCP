import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WorkspaceHarness } from '../src/workspace.js';

function createTempHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fastpath-test-'));
  const realTmp = fs.realpathSync(tmpDir);
  const configManager = {
    dataDir: path.join(os.tmpdir(), 'fastpath-mock-data'),
    get: () => ({
      activeWorkspace: realTmp,
      allowedWorkspaces: [realTmp],
      permissions: {
        allowWrite: true,
        allowDelete: true,
        allowCommands: true,
        protectSensitiveFiles: true,
        filterSensitiveEnv: true,
        commandTimeoutMs: 15000,
        maxReadBytes: 131072
      },
      fullControl: { enabled: false }
    })
  };
  return { tmpDir: realTmp, harness: new WorkspaceHarness(configManager) };
}

test('apply_edits: multi-hunk en mismo archivo, multi-archivo, CRLF y verifyCommand', async () => {
  const { tmpDir, harness } = createTempHarness();
  try {
    const fileA = path.join(tmpDir, 'a.js');
    const fileB = path.join(tmpDir, 'b.js');
    fs.writeFileSync(fileA, 'const x = 1;\r\nconst y = 2;\r\nconsole.log(x + y);\r\n', 'utf8');
    fs.writeFileSync(fileB, 'export const name = "old";\n', 'utf8');

    const res = await harness.applyEdits({
      edits: [
        { path: 'a.js', target: 'const x = 1;', replacement: 'const x = 10;' },
        { path: 'a.js', target: 'const y = 2;', replacement: 'const y = 20;' },
        { path: 'b.js', target: '"old"', replacement: '"new"' }
      ],
      verifyCommand: 'node -e "console.log(10 + 20)"'
    });

    assert.equal(res.totalEdits, 3);
    assert.deepEqual(res.filesModified, ['a.js', 'b.js']);
    assert.equal(res.verification.exitCode, 0);
    assert.match(res.verification.stdout, /30/);

    const contentA = fs.readFileSync(fileA, 'utf8');
    assert.ok(contentA.includes('\r\n'), 'debe preservar CRLF en a.js');
    assert.ok(contentA.includes('const x = 10;') && contentA.includes('const y = 20;'));
    assert.equal(fs.readFileSync(fileB, 'utf8'), 'export const name = "new";\n');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('apply_edits: rollback atomico si falla una edicion posterior', async () => {
  const { tmpDir, harness } = createTempHarness();
  try {
    const fileA = path.join(tmpDir, 'a.txt');
    const fileB = path.join(tmpDir, 'b.txt');
    fs.writeFileSync(fileA, 'original A\n', 'utf8');
    fs.writeFileSync(fileB, 'original B\n', 'utf8');

    await assert.rejects(
      () => harness.applyEdits({
        edits: [
          { path: 'a.txt', target: 'original A', replacement: 'MODIFIED A' },
          { path: 'b.txt', target: 'NO_EXISTE', replacement: 'MODIFIED B' }
        ]
      }),
      /Edici\u00f3n #2 fall\u00f3.*Ning\u00fan archivo fue modificado/
    );

    assert.equal(fs.readFileSync(fileA, 'utf8'), 'original A\n', 'a.txt no debe haberse escrito');
    assert.equal(fs.readFileSync(fileB, 'utf8'), 'original B\n');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('read_files: soporta items con startLine/endLine y shorthand ruta:inicio-fin', async () => {
  const { tmpDir, harness } = createTempHarness();
  try {
    const lines = Array.from({ length: 30 }, (_, i) => `linea_${i + 1}`).join('\n');
    fs.writeFileSync(path.join(tmpDir, 'sample.txt'), lines, 'utf8');

    const res = await harness.readFiles({
      items: [{ path: 'sample.txt', startLine: 5, endLine: 8 }],
      paths: ['sample.txt:20-22']
    });

    assert.equal(res.processed, 2);
    assert.equal(res.files[0].ok, true);
    assert.equal(res.files[0].startLine, 5);
    assert.equal(res.files[0].endLine, 8);
    assert.match(res.files[0].content, /^5: linea_5\n6: linea_6\n7: linea_7\n8: linea_8$/);

    assert.equal(res.files[1].ok, true);
    assert.equal(res.files[1].startLine, 20);
    assert.equal(res.files[1].endLine, 22);
    assert.match(res.files[1].content, /^20: linea_20\n21: linea_21\n22: linea_22$/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('run_command: truncado head+tail conserva inicio y error final', async () => {
  const { tmpDir, harness } = createTempHarness();
  try {
    const res = await harness.runCommand({
      command: 'node -e "console.log(\'START_MARKER\'); for(let i=0;i<600;i++) console.log(\'noise_line_\'+i+\'_xxxxxxxxxx\'); console.log(\'FINAL_ERROR_MARKER\');"',
      maxOutputChars: 2048
    });

    assert.equal(res.exitCode, 0);
    assert.ok(res.stdout.includes('START_MARKER'), 'debe conservar el inicio');
    assert.ok(res.stdout.includes('FINAL_ERROR_MARKER'), 'debe conservar el final');
    assert.ok(res.stdout.includes('mostrando inicio + final'), 'debe indicar truncado intermedio');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
test('file_outline: extrae simbolos con lineas en JS, Python, C++ y Markdown en lote', () => {
  const { tmpDir, harness } = createTempHarness();
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'mod.js'),
      [
        'export class Engine {',
        '  async start(port) {',
        '    return port;',
        '  }',
        '}',
        'export const buildApp = (cfg) => cfg;',
        'function helper() {}'
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'script.py'),
      ['class Worker:', '    def run(self):', '        pass', 'async def main():', '    pass'].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'shader.cpp'),
      ['namespace Punk {', 'struct Config {', '  int mode;', '};', 'bool InitPipeline(int x) {', '  return x > 0;', '}', '}'].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'README.md'),
      ['# Titulo', 'texto', '## Seccion 1', '### Sub'].join('\n'),
      'utf8'
    );

    const res = harness.fileOutline({ paths: ['mod.js', 'script.py', 'shader.cpp', 'README.md'] });
    assert.equal(res.processed, 4);
    assert.deepEqual(res.files[0].symbols.map((s) => `${s.kind}:${s.name}@${s.line}`), [
      'class:Engine@1',
      'method:start@2',
      'function:buildApp@6',
      'function:helper@7'
    ]);
    assert.deepEqual(res.files[1].symbols.map((s) => `${s.kind}:${s.name}@${s.line}`), [
      'class:Worker@1',
      'method:run@2',
      'function:main@4'
    ]);
    assert.deepEqual(res.files[2].symbols.map((s) => `${s.kind}:${s.name}@${s.line}`), [
      'namespace:Punk@1',
      'struct:Config@2',
      'function:InitPipeline@5'
    ]);
    assert.deepEqual(res.files[3].symbols.map((s) => `${s.kind}:${s.name}@${s.line}`), [
      'h1:Titulo@1',
      'h2:Seccion 1@3',
      'h3:Sub@4'
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
