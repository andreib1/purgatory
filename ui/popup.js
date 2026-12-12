const listEl = document.getElementById('site-list');
const purgeBtn = document.getElementById('purge-now');
const hintEl = document.getElementById('hint');
const firstRunEl = document.getElementById('first-run');
const DISMISSED_KEY = 'firstRunDismissed';

(async () => {
  const flag = await browser.storage.local.get(DISMISSED_KEY);
  if (!flag[DISMISSED_KEY]) firstRunEl.hidden = false;
})();
document.getElementById('dismiss-first-run').addEventListener('click', async () => {
  firstRunEl.hidden = true;
  await browser.storage.local.set({ [DISMISSED_KEY]: true });
});

function render(sites) {
  listEl.textContent = '';
  if (sites.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No sites have persistent data right now.';
    listEl.appendChild(li);
    return;
  }
  for (const site of sites) {
    const li = document.createElement('li');

    const hostSpan = document.createElement('span');
    hostSpan.className = 'host';
    hostSpan.textContent = site.host;

    const countSpan = document.createElement('span');
    countSpan.className = 'count';
    countSpan.textContent = site.cookieCount > 0 ? `${site.cookieCount} cookies` : 'seen this session';

    const meta = document.createElement('div');
    meta.style.display = 'flex';
    meta.style.flexDirection = 'column';
    meta.style.alignItems = 'flex-end';

    const badge = document.createElement('span');
    badge.className = 'container-badge';
    badge.textContent = site.containerName;
    if (site.containerColor) badge.style.borderColor = site.containerColor;

    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.className = 'whitelist-toggle';
    toggle.checked = site.whitelisted;
    toggle.title = site.whitelisted
      ? `Whitelisted in ${site.containerName} — protected from purge`
      : `Not whitelisted in ${site.containerName} — will be purged`;
    toggle.addEventListener('change', async () => {
      const res = await browser.runtime.sendMessage({
        type: 'toggleWhitelist',
        host: site.host,
        storeId: site.storeId,
      });
      const base = site.cookieCount > 0 ? `${site.cookieCount} cookies` : 'seen this session';
      countSpan.textContent = base + (res.whitelisted ? ' (protected)' : '');
    });

    meta.append(countSpan, badge, toggle);

    li.append(hostSpan, meta);
    listEl.appendChild(li);
  }
}

async function refresh() {
  const sites = await browser.runtime.sendMessage({ type: 'getSites' });
  render(sites || []);
}

purgeBtn.addEventListener('click', async () => {
  purgeBtn.disabled = true;
  purgeBtn.textContent = 'Purging…';
  try {
    const purged = await browser.runtime.sendMessage({ type: 'purgeNow' });
    hintEl.textContent = purged > 0
      ? `Purged ${purged} sites. Hosts below are still open or newly seen.`
      : 'Nothing to purge. Hosts below are open tabs or whitelisted.';
  } finally {
    purgeBtn.disabled = false;
    purgeBtn.textContent = 'Purge now';
    await refresh();
  }
});

refresh().catch(e => {
  listEl.textContent = '';
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = 'Failed to load site list: ' + e.message;
  listEl.appendChild(li);
});
