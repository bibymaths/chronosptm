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
 * Changed from coi-serviceworker: the worker also keeps the site for offline use, and hashes nothing.
 *  - app shell: the files ./shell.json (written by the build) lists under `files` are cached on install and on
 *    request; of its `variants` (the instruction-set builds of atlas-core) only those the page names, the
 *    ones it validated (precache-variants). A page navigation is answered from the network when it can be, else from
 *    the cache.
 *  - data: the page checks each file's sha256 once and keeps it itself, by sha256 (OPFS, or this worker's data cache
 *    under ./__sha256/<hex> where OPFS cannot be written: src/lib/data/opfs.ts); this worker never writes a data file
 *    under a sha256. It answers a data request from such a copy when atlas.json lists that sha256 for the path, else
 *    passes it to the network. atlas.json is network-first, and kept as the page read it (keep-atlas).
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

// shell.json: fresh from the network (on install), or the copy kept then (cached = true, for the variants)
async function shellList(cached) {
    const cache = await caches.open(SHELL);
    const url = new URL('shell.json', scope).href;
    if (cached) {
        const hit = await cache.match(url);
        if (hit) return hit.json();
    }
    try {
        const res = await fetch(url, { cache: 'no-cache' });
        const list = await res.json();
        await cache.put(url, new Response(JSON.stringify(list), { headers: { 'Content-Type': 'application/json' } }));
        return list;
    } catch (e) {
        const hit = await cache.match(url);
        return hit ? hit.json() : null;
    }
}

async function keepShellFiles(files) {
    const cache = await caches.open(SHELL);
    let held = 0;
    for (const f of files) {
        const url = new URL(f, scope).href;
        if (await cache.match(url)) { held++; continue; }
        try {
            const res = await fetch(url, { cache: 'no-cache' });
            if (res.ok) { await cache.put(url, res); held++; }
        } catch (e) { /* offline: try again next time */ }
    }
    return { held, total: files.length };
}

async function precacheShell() {
    const list = await shellList();
    return list ? keepShellFiles(list.files || []) : { held: 0, total: 0 };
}

// the wasm variants the page validated: only those shell.json lists as variants
async function precacheVariants(files) {
    const list = await shellList(true);
    const known = new Set((list && list.variants) || []);
    return keepShellFiles((files || []).filter((f) => known.has(f)));
}

// atlas.json as the page read it (the page hashed it; this worker does not): kept under its URL for offline use
async function keepAtlas(body) {
    const cache = await caches.open(DATA);
    const keep = new Response(body, { headers: { 'Content-Type': 'application/json' } });
    await cache.put(new URL('atlas.json', dataBase).href, keep.clone());
    await readManifest(keep);
    return { held: 1, total: 1 };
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
    // a copy the page stored under the sha256 atlas.json lists for this path (the page verified it); else the network
    const sha = (await currentManifest()).get(path);
    if (sha && !request.headers.has('range')) {
        const hit = await cache.match(shaKey(sha));
        if (hit) return hit;
    }
    return fetch(request);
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
    // a module loaded lazily (a page) is kept once it has been fetched
    if (res.ok && res.status === 200 && !request.headers.has('range')) await cache.put(request, res.clone());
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
        } else if (ev.data.type === "keep-atlas") {
            const port = ev.ports[0];
            ev.waitUntil(keepAtlas(ev.data.body).then((r) => port && port.postMessage(r)));
        } else if (ev.data.type === "precache-variants") {
            const port = ev.ports[0];
            ev.waitUntil(precacheVariants(ev.data.files).then((r) => port && port.postMessage(r)));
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
