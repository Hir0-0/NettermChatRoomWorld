import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { OsStorageProvider } from '../src/providers/storage/os-storage-provider.js';
import {
  buildDocxBuffer,
  buildPdfBuffer,
  extractTextFromPdfBuffer,
  parseDocxBuffer,
} from '../src/providers/office/office-codec.js';
import { createWebUiRuntime } from '../src/composition/runtime.js';

describe('Stage 4 (v2) — Explorer (OS Storage), CyberOffice (.docx/.pdf) & Native Utilities', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('manages folders/files safely inside OS storage and blocks path traversal', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-storage-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const storage = new OsStorageProvider(tmpDir);
    const root = await storage.listDirectory('');
    expect(root.ok).toBe(true);
    if (!root.ok) return;
    expect(root.value.entries.some((e) => e.name === 'Documentos' && e.kind === 'dir')).toBe(true);
    expect(root.value.entries.some((e) => e.name === 'Downloads' && e.kind === 'dir')).toBe(true);

    // Path traversal blocked
    expect(storage.resolveSafePath('../../etc/passwd').ok).toBe(false);
    expect((await storage.listDirectory('../outside')).ok).toBe(false);

    // Folder + file + rename + delete lifecycle
    expect((await storage.createFolder('Documentos', 'Projetos')).ok).toBe(true);
    expect((await storage.writeFile('Documentos/Projetos/teste.txt', Buffer.from('Ola Cyberdeck'))).ok).toBe(true);
    const renamed = await storage.renameItem('Documentos/Projetos/teste.txt', 'renomeado.txt');
    expect(renamed.ok).toBe(true);
    const loaded = await storage.readFile('Documentos/Projetos/renomeado.txt');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.value.data.toString('utf8')).toBe('Ola Cyberdeck');

    expect((await storage.deleteItem('Documentos/Projetos')).ok).toBe(true);
  });

  it('round-trips valid .docx (OpenXML ZIP) and multi-page .pdf (PDF 1.4) buffers', () => {
    const docx = buildDocxBuffer({
      title: 'Relatorio CyberOffice',
      paragraphs: ['Linha 1 com texto', 'Linha 2 com <tags> & simbolos'],
    });
    // PK zip magic signature
    expect(docx.readUInt32LE(0)).toBe(0x04034b50);

    const parsedDocx = parseDocxBuffer(docx);
    expect(parsedDocx.ok).toBe(true);
    if (parsedDocx.ok) {
      expect(parsedDocx.value.text).toContain('Relatorio CyberOffice');
      expect(parsedDocx.value.text).toContain('Linha 2 com <tags> & simbolos');
    }

    const manyLines = Array.from({ length: 60 }, (_, i) => `Linha numero ${i + 1} do relatorio.`);
    const pdf = buildPdfBuffer({ title: 'PDF Multi Pagina', lines: manyLines });
    expect(pdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(pdf.toString('latin1')).toContain('%%EOF');

    const extractedPdf = extractTextFromPdfBuffer(pdf);
    expect(extractedPdf.ok).toBe(true);
    if (extractedPdf.ok) {
      expect(extractedPdf.value.pageCount).toBeGreaterThanOrEqual(2);
      expect(extractedPdf.value.text).toContain('PDF MULTI PAGINA');
      expect(extractedPdf.value.text).toContain('Linha numero 60 do relatorio.');
    }
  });

  it('serves /api/storage/*, /api/office/* (.docx/.pdf), Stage 4 assets, and preserves Zine separately', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-stage4-http-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'chat-dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
      osStorageDir: path.join(tmpDir, 'os-storage'),
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    // 1. Catalog registers explorer, cyberoffice, utilities AND preserves zine separately
    const appsRes = await fetch(`${addr.url}/api/apps`);
    const appsJson = (await appsRes.json()) as { apps: Array<{ id: string }> };
    const ids = new Set(appsJson.apps.map((a) => a.id));
    expect(ids.has('explorer')).toBe(true);
    expect(ids.has('cyberoffice')).toBe(true);
    expect(ids.has('utilities')).toBe(true);
    expect(ids.has('zine')).toBe(true);

    for (const asset of [
      '/os/explorer-app.js',
      '/os/explorer.css',
      '/os/office-app.js',
      '/os/office.css',
      '/os/utilities-app.js',
      '/os/utilities.css',
    ]) {
      expect((await fetch(`${addr.url}${asset}`)).status).toBe(200);
    }

    // 2. Storage REST lifecycle
    const mkRes = await fetch(`${addr.url}/api/storage/mkdir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'Documentos', name: 'Notas' }),
    });
    expect(mkRes.status).toBe(201);

    const writeRes = await fetch(`${addr.url}/api/storage/file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'Documentos/Notas/hello.txt', content: 'CyberOffice Storage OK' }),
    });
    expect(writeRes.status).toBe(201);

    const readRes = await fetch(`${addr.url}/api/storage/file?path=Documentos/Notas/hello.txt&inline=1`);
    expect(readRes.status).toBe(200);
    expect(await readRes.text()).toBe('CyberOffice Storage OK');

    // 3. Export .docx to OS storage and re-import via storagePath
    const expDocxRes = await fetch(`${addr.url}/api/office/export/docx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Contrato REA',
        paragraphs: ['Clausula 1: Arquitetura limpa'],
        savePath: 'Documentos/contrato.docx',
      }),
    });
    expect(expDocxRes.status).toBe(201);

    const impDocxRes = await fetch(`${addr.url}/api/office/import/docx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storagePath: 'Documentos/contrato.docx' }),
    });
    const impDocxJson = (await impDocxRes.json()) as { ok: boolean; text: string };
    expect(impDocxRes.status).toBe(200);
    expect(impDocxJson.text).toContain('Clausula 1: Arquitetura limpa');

    // 4. Export .pdf and extract text back via /api/office/import/pdf
    const expPdfRes = await fetch(`${addr.url}/api/office/export/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Boletim OS',
        lines: ['Resumo executivo do Cyberdeck'],
        savePath: 'Documentos/boletim.pdf',
      }),
    });
    expect(expPdfRes.status).toBe(201);

    const impPdfRes = await fetch(`${addr.url}/api/office/import/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storagePath: 'Documentos/boletim.pdf' }),
    });
    const impPdfJson = (await impPdfRes.json()) as { ok: boolean; text: string; pageCount: number };
    expect(impPdfRes.status).toBe(200);
    expect(impPdfJson.pageCount).toBe(1);
    expect(impPdfJson.text).toContain('Resumo executivo do Cyberdeck');

    // 5. PDF WinAnsi bullets/dashes roundtrip (no '?' replacement!) + real-world PDF TJ array extraction
    const winAnsiPdfRes = await fetch(`${addr.url}/api/office/export/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Slides — Cyberdeck',
        lines: ['• Item com bullet e travessão — OK', '“Aspas tipográficas” e €100'],
      }),
    });
    expect(winAnsiPdfRes.status).toBe(200);
    const winAnsiPdfBuf = Buffer.from(await winAnsiPdfRes.arrayBuffer());
    const extractedWinAnsi = await fetch(`${addr.url}/api/office/import/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: winAnsiPdfBuf,
    });
    const extractedJson = (await extractedWinAnsi.json()) as { ok: boolean; text: string };
    expect(extractedJson.ok).toBe(true);
    expect(extractedJson.text).toContain('• Item com bullet');
    expect(extractedJson.text).toContain('—');
    expect(extractedJson.text).not.toContain('? Item');

    // Synthetic PDF using kerning TJ array operator (like Chrome/Word/LibreOffice)
    const tjPdf = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nstream\nBT\n[(Cy) -10 (ber) -200 (Office) -10 (TJ)] TJ\nET\nendstream\nendobj\n%%EOF\n',
      'latin1',
    );
    const tjRes = await fetch(`${addr.url}/api/office/import/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: tjPdf,
    });
    const tjJson = (await tjRes.json()) as { ok: boolean; text: string };
    expect(tjRes.status).toBe(200);
    expect(tjJson.text).toContain('Cyber OfficeTJ');
  });
});
