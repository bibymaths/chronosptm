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
 *    it lists, and is written into index.html), atlas-shell-<version>. The version belongs to the page: each page is
 *    answered from its own version only (its cache, or the network while it serves that version), else told to
 *    reload; never with two versions' files. The network's version is checked on every page load (the navigation,
 *    and the page's precache-shell), not only when sw.js changes: a new one gets a cache of its own, filled with every
 *    file it lists under `files`, and once that is complete every shell cache no open page uses is deleted (with the
 *    one unversioned cache of the workers before this one). Of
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

// ------------------------------------------------------------------ the app shell: one cache per version, a version per page
// shell.json's `version` (a hash of every file it lists, vite.config.ts) names the cache that holds those files; the
// build writes it into its index.html too (<meta name="atlas-version">). A cache is complete once it holds shell.json,
// which is written last. The version belongs to the page: the worker reads it from the index.html it answers a
// navigation with (a page another worker answered posts it: precache-shell), records it for that page and for the
// workers it starts (persisted in PAGES, so a restarted worker still knows it), and answers every request of the page
// from that version only: its cache, or the network while the network serves that version (the latest index.html the
// network sent, else the latest shell.json). A page whose version the network no longer serves and whose cache lacks
// the file gets HTTP 410 and is told to reload (version-gone): never another version's file. shell.json is checked on
// every page load (the navigation, and precache-shell); the network's version is filled into its own cache, and once
// it is complete every shell cache that no open page uses is deleted (with the one unversioned cache of the workers
// before this one). A navigation offline gets the newest complete version.
const PAGES = 'atlas-pages'; // the version of each page (by client id), and the newest complete version
const pageBase = new URL('__atlas/page/', scope).href;
const latestUrl = new URL('__atlas/latest', scope).href;
const navUrl = new URL('__atlas/nav', scope).href;
const CLOSED_KEPT = 500; // the records of closed pages kept, the newest first, and for at most a day
const DAY_MS = 24 * 3600 * 1000;
const assetsBase = new URL('assets/', scope).href; // the build's modules, a hash in each name
let listed = null; // { version, json, files: Set<url>, variants: Set<url> } of the latest shell.json the network sent
// { version, listed }: the version of the latest index.html the network sent, and of the shell.json seen with it;
// persisted in PAGES (undefined: not read yet), so a worker restarted while shell.json lags behind (a CDN) still knows
let nav;
let answered = null; // the version of the latest navigation this worker answered, from the network or (offline) a cache
let latest = null; // the newest complete version ('' none), as PAGES records it
let checking = null; // the check in flight
const filling = new Map(); // cache name -> its fill in flight
const pages = new Map(); // client id -> version
const shells = new Map(); // version -> its shell.json, parsed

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
    const s = {
        version: json.version,
        json,
        files: new Set((json.files || []).map((f) => new URL(f, scope).href)),
        variants: new Set((json.variants || []).map((f) => new URL(f, scope).href)),
    };
    shells.set(s.version, s);
    return s;
}

/** The version an index.html names (vite.config.ts writes it in), or null. */
function pageVersion(html) {
    const m = /<meta name="atlas-version" content="([^"]+)"/.exec(html);
    return m ? m[1] : null;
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

/** Records the version of page (or worker) `id`; at once in memory, so the page's own requests already find it. */
async function remember(id, version) {
    if (!id || !version) return;
    pages.set(id, version);
    await (await caches.open(PAGES)).put(pageBase + encodeURIComponent(id), new Response(version, { headers: { 'X-Atlas-At': String(Date.now()) } }));
}

async function versionOf(id) {
    if (!id) return null;
    if (pages.has(id)) return pages.get(id);
    const cache = await openIfAny(PAGES);
    const hit = cache && (await cache.match(pageBase + encodeURIComponent(id)));
    const v = hit ? await hit.text() : null;
    if (v) pages.set(id, v);
    return v;
}

/** The newest complete version: for a navigation offline, and a page of no known version. */
async function latestShell() {
    if (latest === null) {
        const cache = await openIfAny(PAGES);
        const hit = cache && (await cache.match(latestUrl));
        latest = hit ? await hit.text() : '';
    }
    const s = latest && (await completeShell(SHELL + latest));
    if (s) return s;
    for (const name of await caches.keys()) {
        if (!name.startsWith(SHELL)) continue;
        const c = await completeShell(name);
        if (c && cacheName(c) === name) return c;
    }
    return null;
}

/** shell.json from the network: resolves to it (null offline). */
function checkShell() {
    if (!checking) {
        checking = (async () => {
            try {
                const res = await fetch(shellUrl, { cache: 'no-cache' });
                const s = res.ok ? shellOf(await res.json()) : null;
                if (s) {
                    listed = s;
                    // shell.json changed since the latest navigation, to neither its version nor the one seen with
                    // it: the network moved on (a deploy since), and that index.html's version is no longer served
                    const n = await readNav();
                    if (n && n.listed && s.version !== n.listed && s.version !== n.version) await setNav(null);
                }
            } catch (e) {
                /* offline: the versions held stay served */
            }
            return listed;
        })().finally(() => (checking = null));
    }
    return checking;
}

async function readNav() {
    if (nav === undefined) {
        const cache = await openIfAny(PAGES);
        const hit = cache && (await cache.match(navUrl));
        try {
            nav = hit ? await hit.json() : null;
        } catch (e) {
            nav = null;
        }
    }
    return nav;
}

async function setNav(n) {
    nav = n;
    const cache = await caches.open(PAGES);
    if (n) await cache.put(navUrl, new Response(JSON.stringify(n)));
    else await cache.delete(navUrl);
}

/** The versions the network serves: of the latest index.html it sent and of the latest shell.json (which may lag
 *  behind it), shell.json checked if neither is known. */
async function networkVersions() {
    if (checking) await checking.catch(() => {});
    const n = await readNav();
    if (!n && !listed) await checkShell();
    return new Set([n && n.version, listed && listed.version].filter(Boolean));
}

/** The version the network serves: of the latest index.html it sent, else of shell.json (checked if need be). */
async function networkVersion() {
    if (checking) await checking.catch(() => {});
    const n = await readNav();
    if (n) return n.version;
    const s = listed || (await checkShell());
    return s ? s.version : null;
}

/** The version of a page the worker knows none for (another worker answered its navigation): that of the latest
 *  navigation this worker answered, else the network's, else the newest complete one. */
async function currentVersion() {
    if (answered) return answered;
    const v = await networkVersion();
    if (v) return v;
    const s = await latestShell();
    return s ? s.version : null;
}

/** Fills the cache of version `s` with every file it lists that it does not hold yet; once it holds them all, it is
 *  marked complete (anything it does not list is dropped from it) and, if it is the network's version, recorded as
 *  the newest. */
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
            if (held === files.length && s.version === (await networkVersion())) {
                latest = s.version;
                await (await caches.open(PAGES)).put(latestUrl, new Response(s.version));
            }
            return { held, total: files.length };
        })().finally(() => filling.delete(name)));
    }
    return filling.get(name);
}

/** Once the network's version is complete: deletes every shell cache no open page (or its worker) uses. The records
 *  of closed pages are kept a day, the newest CLOSED_KEPT of them: a page restored from the back/forward cache, which
 *  clients.matchAll does not list, still has its version, and is told to reload if that version's cache is gone. */
async function pruneShells() {
    const nv = await networkVersion();
    if (!nv || !(await completeShell(SHELL + nv))) return;
    const open = new Set((await self.clients.matchAll({ includeUncontrolled: true, type: 'all' })).map((c) => c.id));
    const used = new Set([nv]);
    for (const id of open) {
        const v = await versionOf(id);
        if (v) used.add(v);
    }
    for (const name of await caches.keys()) if (isShellCache(name) && !(name.startsWith(SHELL) && used.has(name.slice(SHELL.length)))) await caches.delete(name);
    const records = await openIfAny(PAGES);
    if (!records) return;
    const closed = [];
    for (const r of await records.keys()) {
        if (!r.url.startsWith(pageBase)) continue;
        const id = decodeURIComponent(r.url.slice(pageBase.length));
        if (open.has(id)) continue;
        const hit = await records.match(r);
        closed.push({ r, id, at: Number(hit && hit.headers.get('X-Atlas-At')) || 0 });
    }
    closed.sort((a, b) => b.at - a.at);
    const now = Date.now();
    for (const [i, c] of closed.entries()) {
        if (i < CLOSED_KEPT && now - c.at < DAY_MS) continue;
        pages.delete(c.id);
        await records.delete(c.r);
    }
}

/** The check the page posts on each load (precache-shell), and the install's: resolves once the network's version is
 *  held, and the caches no open page uses are deleted. */
async function precacheShell() {
    const s = await checkShell();
    const r = s ? await fillShell(s) : { held: 0, total: 0 };
    await pruneShells();
    return r;
}

// the wasm variants the page validated: only those its version lists as variants, fetched only while the network
// serves that version
async function precacheVariants(files, id) {
    const v = (await versionOf(id)) || (await currentVersion());
    const s = v && (shells.get(v) || (await completeShell(SHELL + v)));
    if (!s) return { held: 0, total: 0 };
    const want = (files || []).map((f) => new URL(f, scope).href).filter((u) => s.variants.has(u));
    const cache = await caches.open(cacheName(s));
    const online = (await networkVersions()).has(v);
    let held = 0;
    for (const url of want) {
        if (await cache.match(url)) { held++; continue; }
        if (!online) continue;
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

/** A page of a version the network no longer serves asked for a file its version's cache lacks: it is told to reload,
 *  and gets no other version's file. */
async function gone(id) {
    const client = id && (await self.clients.get(id));
    if (client) client.postMessage({ type: 'version-gone' });
    return new Response('This page is of a version of the site that is no longer served: reload the page.', { status: 410, statusText: 'Gone' });
}

async function shellResponse(request, event) {
    if (request.mode === 'navigate') {
        // a page load: shell.json is checked while the page is fetched; the page's version is the one its index.html names
        const check = checkShell();
        if (event) event.waitUntil(check.then((s) => s && fillShell(s)).then(() => pruneShells()).catch(() => {}));
        const id = event && event.resultingClientId;
        try {
            const res = await fetch(pastHttpCache(request));
            const v = res.ok ? pageVersion(await res.clone().text()) : null;
            if (v) {
                nav = { version: v, listed: null };
                answered = v;
                const kept = Promise.all([remember(id, v), check.then((s) => setNav({ version: v, listed: s ? s.version : null }))]).catch(() => {});
                if (event) event.waitUntil(kept);
            }
            return res;
        } catch (e) {
            const s = await latestShell();
            const cache = s && (await openIfAny(cacheName(s)));
            const hit = cache && ((await cache.match(request, { ignoreSearch: true })) || (await cache.match(scope)));
            if (hit) {
                answered = s.version;
                const kept = remember(id, s.version).catch(() => {});
                if (event) event.waitUntil(kept);
                return hit;
            }
            throw e;
        }
    }
    const id = event && event.clientId;
    const own = await versionOf(id);
    const v = own || (await currentVersion());
    // a worker the page starts (its script's request names the worker's client) is of the page's version
    if (event && event.resultingClientId && v) event.waitUntil(remember(event.resultingClientId, v).catch(() => {}));
    const cache = v && (await openIfAny(SHELL + v));
    const hit = cache && (await cache.match(request, { ignoreSearch: true }));
    if (hit) return hit;
    // the page's cache lacks the file: shell.json is checked again (unless that cache is being filled right now), and
    // a page whose version the network no longer serves (neither the latest index.html's nor shell.json's) gets none
    if (own && !filling.has(SHELL + own)) await checkShell();
    const served = await networkVersions();
    if (own && served.size && !served.has(own)) return gone(id);
    const url = bare(request.url);
    const s = v && shells.get(v);
    const listedFile = !!s && (s.files.has(url) || s.variants.has(url));
    const res = await fetch(listedFile ? pastHttpCache(request) : request);
    // a file of the page's version that its cache did not hold yet (a page's module, the variant it validated) is kept
    // there; while that version's shell.json is not known (it lags), only the build's hashed modules are
    const keep = v && served.has(v) && (s ? listedFile : url.startsWith(assetsBase));
    if (keep && res.ok && res.status === 200 && !request.headers.has('range')) await (await caches.open(SHELL + v)).put(url, res.clone());
    return res;
}

if (typeof window === 'undefined') {
    self.addEventListener("install", (event) => {
        self.skipWaiting();
        event.waitUntil(precacheShell().catch(() => {}));
    });
    // the shell caches no open page uses (and the one unversioned cache of the workers before this one) are deleted
    // once the network's version is complete
    self.addEventListener("activate", (event) => event.waitUntil(Promise.all([
        self.clients.claim(),
        pruneShells().catch(() => {}),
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
            ev.waitUntil(precacheVariants(ev.data.files, ev.source && ev.source.id).then((r) => port && port.postMessage(r)));
        } else if (ev.data.type === "precache-shell") {
            const port = ev.ports[0];
            // a page names its version (a page another worker answered: this worker has no record of it)
            const kept = remember(ev.source && ev.source.id, ev.data.version).catch(() => {});
            ev.waitUntil(kept.then(() => precacheShell()).then((r) => port && port.postMessage(r)));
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
