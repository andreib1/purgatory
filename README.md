# Purgatory

A Firefox extension (requires Firefox 142+, desktop or Android) that destroys
persistent site data (cookies, localStorage, IndexedDB, service workers) when
the browser restarts — unless the site is whitelisted.

## Install for development

    cd purgatory
    web-ext run

(or load the folder via about:debugging → This Firefox → Load Temporary Add-on)

## How it works

- `src/background.js` runs a purge on `runtime.onStartup`: it enumerates all
  cookie hosts, deletes all data types per non-whitelisted origin, and
  optionally notifies.
- The whitelist lives in `browser.storage.local` (survives the purge —
  `browsingData.remove` only touches site data, not extension storage).
- Whitelist matching walks up the domain tree, so whitelisting `example.com`
  protects `cdn.example.com` too.
- `ui/popup.*` shows every cookie host with its cookie count and a toggle.

## Known limitations

- Data discovery is cookie-based: there is no WebExtensions API to enumerate
  localStorage/IndexedDB directly, so a site with storage but zero cookies
  won't appear in the list (its data still gets purged per-origin if cookies
  existed for it in the session).
- Cache is deliberately untouched.

## Licence

MPL-2.0 — see [LICENSE](LICENSE).
