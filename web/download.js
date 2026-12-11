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

  function render(release) {
    const version = String(release.tag_name || '').replace(/^v/, '');
    if (version) document.querySelectorAll('[data-version]').forEach((el) => { el.textContent = version; });

    const found = KINDS.map((kind) => ({ kind, asset: (release.assets || []).find((a) => kind.test(a.name)) })).filter((f) => f.asset);
    const status = document.getElementById('download-status');
    const rows = document.getElementById('asset-rows');
    if (found.length === 0) {
      status.textContent = 'The installers for this release are still being built. Check GitHub in a few minutes.';
      return;
    }
    rows.replaceChildren(...found.map(({ kind, asset }) => {
      const tr = document.createElement('tr');
      tr.append(cell(`${kind.platform}, ${kind.label}`));
      const file = document.createElement('td');
      file.append(link(asset.browser_download_url, asset.name));
      tr.append(file);
      const bytes = cell(size(asset.size));
      bytes.className = 'num';
      tr.append(bytes);
      return tr;
    }));
    const published = release.published_at ? new Date(release.published_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : null;
    status.textContent = published ? `Released ${published}.` : '';

    const os = detectOs();
    const mine = found.find((f) => f.kind.os === os);
    if (!mine) return;
    const name = mine.kind.platform;
    const button = document.getElementById('primary-download');
    button.href = mine.asset.browser_download_url;
    document.getElementById('primary-label').textContent = `Download for ${name}`;
    const meta = mine.kind.os === 'mac' ? 'Apple silicon .dmg' : mine.kind.label.replace(/^.*\((.+)\)$/, '$1');
    document.getElementById('primary-meta').textContent = `${version} · ${meta} · ${size(mine.asset.size)}`;
  }

  function fail() {
    const status = document.getElementById('download-status');
    status.textContent = '';
    status.append('Could not load the release list. ', link(RELEASES, 'Download from GitHub'), '.');
  }

  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
    .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
    .then(render, fail);
})();
