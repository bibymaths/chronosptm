/*
 * chronosptm atlas: the site's one service worker. Adapted from coi-serviceworker v0.1.7 (worker part), as vendored in
 * alignwave v0.1.0 (6efffdedec4e36e7e1b41f4ee7a652b83284ed32), web/public/coi-serviceworker.js. See COPIED.md.
 * Source: https://github.com/gzuidhof/coi-serviceworker (npm: coi-serviceworker@0.1.7)
 *
 * MIT License
 *
 * Copyright (c) 2021 Guido Zuidhof
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * Changed from coi-serviceworker: the worker also keeps the site for offline use.
 *  - app shell: every file listed in ./shell.json (written by the build) is cached on install and on request; a page
 *    navigation is answered from the network when it can be, else from the cache.
 *  - data: a file under ./data/ is cached under its sha256 from atlas.json (key ./__sha256/<hex>), and only after this
 *    worker has checked that sha256 itself; the page checks it again before use. atlas.json is network-first.
 *  - `sw.js?coi=0` keeps the caches but adds no COOP/COEP headers (the "not isolated" mode).
 *  - the worker answers only same-origin GET requests; the site makes no other.
 */
/*! coi-serviceworker v0.1.7 - Guido Zuidhof and contributors, licensed under MIT */
let coepCredentialless = false;
const COI = new URL(self.location.href).searchParams.get('coi') !== '0';
const SHELL = 'atlas-shell';
const DATA = 'atlas-data';
const scope = new URL(self.registration ? self.registration.scope : './', self.location.href).href;
const dataBase = new URL('data/', scope).href;
let manifest = null; // path -> sha256, from the latest atlas.json seen

async function hex(buf) {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
    let s = '';
    for (const b of d) s += b.toString(16).padStart(2, '0');
    return s;
}

function shaKey(sha) {
    return new URL('__sha256/' + sha, scope).href;
}

async function readManifest(response) {
    try {
        const atlas = await response.json();
        manifest = new Map((atlas.files || []).map((f) => [f.path, f.sha256]));
    } catch (e) {
        /* not JSON: leave the previous manifest */
    }
}

async function currentManifest() {
    if (manifest) return manifest;
    const cache = await caches.open(DATA);
    const hit = await cache.match(new URL('atlas.json', dataBase).href);
    if (hit) await readManifest(hit);
    return manifest || new Map();
}

async function precacheShell() {
    const cache = await caches.open(SHELL);
    let list;
    try {
        const res = await fetch(new URL('shell.json', scope).href, { cache: 'no-cache' });
        list = await res.json();
        await cache.put(new URL('shell.json', scope).href, new Response(JSON.stringify(list), { headers: { 'Content-Type': 'application/json' } }));
    } catch (e) {
        return { held: 0, total: 0 };
    }
    let held = 0;
    for (const f of list.files || []) {
        const url = new URL(f, scope).href;
        if (await cache.match(url)) { held++; continue; }
        try {
            const res = await fetch(url, { cache: 'no-cache' });
            if (res.ok) { await cache.put(url, res); held++; }
        } catch (e) { /* offline: try again next time */ }
    }
    return { held, total: (list.files || []).length };
}

async function precacheData(files) {
    const cache = await caches.open(DATA);
    let held = 0;
    for (const f of files) {
        if (f.path === 'atlas.json') {
            // atlas.json is kept under its URL (network-first on every load); checked against the sha256 the page read
            try {
                const res = await fetch(new URL('atlas.json', dataBase).href, { cache: 'no-cache' });
                const buf = await res.arrayBuffer();
                if (res.ok && (await hex(buf)) === f.sha256) {
                    const keep = new Response(buf, { headers: { 'Content-Type': 'application/json' } });
                    await cache.put(new URL('atlas.json', dataBase).href, keep.clone());
                    await readManifest(keep);
                    held++;
                }
            } catch (e) { /* offline */ }
            continue;
        }
        const key = shaKey(f.sha256);
        if (await cache.match(key)) { held++; continue; }
        try {
            const res = await fetch(new URL(f.path, dataBase).href, { cache: 'no-cache' });
            if (!res.ok) continue;
            const buf = await res.arrayBuffer();
            if ((await hex(buf)) !== f.sha256) continue; // never keep a file under a sha256 it does not have
            await cache.put(key, new Response(buf, { headers: { 'Content-Type': res.headers.get('Content-Type') || 'application/octet-stream' } }));
            held++;
        } catch (e) { /* offline */ }
    }
    return { held, total: files.length };
}

function withHeaders(response) {
    if (!COI || !response || response.status === 0) return response;
    const newHeaders = new Headers(response.headers);
    newHeaders.set("Cross-Origin-Embedder-Policy",
        coepCredentialless ? "credentialless" : "require-corp"
    );
    if (!coepCredentialless) {
        newHeaders.set("Cross-Origin-Resource-Policy", "cross-origin");
    }
    newHeaders.set("Cross-Origin-Opener-Policy", "same-origin");

    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: newHeaders,
    });
}

async function dataResponse(request) {
    const url = new URL(request.url);
    const path = decodeURIComponent(url.href.slice(dataBase.length).split(/[?#]/)[0]);
    const cache = await caches.open(DATA);
    if (path === 'atlas.json') {
        try {
            const res = await fetch(request);
            if (res.ok) {
                await cache.put(new URL('atlas.json', dataBase).href, res.clone());
                await readManifest(res.clone());
            }
            return res;
        } catch (e) {
            const hit = await cache.match(new URL('atlas.json', dataBase).href);
            if (hit) return hit;
            throw e;
        }
    }
    const sha = (await currentManifest()).get(path);
    if (sha && !request.headers.has('range')) {
        const hit = await cache.match(shaKey(sha));
        if (hit) return hit;
    }
    const res = await fetch(request);
    if (sha && res.ok && res.status === 200 && !request.headers.has('range')) {
        const buf = await res.clone().arrayBuffer();
        if ((await hex(buf)) === sha) await cache.put(shaKey(sha), new Response(buf, { headers: { 'Content-Type': res.headers.get('Content-Type') || 'application/octet-stream' } }));
    }
    return res;
}

async function shellResponse(request) {
    const cache = await caches.open(SHELL);
    if (request.mode === 'navigate') {
        try {
            const res = await fetch(request);
            if (res.ok) await cache.put(new URL('index.html', scope).href, res.clone());
            return res;
        } catch (e) {
            const hit = (await cache.match(request, { ignoreSearch: true })) || (await cache.match(new URL('index.html', scope).href));
            if (hit) return hit;
            throw e;
        }
    }
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(request);
    // a module loaded lazily (a page, DuckDB) is kept once it has been fetched
    if (res.ok && res.status === 200 && !request.headers.has('range') && !/\/wasm\/duckdb\//.test(request.url)) await cache.put(request, res.clone());
    return res;
}

if (typeof window === 'undefined') {
    self.addEventListener("install", (event) => {
        self.skipWaiting();
        event.waitUntil(precacheShell().catch(() => {}));
    });
    self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

    self.addEventListener("message", (ev) => {
        if (!ev.data) {
            return;
        } else if (ev.data.type === "deregister") {
            self.registration
                .unregister()
                .then(() => {
                    return self.clients.matchAll();
                })
                .then(clients => {
                    clients.forEach((client) => client.navigate(client.url));
                });
        } else if (ev.data.type === "coepCredentialless") {
            coepCredentialless = ev.data.value;
        } else if (ev.data.type === "precache-data") {
            const port = ev.ports[0];
            ev.waitUntil(precacheData(ev.data.files || []).then((r) => port && port.postMessage(r)));
        } else if (ev.data.type === "precache-shell") {
            const port = ev.ports[0];
            ev.waitUntil(precacheShell().then((r) => port && port.postMessage(r)));
        }
    });

    self.addEventListener("fetch", function (event) {
        const r = event.request;
        if (r.cache === "only-if-cached" && r.mode !== "same-origin") {
            return;
        }
        const url = new URL(r.url);
        // the site makes only same-origin GET requests; anything else is left to the browser untouched
        if (r.method !== 'GET' || url.origin !== self.location.origin || !r.url.startsWith(scope)) return;

        const request = (coepCredentialless && r.mode === "no-cors")
            ? new Request(r, {
                credentials: "omit",
            })
            : r;
        const answer = r.url.startsWith(dataBase) ? dataResponse(request) : shellResponse(request);
        event.respondWith(
            answer
                .then((response) => withHeaders(response))
                .catch((e) => {
                    console.error(e);
                    return new Response('offline and not cached: ' + r.url, { status: 504, statusText: 'offline' });
                })
        );
    });
}
