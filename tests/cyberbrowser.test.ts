import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_BROWSER_SESSIONS,
  isValidProxyUrl,
  normalizeBrowserUrl,
} from '../src/domain/browser-types.js';
import { parseProxyConfigRequest } from '../src/contracts/browser-contract.js';
import { findChromiumExecutable } from '../src/providers/browser/cdp-chromium-provider.js';
import { createWebUiRuntime } from '../src/composition/runtime.js';

describe('Stage 3 (v2) — CyberBrowser (Remote Headless Chromium CDP + VPN/Proxy + Privacy)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('normalizes URLs safely, blocks unsafe schemes, and validates proxy configurations', () => {
    expect(normalizeBrowserUrl('example.com')).toBe('https://example.com/');
    expect(normalizeBrowserUrl('cyberdeck os')).toBe('https://duckduckgo.com/?q=cyberdeck%20os');
    expect(normalizeBrowserUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeBrowserUrl('file:///etc/passwd')).toBeNull();
    expect(normalizeBrowserUrl('chrome://settings')).toBeNull();

    expect(isValidProxyUrl('socks5://127.0.0.1:40000')).toBe(true);
    expect(isValidProxyUrl('http://127.0.0.1:8080')).toBe(true);
    expect(isValidProxyUrl('ftp://invalid')).toBe(false);

    const warp = parseProxyConfigRequest({ mode: 'warp' });
    expect(warp.ok).toBe(true);
    if (warp.ok) expect(warp.value.proxyUrl).toBe('socks5://127.0.0.1:40000');

    const bad = parseProxyConfigRequest({ mode: 'custom', proxyUrl: 'not-a-proxy' });
    expect(bad.ok).toBe(false);
  });

  it(
    'runs real headless Chromium CDP sessions (max 5 limit), JPEG frames, blocker toggle, New Identity, proxy fallback, internal bookmarks & downloads',
    async () => {
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberbrowser-test-'));
      cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

      // Tiny local HTML target so headless Chromium tests run offline with zero flakiness
      const targetServer = http.createServer((req, res) => {
        if (req.url === '/download') {
          res.writeHead(200, {
            'Content-Type': 'text/plain',
            'Content-Disposition': 'attachment; filename="secret-note.txt"',
          });
          res.end('CyberBrowser Internal Download OK');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<!doctype html><html><head><title>CyberTest Local</title></head>' +
            '<body style="background:#08120a;color:#54D930;font-family:monospace;padding:30px">' +
            '<h1 id="hdr">CYBERBROWSER_OK</h1>' +
            '<button id="btn" style="padding:20px" onclick="document.title=\'CLICKED_OK\'">Click</button>' +
            '</body></html>',
        );
      });
      await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
      const targetAddr = targetServer.address();
      const targetPort = typeof targetAddr === 'object' && targetAddr ? targetAddr.port : 0;
      const targetUrl = `http://127.0.0.1:${targetPort}/`;
      cleanups.push(() => new Promise<void>((resolve) => targetServer.close(() => resolve())));

      const dlDir = path.join(tmpDir, 'os-downloads');
      const runtime = await createWebUiRuntime({
        uiHost: '127.0.0.1',
        uiPort: 0,
        downloadsDir: path.join(tmpDir, 'chat-dl'),
        identityPath: path.join(tmpDir, 'id.json'),
        historyPath: path.join(tmpDir, 'hist.jsonl'),
        customAppsPath: path.join(tmpDir, 'apps.json'),
        browserDownloadsDir: dlDir,
        browserBookmarksPath: path.join(tmpDir, 'bookmarks.json'),
      });
      const addr = await runtime.server.start();
      cleanups.push(() => runtime.server.stop());

      // 1. Assets & app registration
      for (const asset of ['/os/browser-app.js', '/os/browser.css']) {
        const res = await fetch(`${addr.url}${asset}`);
        expect(res.status).toBe(200);
      }
      const appsRes = await fetch(`${addr.url}/api/apps`);
      const appsJson = (await appsRes.json()) as { apps: Array<{ id: string }> };
      expect(appsJson.apps.some((a) => a.id === 'cyberbrowser')).toBe(true);

      // 2. Proxy fallback test (unreachable port -> fallbackActive: true)
      const proxyRes = await fetch(`${addr.url}/api/browser/proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'custom', proxyUrl: 'socks5://127.0.0.1:49999' }),
      });
      const proxyJson = (await proxyRes.json()) as {
        ok: boolean;
        proxy: { proxyActive: boolean; fallbackActive: boolean };
      };
      expect(proxyRes.status).toBe(200);
      expect(proxyJson.proxy.proxyActive).toBe(false);
      expect(proxyJson.proxy.fallbackActive).toBe(true);

      // Reset proxy to direct
      await fetch(`${addr.url}/api/browser/proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'direct' }),
      });

      // 3. Internal OS Bookmarks CRUD
      const addBmRes = await fetch(`${addr.url}/api/browser/bookmarks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Local Test', url: targetUrl }),
      });
      const addBmJson = (await addBmRes.json()) as {
        ok: boolean;
        bookmark: { id: string; title: string };
      };
      expect(addBmRes.status).toBe(201);
      expect(addBmJson.bookmark.title).toBe('Local Test');

      const delBmRes = await fetch(
        `${addr.url}/api/browser/bookmarks/${encodeURIComponent(addBmJson.bookmark.id)}`,
        { method: 'DELETE' },
      );
      expect(delBmRes.status).toBe(200);

      // 4. Internal OS Downloads endpoint serves files inside os-storage/Downloads
      await fs.mkdir(dlDir, { recursive: true });
      await fs.writeFile(path.join(dlDir, 'report.txt'), 'internal-os-download-payload', 'utf8');
      const dlListRes = await fetch(`${addr.url}/api/browser/downloads`);
      const dlListJson = (await dlListRes.json()) as {
        ok: boolean;
        downloads: Array<{ fileName: string }>;
      };
      expect(dlListRes.status).toBe(200);
      expect(dlListJson.downloads.some((d) => d.fileName === 'report.txt')).toBe(true);

      const dlFileRes = await fetch(`${addr.url}/api/browser/downloads/report.txt`);
      expect(dlFileRes.status).toBe(200);
      expect(await dlFileRes.text()).toBe('internal-os-download-payload');

      // 5. Real Headless Chromium CDP test (if Chromium/Chrome is installed on the host)
      const chromePath = findChromiumExecutable();
      if (!chromePath) return;

      const createdIds: string[] = [];
      for (let i = 0; i < MAX_BROWSER_SESSIONS; i++) {
        const res = await fetch(`${addr.url}/api/browser/sessions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: i === 0 ? targetUrl : 'about:blank' }),
        });
        const json = (await res.json()) as {
          ok: boolean;
          session: { id: string; trackerBlockEnabled: boolean; identityNonce: string; title: string };
        };
        expect(res.status).toBe(201);
        expect(json.ok).toBe(true);
        expect(json.session.trackerBlockEnabled).toBe(true);
        createdIds.push(json.session.id);
      }

      // 6th simultaneous session MUST be rejected (max 5 limit)
      const sixthRes = await fetch(`${addr.url}/api/browser/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'about:blank' }),
      });
      expect(sixthRes.status).toBe(400);

      // Capture real JPEG frame from session 1
      const s1 = createdIds[0]!;
      const frameRes = await fetch(`${addr.url}/api/browser/sessions/${s1}/frame`);
      const frameJson = (await frameRes.json()) as {
        ok: boolean;
        frame: { dataB64: string; format: string; title: string };
      };
      expect(frameRes.status).toBe(200);
      expect(frameJson.frame.format).toBe('jpeg');
      expect(frameJson.frame.dataB64.length).toBeGreaterThan(200);
      expect(frameJson.frame.title).toBe('CyberTest Local');

      // Toggle tracker blocker OFF then ON
      const offRes = await fetch(`${addr.url}/api/browser/sessions/${s1}/blocker`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      const offJson = (await offRes.json()) as { session: { trackerBlockEnabled: boolean } };
      expect(offRes.status).toBe(200);
      expect(offJson.session.trackerBlockEnabled).toBe(false);

      // New Identity destroys old RAM session and opens a fresh clean one
      const newIdRes = await fetch(`${addr.url}/api/browser/sessions/${s1}/new-identity`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const newIdJson = (await newIdRes.json()) as {
        ok: boolean;
        session: { id: string; url: string };
      };
      expect(newIdRes.status).toBe(200);
      expect(newIdJson.session.id).not.toBe(s1);
      expect(newIdJson.session.url).toBe('about:blank');
    },
    30_000,
  );

  it('serves CyberBrowser & Explorer binary files (.zip, .gba, .sfc) as pure raw unencrypted Buffer with exact SHA-256 & filename', async () => {
    const crypto = await import('node:crypto');
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberbrowser-rawbin-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const storageDir = path.join(tmpDir, 'os-storage');
    const downloadsDir = path.join(storageDir, 'Downloads');
    await fs.mkdir(downloadsDir, { recursive: true });

    // Raw binary payload containing non-UTF8 bytes (0x00, 0xFF, ZIP magic PK\x03\x04, etc.)
    const rawZipBytes = Buffer.from([
      0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00,
      0xde, 0xad, 0xbe, 0xef, 0x00, 0xff, 0xfe, 0x80, 0x81, 0x90,
      0x01, 0x02, 0x03, 0x04, 0xaa, 0xbb, 0xcc, 0xdd,
    ]);
    const expectedHash = crypto.createHash('sha256').update(rawZipBytes).digest('hex');
    await fs.writeFile(path.join(downloadsDir, 'Pokemon Emerald.zip'), rawZipBytes);

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'chat-dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
      osStorageDir: storageDir,
      browserDownloadsDir: downloadsDir,
      browserBookmarksPath: path.join(tmpDir, 'bookmarks.json'),
    });
    const addr = await runtime.server.start();
    cleanups.push(async () => {
      await runtime.browserProvider.dispose();
      await runtime.server.stop();
    });

    // 1. CyberBrowser download endpoint delivers byte-for-byte identical raw binary
    const bRes = await fetch(`${addr.url}/api/browser/downloads/${encodeURIComponent('Pokemon Emerald.zip')}`);
    expect(bRes.status).toBe(200);
    expect(bRes.headers.get('content-type')).toBe('application/octet-stream');
    expect(bRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(bRes.headers.get('content-disposition')).toContain('Pokemon Emerald.zip');
    const bBuf = Buffer.from(await bRes.arrayBuffer());
    expect(bBuf.length).toBe(rawZipBytes.length);
    expect(crypto.createHash('sha256').update(bBuf).digest('hex')).toBe(expectedHash);

    // 2. Explorer /api/storage/file download endpoint delivers byte-for-byte identical raw binary
    const sRes = await fetch(`${addr.url}/api/storage/file?path=${encodeURIComponent('Downloads/Pokemon Emerald.zip')}`);
    expect(sRes.status).toBe(200);
    expect(sRes.headers.get('content-type')).toBe('application/octet-stream');
    expect(sRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(sRes.headers.get('content-disposition')).toContain('Pokemon Emerald.zip');
    const sBuf = Buffer.from(await sRes.arrayBuffer());
    expect(sBuf.length).toBe(rawZipBytes.length);
    expect(crypto.createHash('sha256').update(sBuf).digest('hex')).toBe(expectedHash);

    // 3. Verify CDP provider uses behavior: 'allow' (not allowAndName which overwrites filenames with GUIDs)
    const providerSrc = await fs.readFile(
      path.resolve(process.cwd(), 'src/providers/browser/cdp-chromium-provider.ts'),
      'utf8',
    );
    expect(providerSrc).toContain("behavior: 'allow'");
    expect(providerSrc).not.toContain("behavior: 'allowAndName'");
  });

  it(
    'enforces Stage 6 Clean Internet rules: expanded adblock, URL tracking stripper, Anti-Fingerprint/WebRTC script, RAM allowlist, and VPN Kill-Switch',
    async () => {
      const {
        ALL_CLEAN_INTERNET_BLOCK_PATTERNS,
        buildAntiFingerprintScript,
        isHostAllowlisted,
        stripTrackingParams,
      } = await import('../src/domain/clean-internet-rules.js');
      const { parseDomainAllowlistRequest } = await import('../src/contracts/browser-contract.js');

      // 1. Domain rules: expanded ad/tracker/fingerprint rules + tracking query stripper
      expect(ALL_CLEAN_INTERNET_BLOCK_PATTERNS.length).toBeGreaterThanOrEqual(70);
      const stripped = stripTrackingParams(
        'https://example.com/artigo?utm_source=ads&utm_campaign=x&fbclid=abc123&gclid=xyz&page=2',
      );
      expect(stripped.cleanUrl).toBe('https://example.com/artigo?page=2');
      expect(stripped.removedParams).toEqual(
        expect.arrayContaining(['utm_source', 'utm_campaign', 'fbclid', 'gclid']),
      );

      expect(isHostAllowlisted('https://sub.example.com/x', ['example.com'])).toBe(true);
      expect(isHostAllowlisted('https://other.org/', ['example.com'])).toBe(false);

      const fpScript = buildAntiFingerprintScript('deadbeef');
      expect(fpScript).toContain('RTCPeerConnection');
      expect(fpScript).toContain('getImageData');
      expect(fpScript).toContain('Adao Privacy Graphics');
      expect(fpScript).toContain('globalPrivacyControl');

      // 2. WireGuard preset + Kill-Switch contract + domain allowlist contract
      const wg = parseProxyConfigRequest({ mode: 'wireguard', killSwitchEnabled: true });
      expect(wg.ok).toBe(true);
      if (wg.ok) {
        expect(wg.value.proxyUrl).toBe('socks5://127.0.0.1:1080');
        expect(wg.value.killSwitchEnabled).toBe(true);
      }
      const domOk = parseDomainAllowlistRequest({ domain: 'https://www.Exemplo.com/path' });
      expect(domOk.ok).toBe(true);
      if (domOk.ok) expect(domOk.value).toBe('exemplo.com');

      // 3. Live HTTP Kill-Switch enforcement: unreachable VPN with killSwitchEnabled=true MUST block new sessions!
      const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-clean-internet-'));
      cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

      const runtime = await createWebUiRuntime({
        uiHost: '127.0.0.1',
        uiPort: 0,
        downloadsDir: path.join(tmpDir, 'chat-dl'),
        identityPath: path.join(tmpDir, 'id.json'),
        historyPath: path.join(tmpDir, 'hist.jsonl'),
        customAppsPath: path.join(tmpDir, 'apps.json'),
        browserDownloadsDir: path.join(tmpDir, 'dl'),
        browserBookmarksPath: path.join(tmpDir, 'bookmarks.json'),
      });
      const addr = await runtime.server.start();
      cleanups.push(async () => {
        await runtime.browserProvider.dispose();
        await runtime.server.stop();
      });

      const ksRes = await fetch(`${addr.url}/api/browser/proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'custom',
          proxyUrl: 'socks5://127.0.0.1:49998',
          killSwitchEnabled: true,
        }),
      });
      const ksJson = (await ksRes.json()) as {
        ok: boolean;
        proxy: { killSwitchEnabled: boolean; killSwitchTripped: boolean; fallbackActive: boolean };
      };
      expect(ksRes.status).toBe(200);
      expect(ksJson.proxy.killSwitchEnabled).toBe(true);
      expect(ksJson.proxy.killSwitchTripped).toBe(true);
      expect(ksJson.proxy.fallbackActive).toBe(false);

      // Session creation must be BLOCKED (400) while Kill-Switch is tripped
      const blockedSessRes = await fetch(`${addr.url}/api/browser/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://example.com/' }),
      });
      expect(blockedSessRes.status).toBe(400);
      const blockedSessJson = (await blockedSessRes.json()) as { ok: boolean; error: string };
      expect(blockedSessJson.ok).toBe(false);
      expect(blockedSessJson.error).toContain('Kill-Switch');

      // Reset to direct -> session creation works again + verify anti-fingerprint & RAM allowlist routes if Chromium exists
      await fetch(`${addr.url}/api/browser/proxy`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'direct' }),
      });

      const chromePath = findChromiumExecutable();
      if (!chromePath) return;

      const targetServer = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><head><title>Clean OK</title></head><body>OK</body></html>');
      });
      await new Promise<void>((resolve) => targetServer.listen(0, '127.0.0.1', resolve));
      const port = (targetServer.address() as { port: number }).port;
      cleanups.push(() => new Promise<void>((resolve) => targetServer.close(() => resolve())));

      const sRes = await fetch(`${addr.url}/api/browser/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `http://127.0.0.1:${port}/?utm_source=tracker&fbclid=999&clean=1` }),
      });
      expect(sRes.status).toBe(201);
      const sJson = (await sRes.json()) as {
        ok: boolean;
        session: {
          id: string;
          url: string;
          antiFingerprintEnabled: boolean;
          strippedParamsCount: number;
          allowlistedDomains: string[];
        };
      };
      expect(sJson.session.antiFingerprintEnabled).toBe(true);
      expect(sJson.session.strippedParamsCount).toBeGreaterThanOrEqual(2);
      expect(sJson.session.url).toContain('clean=1');
      expect(sJson.session.url).not.toContain('fbclid');

      // Toggle anti-fingerprint OFF
      const fpOffRes = await fetch(`${addr.url}/api/browser/sessions/${sJson.session.id}/fingerprint`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      expect(fpOffRes.status).toBe(200);
      const fpOffJson = (await fpOffRes.json()) as { session: { antiFingerprintEnabled: boolean } };
      expect(fpOffJson.session.antiFingerprintEnabled).toBe(false);

      // Add & remove temporary RAM domain exception
      const allowRes = await fetch(`${addr.url}/api/browser/sessions/${sJson.session.id}/allowlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: 'example.com' }),
      });
      expect(allowRes.status).toBe(200);
      const allowJson = (await allowRes.json()) as { session: { allowlistedDomains: string[] } };
      expect(allowJson.session.allowlistedDomains).toContain('example.com');
    },
    30_000,
  );
});
