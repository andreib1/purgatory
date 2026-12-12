# Purgatory

A Firefox extension (requires Firefox 142+, desktop or Android) that destroys persistent site data (cookies, localStorage,
IndexedDB, service workers) when the browser restarts — unless the site is
whitelisted.

> **CAUTION:** this add-on deletes site data. Do not install it unless you
> understand what that means — non-whitelisted sites are logged out and lose
> their stored data at every browser startup.

## Install for development

    cd purgatory
    web-ext run

(or load the folder via about:debugging → This Firefox → Load Temporary Add-on)

## How it works

- `src/background.js` runs a purge on `runtime.onStartup`: it enumerates all
  hosts contacted during the session, and destroys cookies, localStorage,
  IndexedDB and service workers per container for every non-whitelisted host.
- No purge happens on install: new users get one session to whitelist their
  keepers before the first restart cleans house.
- The whitelist lives in `browser.storage.local` (survives the purge —
  `browsingData.remove` only touches site data, not extension storage).
- Whitelist matching walks up the domain tree, so whitelisting `example.com`
  protects `cdn.example.com` too.
- `ui/popup.*` shows every host contacted this session, with its cookie count
  and a per-container whitelist toggle.

## Known limitations

- Data discovery is cookie-based: there is no WebExtensions API to enumerate
  localStorage/IndexedDB directly, so a site with storage but zero cookies
  won't appear in the list (its data still gets purged if cookies existed for
  it in the session).
- Cache is deliberately untouched.
- Service workers are removed via a container-less pass (Firefox limitation);
  a host whitelisted in any container keeps its service worker.

## Licence

MPL-2.0 — see [LICENSE](LICENSE).
