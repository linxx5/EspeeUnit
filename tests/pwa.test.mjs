// Offline/PWA checks: manifest + icon files, and the service worker logic
// executed in a Node vm with mocked caches/fetch.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = name => readFileSync(path.join(root, name), 'utf8');
const ORIGIN = 'https://espeeunit.test';
const BASE = ORIGIN + '/';

const swSource = read('sw.js');
const html = read('index.html');
const manifest = JSON.parse(read('manifest.webmanifest'));
const cacheName = swSource.match(/const CACHE='([^']+)'/)[1];
const filesInSW = swSource.match(/const FILES=\[([^\]]+)\]/)[1].match(/'([^']+)'/g).map(s => s.slice(1, -1));

function pngSize(file) {
  const buf = readFileSync(path.join(root, file));
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.subarray(0, 8).equals(signature), `${file} should be a PNG`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

describe('PWA assets', () => {
  test('manifest is installable: standalone, scoped, with any and maskable icons', () => {
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.name, 'EspeeUnit — Espees to Naira Calculator');
    assert.equal(manifest.description, 'Independent Espees and Nigerian Naira calculator');
    assert.equal(manifest.start_url, './');
    assert.equal(manifest.scope, './');
    assert.ok(manifest.icons.some(i => i.purpose === 'any'), 'has an "any" icon');
    assert.ok(manifest.icons.some(i => i.purpose === 'maskable'), 'has a dedicated maskable icon');
    assert.ok(manifest.icons.some(i => i.sizes === '192x192' && i.type === 'image/png'), 'has 192px PNG');
    assert.ok(manifest.icons.some(i => i.sizes === '512x512' && i.type === 'image/png'), 'has 512px PNG');
    for (const icon of manifest.icons) {
      assert.ok(existsSync(path.join(root, icon.src)), `icon file exists: ${icon.src}`);
    }
  });

  test('PNG icons have the declared dimensions and full-bleed maskable/Apple icons', () => {
    assert.deepEqual(pngSize('icon-512.png'), { width: 512, height: 512 });
    assert.deepEqual(pngSize('icon-maskable-512.png'), { width: 512, height: 512 });
    assert.deepEqual(pngSize('apple-touch-icon.png'), { width: 180, height: 180 });
    assert.deepEqual(pngSize('icon-192.png'), { width: 192, height: 192 });

    const maskableSvg = read('icon-maskable.svg');
    assert.match(maskableSvg, /<rect width="512" height="512" fill="url\(#g\)"\/>/, 'maskable SVG background is full-bleed (no rounded corners)');
  });

  test('index.html links the favicon and Apple touch icon', () => {
    assert.match(html, /<link rel="manifest" href="manifest\.webmanifest">/);
    assert.match(html, /<link rel="icon" href="icon\.svg" type="image\/svg\+xml">/);
    assert.match(html, /<link rel="apple-touch-icon" href="apple-touch-icon\.png">/);
    assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
    assert.ok(existsSync(path.join(root, 'apple-touch-icon.png')));
  });

  test('page forces an update check and reloads once when a new worker takes over', () => {
    assert.match(html, /addEventListener\('controllerchange'/);
    assert.match(html, /location\.reload\(\)/);
    assert.match(html, /reg\.update\(\)/);
    assert.match(html, /hadController=!!sw\.controller/, 'no reload loop on first ever install');
  });

  test('an updated app tells the user once and re-checks for updates when brought back to the foreground', () => {
    assert.match(html, /EspeeUnit updated to the latest version/);
    assert.match(html, /sessionStorage\.setItem\(UPDATED_KEY,'1'\)/);
    assert.match(html, /visibilitychange/);
    assert.match(html, /document\.visibilityState==='visible'\)check\(\)/);
  });

  test('manifest lets the browser detect the installed app (self-referencing webapp related application)', () => {
    assert.equal(manifest.id, 'https://linxx5.github.io/EspeeUnit/', 'stable explicit app id (same as the computed start_url id it replaces)');
    assert.equal(manifest.prefer_related_applications, undefined, 'the PWA itself stays the preferred install target');
    assert.ok(Array.isArray(manifest.related_applications) && manifest.related_applications.length === 1);
    const [rel] = manifest.related_applications;
    assert.equal(rel.platform, 'webapp');
    assert.equal(rel.url, 'manifest.webmanifest', 'relative manifest path resolves on whatever host serves the app');
    assert.equal(rel.id, manifest.id, 'related id matches the manifest id so Chrome can verify the install');
  });

  test('installed users are never prompted to install again', () => {
    assert.match(html, /function isInstalled\(\)\{return storeGet\(KEYS\.installed\)==='1'\|\|isStandalone\(\);\}/);
    assert.match(html, /beforeinstallprompt',e=>\{e\.preventDefault\(\);if\(isInstalled\(\)\)return;/);
    assert.match(html, /'appinstalled',\(\)=>\{storeSet\(KEYS\.installed,'1'\)/);
    assert.match(html, /getInstalledRelatedApps/);
    assert.match(html, /\$\('installBar'\)\.hidden=off\|\|!deferredInstall\|\|isInstalled\(\)\|\|storeGet\(KEYS\.dismissed\)==='1'/);
  });

  test('every file pre-cached by the service worker exists (addAll fails on a single 404)', () => {
    assert.ok(filesInSW.length >= 9);
    for (const file of filesInSW) {
      const target = file === './' ? 'index.html' : file.replace(/^\.\//, '');
      assert.ok(existsSync(path.join(root, target)), `service worker caches missing file: ${file}`);
    }
    assert.match(cacheName, /^espeeunit-v\d+$/);
  });
});

function basicResponse(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    type: 'basic',
    body,
    clone() { return basicResponse(body, { status }); },
  };
}

function createSW() {
  const handlers = {};
  const cachesStore = new Map(); // cacheName -> Map(url -> response)
  const flags = { skipWaiting: false, claimed: false };
  const fetchCalls = [];
  const precacheInits = []; // cache mode used when pre-caching files at install
  const fetchInits = []; // init options passed to fetch()
  const net = { version: 'v1', offline: false, overrides: {} };

  // Minimal stand-in for the Request constructor (resolves relative URLs like a SW does).
  class FakeRequest {
    constructor(input, init = {}) {
      this.url = new URL(typeof input === 'string' ? input : input.url, BASE).href;
      this.method = init.method || 'GET';
      this.cache = init.cache || 'default';
      this.mode = init.mode || 'cors';
    }
  }

  const network = async url => {
    const { pathname } = new URL(url);
    fetchCalls.push(url);
    if (net.offline) throw new Error('offline');
    if (net.overrides[pathname]) return net.overrides[pathname]();
    return basicResponse(`${net.version}:${pathname}`);
  };

  const caches = {
    async open(name) {
      if (!cachesStore.has(name)) cachesStore.set(name, new Map());
      const map = cachesStore.get(name);
      return {
        async addAll(files) {
          for (const f of files) {
            precacheInits.push(typeof f === 'string' ? 'default' : f.cache);
            const url = new URL(typeof f === 'string' ? f : f.url, BASE).href;
            map.set(url, await network(url));
          }
        },
        async put(req, res) {
          const url = new URL(typeof req === 'string' ? req : req.url, BASE).href;
          map.set(url, res);
        },
      };
    },
    async keys() { return [...cachesStore.keys()]; },
    async delete(name) { return cachesStore.delete(name); },
    async match(req, opts = {}) {
      const target = new URL(typeof req === 'string' ? req : req.url, BASE);
      if (opts.ignoreSearch) target.search = '';
      for (const map of cachesStore.values()) {
        for (const [key, value] of map) {
          const k = new URL(key);
          if (opts.ignoreSearch) k.search = '';
          if (k.href === target.href) return value;
        }
      }
      return undefined;
    },
  };

  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting: () => { flags.skipWaiting = true; return Promise.resolve(); },
    clients: { claim: () => { flags.claimed = true; return Promise.resolve(); } },
  };
  const context = vm.createContext({
    URL, Response, Request: FakeRequest, self, caches,
    fetch: (req, init) => { fetchInits.push(init || {}); return network(new URL(typeof req === 'string' ? req : req.url, BASE).href); },
  });
  vm.runInContext(swSource, context, { filename: 'sw.js' });

  return {
    handlers, cachesStore, flags, fetchCalls, fetchInits, precacheInits, net,
    cached: url => cachesStore.get(cacheName)?.get(new URL(url, BASE).href),
    async lifecycle(type) {
      const waits = [];
      handlers[type]({ waitUntil: p => waits.push(p) });
      await Promise.all(waits);
    },
    async fetch(request) {
      const waits = [];
      let responder = null;
      handlers.fetch({
        request,
        waitUntil: p => waits.push(p),
        respondWith: p => { responder = p; },
      });
      if (!responder) return { called: false, response: null };
      const response = await responder;
      for (let i = 0; i < waits.length; i++) await waits[i].catch(() => {});
      return { called: true, response };
    },
  };
}

const req = (url, extra = {}) => ({ method: 'GET', url: new URL(url, BASE).href, mode: 'cors', ...extra });

describe('service worker lifecycle', () => {
  test('install pre-caches the shell and activates immediately (skipWaiting)', async () => {
    const sw = createSW();
    await sw.lifecycle('install');
    assert.equal(sw.flags.skipWaiting, true);
    const cache = sw.cachesStore.get(cacheName);
    assert.ok(cache, `cache ${cacheName} created`);
    for (const f of filesInSW) {
      const url = new URL(f, BASE).href;
      assert.ok(cache.has(url), `pre-cached ${f}`);
    }
    assert.equal(sw.precacheInits.length, filesInSW.length);
    assert.ok(sw.precacheInits.every(mode => mode === 'reload'), 'pre-cache bypasses the HTTP cache (cache:"reload")');
  });

  test('activate removes old caches and claims open clients', async () => {
    const sw = createSW();
    sw.cachesStore.set('espeeunit-v1', new Map([[BASE, basicResponse('old')]]));
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    assert.equal(sw.cachesStore.has('espeeunit-v1'), false, 'old cache deleted');
    assert.equal(sw.cachesStore.has(cacheName), true, 'current cache kept');
    assert.equal(sw.flags.claimed, true);
  });
});

describe('service worker fetch strategy', () => {
  test('online navigation is network-first: the latest page is served and cached on first load', async () => {
    const sw = createSW();
    await sw.lifecycle('install');

    sw.net.version = 'v2';
    const first = await sw.fetch(req('./', { mode: 'navigate' }));
    assert.equal(first.response.body, 'v2:/', 'fresh network page served immediately (not the stale cached copy)');
    assert.equal(sw.cached('./').body, 'v2:/', 'cache updated with the fresh page');
    assert.equal(sw.fetchInits.at(-1).cache, 'no-cache', 'navigation revalidates past the HTTP cache');
  });

  test('offline navigation falls back to the cached page', async () => {
    const sw = createSW();
    await sw.lifecycle('install');
    sw.net.offline = true;
    const res = await sw.fetch(req('./', { mode: 'navigate' }));
    assert.equal(res.response.body, 'v1:/');
  });

  test('cached pages still match when the URL has a query string (offline navigation)', async () => {
    const sw = createSW();
    await sw.lifecycle('install');
    sw.net.offline = true;
    const index = await sw.fetch(req('/index.html?utm_source=share', { mode: 'navigate' }));
    assert.equal(index.response.body, 'v1:/index.html');
    const root = await sw.fetch(req('/?utm_source=share', { mode: 'navigate' }));
    assert.equal(root.response.body, 'v1:/');
  });

  test('static assets are stale-while-revalidate: instant from cache, refreshed in the background', async () => {
    const sw = createSW();
    await sw.lifecycle('install');

    sw.net.version = 'v2';
    const first = await sw.fetch(req('/icon.svg'));
    assert.equal(first.response.body, 'v1:/icon.svg', 'cached copy served immediately');
    assert.equal(sw.cached('/icon.svg').body, 'v2:/icon.svg', 'cache refreshed in the background');

    const second = await sw.fetch(req('/icon.svg'));
    assert.equal(second.response.body, 'v2:/icon.svg', 'next request serves the refreshed copy');
  });

  test('caches uncached same-origin static responses when online', async () => {
    const sw = createSW();
    await sw.lifecycle('install');
    const res = await sw.fetch(req('/extra.txt'));
    assert.equal(res.response.body, 'v1:/extra.txt');
    assert.equal(sw.cached('/extra.txt').body, 'v1:/extra.txt');
  });

  test('deep-link navigation works offline by falling back to the cached app shell', async () => {
    const sw = createSW();
    await sw.lifecycle('install');
    sw.net.offline = true;
    const res = await sw.fetch(req('/some/deep/link', { mode: 'navigate' }));
    assert.equal(res.response.body, 'v1:/index.html');
  });

  test('offline uncached non-navigation requests fail cleanly instead of hanging', async () => {
    const sw = createSW();
    await sw.lifecycle('install');
    sw.net.offline = true;
    const res = await sw.fetch(req('/api/data'));
    assert.equal(res.response.type, 'error');
    assert.equal(res.response.status, 0);
  });

  test('error responses (404) are not written to the cache', async () => {
    const sw = createSW();
    await sw.lifecycle('install');
    sw.net.overrides['/missing.txt'] = () => basicResponse('missing', { status: 404 });
    const res = await sw.fetch(req('/missing.txt'));
    assert.equal(res.response.status, 404);
    assert.equal(sw.cached('/missing.txt'), undefined);
  });

  test('non-GET and cross-origin requests are left to the browser', async () => {
    const sw = createSW();
    await sw.lifecycle('install');
    assert.equal((await sw.fetch({ method: 'POST', url: BASE + 'submit', mode: 'cors' })).called, false);
    assert.equal((await sw.fetch(req('https://other.example/app.js'))).called, false);
  });
});
