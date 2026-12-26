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
 *  - app shell: one cache per version of ./shell.json (written by the build; its `version` is a hash of every file
 *    it lists), atlas-shell-<version>. The version is checked on every page load (the navigation, and the page's
 *    precache-shell), not only when sw.js changes: a new one gets a cache of its own, filled with every file it lists
 *    under `files`, and once that is complete every other shell cache is deleted (other versions, and the one
 *    unversioned cache of the workers before this one). One page is never answered with two versions' files. Of
 *    `variants` (the instruction-set builds of atlas-core) only those the page names, the ones it validated
 *    (precache-variants). A page navigation is answered from the network when it can be, else from the cache.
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
const SHELL = 'atlas-shell-'; // one cache per shell.json version: atlas-shell-<version>
const LEGACY_SHELL = 'atlas-shell'; // the one unversioned cache of the workers before this one: deleted
const DATA = 'atlas-data';
const scope = new URL(self.registration ? self.registration.scope : './', self.location.href).href;
const dataBase = new URL('data/', scope).href;
const shellUrl = new URL('shell.json', scope).href;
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

// ------------------------------------------------------------------ the app shell, one cache per version
// shell.json's `version` (a hash of every file it lists, vite.config.ts) names the cache that holds those files. A
// cache is complete once it holds shell.json, which is written last. The worker serves one version (`shell`): the one
// shell.json named at the latest check, or after a restart the complete cache. A check runs on every page load (the
// navigation, and the page's precache-shell message), not only when sw.js changes: when the version differs, the new
// version's cache is filled with every file it lists, fetched past the HTTP cache, and once it is complete every other
// shell cache is deleted. Meanwhile the page is answered from the new version's cache or the network, never from
// another version's cache, so one page never gets two versions' files.
let shell = null; // { version, json, files: Set<url>, variants: Set<url> } of the version served
let checking = null; // the check in flight
const filling = new Map(); // cache name -> its fill in flight

const cacheName = (s) => SHELL + s.version;
const isShellCache = (name) => name === LEGACY_SHELL || name.startsWith(SHELL);
const bare = (u) => {
    const url = new URL(u, scope);
    url.search = '';
    url.hash = '';
    return url.href;
};

function shellOf(json) {
    if (!json || typeof json.version !== 'string' || !json.version) return null;
    return {
        version: json.version,
        json,
        files: new Set((json.files || []).map((f) => new URL(f, scope).href)),
        variants: new Set((json.variants || []).map((f) => new URL(f, scope).href)),
    };
}

/** An existing cache, never one made empty by asking for it. */
async function openIfAny(name) {
    return (await caches.has(name)) ? caches.open(name) : null;
}

async function completeShell(name) {
    const cache = await openIfAny(name);
    const hit = cache && (await cache.match(shellUrl));
    if (!hit) return null;
    try {
        return shellOf(await hit.json());
    } catch (e) {
        return null;
    }
}

/** The version held: the one the latest check chose, else the complete cache (after a restart, or offline). */
async function heldShell() {
    if (shell) return shell;
    for (const name of await caches.keys()) {
        if (!name.startsWith(SHELL)) continue;
        const s = await completeShell(name);
        if (s && cacheName(s) === name) return (shell = s);
    }
    return null;
}

/** The version served: the held one, once the check in flight (a page load's) has said which it is. */
async function servedShell() {
    if (checking) await checking.catch(() => {});
    return heldShell();
}

/** shell.json from the network, its version compared with the one served; resolves to the version now served. */
function checkShell() {
    if (!checking) {
        checking = (async () => {
            let fresh = null;
            try {
                const res = await fetch(shellUrl, { cache: 'no-cache' });
                if (res.ok) fresh = shellOf(await res.json());
            } catch (e) {
                /* offline: the version held stays served */
            }
            if (!fresh) return heldShell();
            if (!shell || shell.version !== fresh.version) shell = fresh;
            return shell;
        })().finally(() => (checking = null));
    }
    return checking;
}

/** Fills the cache of version `s` with every file it lists that it does not hold yet; once it holds them all, it is
 *  marked complete, anything it does not list is dropped from it, and, if it is still the version served, every other
 *  shell cache is deleted. */
function fillShell(s) {
    const name = cacheName(s);
    if (!filling.has(name)) {
        filling.set(name, (async () => {
            const cache = await caches.open(name);
            const files = [...s.files];
            let held = 0;
            for (const url of files) {
                if (await cache.match(url)) { held++; continue; }
                try {
                    const res = await fetch(url, { cache: 'no-cache' });
                    if (res.ok) { await cache.put(url, res); held++; }
                } catch (e) { /* offline: the next check goes on */ }
            }
            if (held === files.length && !(await cache.match(shellUrl))) {
                for (const r of await cache.keys()) if (!s.files.has(r.url) && !s.variants.has(r.url)) await cache.delete(r);
                await cache.put(shellUrl, new Response(JSON.stringify(s.json), { headers: { 'Content-Type': 'application/json' } }));
            }
            if (held === files.length && shell && shell.version === s.version) await pruneShells(name);
            return { held, total: files.length };
        })().finally(() => filling.delete(name)));
    }
    return filling.get(name);
}

/** Deletes every shell cache but `keep`: other versions, and the unversioned one of the workers before this one. */
async function pruneShells(keep) {
    for (const name of await caches.keys()) if (isShellCache(name) && name !== keep) await caches.delete(name);
}

/** The check the page posts on each load (precache-shell), and the install's: resolves once the version is held. */
async function precacheShell() {
    const s = await checkShell();
    return s ? fillShell(s) : { held: 0, total: 0 };
}

// the wasm variants the page validated: only those the version served lists as variants
async function precacheVariants(files) {
    const s = await servedShell();
    if (!s) return { held: 0, total: 0 };
    const want = (files || []).map((f) => new URL(f, scope).href).filter((u) => s.variants.has(u));
    const cache = await caches.open(cacheName(s));
    let held = 0;
    for (const url of want) {
        if (await cache.match(url)) { held++; continue; }
        try {
            const res = await fetch(url, { cache: 'no-cache' });
            if (res.ok) { await cache.put(url, res); held++; }
        } catch (e) { /* offline: the page asks again on its next load */ }
    }
    return { held, total: want.length };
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

/** The same request, past the HTTP cache (which may still hold another version's copy of a file without a hash in
 *  its name, such as wasm/manifest.json); a request that already says how to use the HTTP cache is left as it is. */
function pastHttpCache(request) {
    return request.cache === 'default' ? new Request(request, { cache: 'no-cache' }) : request;
}

async function shellResponse(request, event) {
    if (request.mode === 'navigate') {
        // a page load: shell.json's version is checked while the page is fetched; the page's own requests wait for it
        const check = checkShell();
        if (event) event.waitUntil(check.then((s) => s && fillShell(s)).catch(() => {}));
        try {
            return await fetch(pastHttpCache(request));
        } catch (e) {
            const s = await servedShell();
            const cache = s && (await openIfAny(cacheName(s)));
            const hit = cache && ((await cache.match(request, { ignoreSearch: true })) || (await cache.match(scope)));
            if (hit) return hit;
            throw e;
        }
    }
    const s = await servedShell();
    const cache = s && (await openIfAny(cacheName(s)));
    const hit = cache && (await cache.match(request, { ignoreSearch: true }));
    if (hit) return hit;
    const url = bare(request.url);
    const listed = !!s && (s.files.has(url) || s.variants.has(url));
    const res = await fetch(listed ? pastHttpCache(request) : request);
    // a file of the version served that it did not hold yet (a page's module, the variant the page validated) is kept
    if (cache && listed && res.ok && res.status === 200 && !request.headers.has('range')) await cache.put(url, res.clone());
    return res;
}

if (typeof window === 'undefined') {
    self.addEventListener("install", (event) => {
        self.skipWaiting();
        event.waitUntil(precacheShell().catch(() => {}));
    });
    // the shell caches of other versions (and the one unversioned cache of the workers before this one) are deleted
    // once the version served is complete
    self.addEventListener("activate", (event) => event.waitUntil(Promise.all([
        self.clients.claim(),
        servedShell().then(async (s) => s && (await completeShell(cacheName(s))) && pruneShells(cacheName(s))).catch(() => {}),
    ])));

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
        const answer = r.url.startsWith(dataBase) ? dataResponse(request) : shellResponse(request, event);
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
