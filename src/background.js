/**
 * Purgatory — destroys persistent site data on browser restart
 * unless the site is whitelisted. Container-aware.
 *
 * Policy notes:
 * - Nothing is transmitted remotely; all data stays in the local browser.
 * - Private browsing hosts are never recorded (Add-on Policies 6.3).
 * - Discovery uses in-memory ledgers, persisted only on change, to keep
 *   per-request overhead minimal (Add-on Policies 4).
 */

const WHITELIST_KEY = 'whitelist';        // string[] entries "storeId|host"
const GLOBAL_HOSTS_KEY = 'globalHosts';   // string[] hosts (webRequest, any container)
const TAB_HOSTS_KEY = 'tabHosts';         // string[] entries "storeId|host" (tabs)
const DEFAULT_STORE_ID = 'firefox-default';

const DATA_TYPES = {
  cookies: true,
  localStorage: true,
  indexedDB: true,
  serviceWorkers: true,
};
// Firefox rejects serviceWorkers when a cookieStoreId is given — SW
// registrations are per-origin, not per container, so they get their own
// container-less pass.
const CONTAINER_DATA_TYPES = {
  cookies: true,
  localStorage: true,
  indexedDB: true,
};

// --- storage helpers ---------------------------------------------------

async function getSet(key) {
  const result = await browser.storage.local.get(key);
  return new Set(result[key] || []);
}

async function putSet(key, set) {
  await browser.storage.local.set({ [key]: [...set] });
}

const getWhitelist = () => getSet(WHITELIST_KEY);
const putWhitelist = (set) => putSet(WHITELIST_KEY, set);

// Legacy entries (plain hosts, no storeId) from v0.1 apply to every container.
async function migrateLegacyWhitelist() {
  const wl = await getWhitelist();
  const legacy = [...wl].filter((e) => !e.includes('|'));
  if (legacy.length === 0) return;
  const stores = await allStoreIds();
  for (const host of legacy) {
    for (const storeId of stores) wl.add(`${storeId}|${host}`);
    wl.delete(host);
  }
  await putWhitelist(wl);
}

const wlHas = (wl, storeId, host) => wl.has(`${storeId}|${host}`);

// --- containers --------------------------------------------------------

async function allStoreIds() {
  const ids = [DEFAULT_STORE_ID];
  try {
    const containers = await browser.contextualIdentities.query({});
    ids.push(...containers.map((ci) => ci.cookieStoreId));
  } catch (_) { /* permission unavailable */ }
  return ids; // private stores deliberately excluded — nothing persistent there
}

let containerCache = null;
async function containerMap() {
  if (containerCache) return containerCache;
  const map = new Map([[DEFAULT_STORE_ID, { name: 'Default', color: '' }]]);
  try {
    for (const ci of await browser.contextualIdentities.query({})) {
      map.set(ci.cookieStoreId, { name: ci.name, color: ci.color });
    }
  } catch (_) { /* ignore */ }
  containerCache = map;
  return map;
}

// --- discovery ---------------------------------------------------------
// Ledgers live in memory and are persisted only when a new host appears —
// one storage write per novel host, zero per ordinary request.

let globalHosts = null; // Set<string>, loaded lazily
async function loadGlobal() {
  if (globalHosts) return globalHosts;
  globalHosts = await getSet(GLOBAL_HOSTS_KEY);
  return globalHosts;
}

async function recordGlobalHost(url, incognito) {
  if (incognito) return; // Add-on Policies 6.3: never store private-browsing data
  try {
    const host = new URL(url).hostname;
    if (!host) return;
    const seen = await loadGlobal();
    if (!seen.has(host)) {
      seen.add(host);
      await putSet(GLOBAL_HOSTS_KEY, seen);
    }
  } catch (_) { /* non-http(s) URLs etc. */ }
}

browser.webRequest.onBeforeRequest.addListener(
  (details) => { recordGlobalHost(details.url, details.incognito); },
  { urls: ['http://*/*', 'https://*/*'] }
);

// Per-container attribution from tab navigations.
let tabHosts = null; // Set<string> "storeId|host", loaded lazily
async function loadTabHosts() {
  if (tabHosts) return tabHosts;
  tabHosts = await getSet(TAB_HOSTS_KEY);
  return tabHosts;
}

async function recordTabHost(tab) {
  if (!tab || !tab.url || tab.incognito) return;
  try {
    const host = new URL(tab.url).hostname;
    if (!host) return;
    const storeId = tab.cookieStoreId || DEFAULT_STORE_ID;
    if (storeId.startsWith('firefox-private')) return;
    const seen = await loadTabHosts();
    const key = `${storeId}|${host}`;
    if (!seen.has(key)) {
      seen.add(key);
      await putSet(TAB_HOSTS_KEY, seen);
    }
  } catch (_) { /* ignore */ }
}

browser.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.url || tab.url) recordTabHost(tab);
});
browser.tabs.onCreated.addListener(recordTabHost);

// Rows: "${storeId}|${host}" -> cookie count, merged from cookies + tabs.
async function findSiteRows() {
  const rows = new Map();
  const cookies = await browser.cookies.getAll({});
  for (const c of cookies) {
    const host = (c.domain || '').replace(/^\./, '');
    if (!host || !c.storeId || c.storeId.startsWith('firefox-private')) continue;
    const key = `${c.storeId}|${host}`;
    rows.set(key, (rows.get(key) || 0) + 1);
  }
  for (const key of await loadTabHosts()) {
    if (!rows.has(key)) rows.set(key, 0);
  }
  return rows;
}

// --- the purge ---------------------------------------------------------

// Best-effort fallback for browsers without browsingData: remove cookies
// individually. localStorage/IndexedDB/service workers cannot be reached
// without browsingData on those platforms.
async function purgeStoreCookies(storeId, wl) {
  const cookies = await browser.cookies.getAll({ storeId });
  let removed = 0;
  for (const c of cookies) {
    const host = (c.domain || '').replace(/^\./, '');
    if (!host || wlHas(wl, storeId, host)) continue;
    try {
      await browser.cookies.remove({
        name: c.name,
        firstPartyDomain: c.firstPartyDomain,
        storeId,
      });
      removed++;
    } catch (_) { /* cookie already gone, etc. */ }
  }
  return removed;
}

async function purgeNonWhitelisted() {
  await migrateLegacyWhitelist();
  const wl = await getWhitelist();
  const rows = await findSiteRows();
  const globalSeen = await loadGlobal();

  const storeIds = await allStoreIds();
  let purged = 0;
  const swCandidates = new Set(); // hosts for the global service-worker pass

  for (const storeId of storeIds) {
    // Union: hosts seen in this container plus the global net, so nothing
    // escapes just because we couldn't attribute it to a container.
    const hosts = new Set(globalSeen);
    for (const key of rows.keys()) {
      const [sid, host] = key.split('|');
      if (sid === storeId) hosts.add(host);
    }

    const doomedHosts = [];
    for (const host of hosts) {
      if (wlHas(wl, storeId, host)) continue;
      doomedHosts.push(host);
      swCandidates.add(host);
    }

    if (doomedHosts.length > 0) {
      if (typeof browser.browsingData !== 'undefined' &&
          typeof browser.browsingData.remove === 'function') {
        try {
          // Firefox uses `hostnames` (bare hostnames, no scheme). Subdomains
          // are NOT implied, but our ledger records exact hosts as contacted.
          await browser.browsingData.remove(
            { hostnames: doomedHosts, cookieStoreId: storeId },
            CONTAINER_DATA_TYPES
          );
          purged += doomedHosts.length;
        } catch (e) {
          // Fall back to cookie-level removal so we at least clear cookies.
          purged += await purgeStoreCookies(storeId, wl);
        }
      } else {
        purged += await purgeStoreCookies(storeId, wl);
      }
    }
  }

  // Global service-worker pass: SW registrations are per-origin (no
  // container dimension), so a single container-less removal covers all
  // stores. Protect hosts whitelisted in ANY container.
  if (swCandidates.size > 0 &&
      typeof browser.browsingData !== 'undefined' &&
      typeof browser.browsingData.remove === 'function') {
    const swHosts = [...swCandidates].filter((host) =>
      ![...storeIds].some((sid) => wlHas(wl, sid, host)));
    if (swHosts.length > 0) {
      try {
        await browser.browsingData.remove(
          { hostnames: swHosts },
          { serviceWorkers: true }
        );
      } catch (e) { /* non-fatal */ }
    }
  }

  // Ledger reset — current session only (memory and persisted copy).
  globalHosts = new Set();
  tabHosts = new Set();
  await putSet(GLOBAL_HOSTS_KEY, []);
  await putSet(TAB_HOSTS_KEY, []);

  return purged;
}

browser.runtime.onStartup.addListener(async () => {
  try { await purgeNonWhitelisted(); } catch (_) {}
});

// No purge on install/update — new users get a session to discover their
// sites and whitelist before anything is destroyed (first restart purges).
// --- popup message channel ---------------------------------------------

browser.runtime.onMessage.addListener((msg, sender) => {
  switch (msg && msg.type) {
    case 'getSites': {
      return (async () => {
        const wl = await getWhitelist();
        const rows = await findSiteRows();
        const cmap = await containerMap();
        return [...rows.entries()]
          .map(([key, cookieCount]) => {
            const [storeId, host] = key.split('|');
            const container = cmap.get(storeId) || { name: storeId, color: '' };
            return {
              host,
              storeId,
              containerName: container.name,
              containerColor: container.color,
              cookieCount,
              whitelisted: wlHas(wl, storeId, host),
            };
          })
          .sort((a, b) =>
            a.containerName.localeCompare(b.containerName) ||
            (b.cookieCount - a.cookieCount) ||
            a.host.localeCompare(b.host));
      })();
    }
    case 'toggleWhitelist':
      return (async () => {
        const wl = await getWhitelist();
        const key = `${msg.storeId}|${msg.host}`;
        if (wl.has(key)) wl.delete(key); else wl.add(key);
        await putWhitelist(wl);
        return { host: msg.host, storeId: msg.storeId, whitelisted: wl.has(key) };
      })();
    case 'purgeNow':
      return purgeNonWhitelisted(false);
    default:
      return undefined;
  }
});
