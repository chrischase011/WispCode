// Fills the download links from the latest GitHub release and picks the visitor's platform.
(() => {
  'use strict';

  const REPO = 'chrischase011/WispCode';
  const RELEASES = `https://github.com/${REPO}/releases/latest`;

  // Order is the order rows appear in; `os` matches detectOs().
  const KINDS = [
    { os: 'windows', platform: 'Windows', label: 'Installer (.exe)', test: (n) => /-setup\.exe$/i.test(n) },
    { os: 'windows', platform: 'Windows', label: 'MSI package (.msi)', test: (n) => /\.msi$/i.test(n) },
    { os: 'mac', platform: 'macOS', label: 'Apple silicon (.dmg)', test: (n) => /aarch64\.dmg$/i.test(n) },
    { os: 'mac-intel', platform: 'macOS', label: 'Intel (.dmg)', test: (n) => /(x64|x86_64)\.dmg$/i.test(n) },
    { os: 'linux', platform: 'Linux', label: 'Debian and Ubuntu (.deb)', test: (n) => /\.deb$/i.test(n) },
    { os: 'linux', platform: 'Linux', label: 'AppImage (.AppImage)', test: (n) => /\.AppImage$/i.test(n) },
    { os: 'linux', platform: 'Linux', label: 'Fedora and openSUSE (.rpm)', test: (n) => /\.rpm$/i.test(n) },
  ];

  function detectOs() {
    const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    const agent = navigator.userAgent || '';
    if (/win/i.test(platform) || /Windows/i.test(agent)) return 'windows';
    if (/mac/i.test(platform) || /Mac OS X/i.test(agent)) return 'mac';
    if (/android|iphone|ipad/i.test(agent)) return 'mobile';
    if (/linux|x11/i.test(platform) || /Linux/i.test(agent)) return 'linux';
    return 'unknown';
  }

  function size(bytes) {
    return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function cell(text) {
    const td = document.createElement('td');
    td.textContent = text;
    return td;
  }

  function link(href, text) {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = text;
    return a;
  }

  /** Chromium reports the CPU; elsewhere a Mac is assumed to be Apple silicon. */
  function macIsIntel() {
    const data = navigator.userAgentData;
    if (detectOs() !== 'mac' || !data || !data.getHighEntropyValues) return Promise.resolve(false);
    const answer = data.getHighEntropyValues(['architecture']).then((v) => v.architecture === 'x86', () => false);
    return Promise.race([answer, new Promise((resolve) => { setTimeout(() => resolve(false), 1500); })]);
  }

  function setOthers(...parts) {
    document.getElementById('other-platforms').replaceChildren(...parts);
  }

  function allDownloads() {
    return link('#download', 'See all downloads');
  }

  function render(release, intel) {
    const version = String(release.tag_name || '').replace(/^v/, '');
    if (version) document.querySelectorAll('[data-version]').forEach((el) => { el.textContent = version; });
    if (/^https:\/\/github\.com\//.test(release.html_url || '')) document.getElementById('release-notes').href = release.html_url;

    const found = KINDS.map((kind) => ({ kind, asset: (release.assets || []).find((a) => kind.test(a.name)) })).filter((f) => f.asset);
    const status = document.getElementById('download-status');
    const rows = document.getElementById('asset-rows');
    if (found.length === 0) {
      status.textContent = 'The installers for this release are still being built. Check GitHub in a few minutes.';
      return;
    }
    rows.replaceChildren(...found.map(({ kind, asset }) => {
      const tr = document.createElement('tr');
      const platform = document.createElement('td');
      const name = document.createElement('strong');
      name.textContent = kind.platform;
      platform.append(name, ` ${kind.label}`);
      const file = document.createElement('td');
      file.append(link(asset.browser_download_url, asset.name));
      const bytes = cell(size(asset.size));
      bytes.className = 'num';
      tr.append(platform, file, bytes);
      return tr;
    }));
    const published = release.published_at ? new Date(release.published_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : null;
    status.textContent = published ? `Released ${published}.` : '';

    const detected = detectOs();
    const os = detected === 'mac' && intel ? 'mac-intel' : detected;
    const pick = (kind) => found.find((f) => f.kind.os === kind);
    const mine = pick(os);
    if (detected === 'mobile') {
      setOthers('WispCode runs on Windows, macOS and Linux desktops. ', allDownloads(), '.');
      return;
    }
    if (!mine) return;
    if (os === 'windows') setOthers('Also for macOS and Linux. ', allDownloads(), '.');
    if (os === 'linux') {
      const image = found.find((f) => /\.AppImage$/i.test(f.asset.name));
      setOthers(...(image ? ['Prefer an ', link(image.asset.browser_download_url, 'AppImage'), '? Also for Windows and macOS. '] : ['Also for Windows and macOS. ']), allDownloads(), '.');
    }
    if (os === 'mac' || os === 'mac-intel') {
      const other = pick(os === 'mac' ? 'mac-intel' : 'mac');
      const label = os === 'mac' ? 'On an Intel Mac? Get the Intel .dmg' : 'On Apple silicon? Get the Apple silicon .dmg';
      setOthers(...(other ? [link(other.asset.browser_download_url, label), '. '] : []), 'Also for Windows and Linux. ', allDownloads(), '.');
    }
    const name = mine.kind.platform;
    const button = document.getElementById('primary-download');
    button.href = mine.asset.browser_download_url;
    document.getElementById('primary-label').textContent = `Download for ${name}`;
    const meta = mine.kind.os === 'mac' ? 'Apple silicon .dmg' : mine.kind.os === 'mac-intel' ? 'Intel .dmg' : mine.kind.label.replace(/^.*\((.+)\)$/, '$1');
    document.getElementById('primary-meta').textContent = `${version} · ${meta} · ${size(mine.asset.size)}`;
  }

  function fail() {
    const status = document.getElementById('download-status');
    status.textContent = '';
    status.append('Could not load the release list. ', link(RELEASES, 'Download from GitHub'), '.');
  }

  const controller = 'AbortController' in window ? new AbortController() : null;
  const timeout = controller ? window.setTimeout(() => controller.abort(), 10000) : 0;
  const release = fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: controller ? controller.signal : undefined,
  })
    .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
    .finally(() => window.clearTimeout(timeout));
  Promise.all([release, macIsIntel()]).then(([data, intel]) => render(data, intel), fail);
})();
