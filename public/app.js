'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const state = {
  view: 'overview',
  peers: [],
  overview: null,
  transport: null,
  filter: '',
  editing: null,
};

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cookie(name) {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : null;
}

async function api(path, options = {}) {
  const method = options.method || 'GET';
  const headers = { accept: 'application/json' };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (method !== 'GET') headers['x-csrf-token'] = cookie('tw_csrf') || '';
  const response = await fetch(path, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (response.status === 401) {
    window.location.href = '/login.html';
    throw new Error('Not signed in');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

/* ------------------------------------------------------------------ format */
function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toFixed(size >= 100 ? 0 : 1)} ${units[index]}`;
}

function formatDate(value) {
  if (!value) return '—';
  const date = typeof value === 'number' ? new Date(value * 1000) : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function ago(epochSeconds) {
  if (!epochSeconds) return 'never';
  const seconds = Math.max(0, Math.round(Date.now() / 1000 - Number(epochSeconds)));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function toast(message, bad = false) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.toggle('bad', Boolean(bad));
  node.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove('show'), 3200);
}

/* ------------------------------------------------------------------- modals */
function openModal(id) {
  document.getElementById(id).classList.add('open');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
}

$$('.modal-backdrop').forEach((backdrop) => {
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop || event.target.hasAttribute('data-close')) {
      backdrop.classList.remove('open');
    }
  });
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  $$('.modal-backdrop.open').forEach((node) => node.classList.remove('open'));
});

function confirmAction(title, text) {
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  openModal('confirm-modal');
  return new Promise((resolve) => {
    const button = $('#confirm-yes');
    const backdrop = $('#confirm-modal');
    const done = (value) => {
      button.removeEventListener('click', onYes);
      backdrop.removeEventListener('click', onClose);
      backdrop.classList.remove('open');
      resolve(value);
    };
    const onYes = () => done(true);
    const onClose = (event) => {
      if (event.target === backdrop || event.target.hasAttribute('data-close')) done(false);
    };
    button.addEventListener('click', onYes);
    backdrop.addEventListener('click', onClose);
  });
}

/* --------------------------------------------------------------- navigation */
function setView(view) {
  state.view = view;
  $$('#nav button').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
  $$('main section[data-panel]').forEach((section) => {
    section.hidden = section.dataset.panel !== view;
  });
  if (view === 'overview') loadOverview();
  if (view === 'peers') loadPeers();
  if (view === 'server') {
    loadServer();
    loadTransport();
  }
  if (view === 'activity') loadAudit();
  if (view === 'settings') loadSettings();
}

$$('#nav button').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
$('#logout-button').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => undefined);
  window.location.href = '/login.html';
});

/* ----------------------------------------------------------------- overview */
function renderBanner(overview) {
  const parts = [];
  if (overview.mode === 'dry') {
    parts.push(
      '<div class="notice">Dry mode: peers and configs are managed normally, but nothing is loaded into the kernel. ' +
        'Start the panel with <code>TW_MODE=live</code> on the VPN host to activate the tunnel.</div>',
    );
  }
  if (overview.mode === 'live' && overview.wireguard.available === false) {
    parts.push(
      `<div class="notice">WireGuard tools are missing or unusable: ${esc(overview.wireguard.error || 'unknown error')}. ` +
        'Install <code>wireguard-tools</code> and try again.</div>',
    );
  }
  if (!overview.server.endpointHost) {
    parts.push(
      '<div class="notice info">No public endpoint set yet. Add it under <strong>Server</strong> so generated ' +
        'client configs point at the right host.</div>',
    );
  }
  if (overview.transport === 'wss') {
    parts.push(
      '<div class="notice info">WSS transport: WireGuard travels inside wstunnel over TCP 443, not raw UDP. ' +
        'Clients must run wstunnel while connected — hand each peer its handout under <strong>Peers</strong>.</div>',
    );
  }
  if (overview.transport === 'amneziawg') {
    parts.push(
      '<div class="notice info">AmneziaWG transport: obfuscation parameters are part of every config. ' +
        'Clients need an AmneziaWG build, and the panel drives <code>awg</code> / <code>awg-quick</code>.</div>',
    );
  }
  $('#banner').innerHTML = parts.join('');
}

async function loadOverview() {
  let overview;
  try {
    overview = await api('/api/overview');
  } catch (error) {
    toast(error.message, true);
    return;
  }
  state.overview = overview;
  renderBanner(overview);

  const running = overview.mode === 'dry' ? 'rendered' : overview.wireguard.running ? 'up' : 'down';
  const statusClass = overview.mode === 'dry' ? 'warn' : overview.wireguard.running ? 'ok' : 'bad';
  const traffic = overview.traffic.rxBytes + overview.traffic.txBytes;

  $('#overview-cards').innerHTML = `
    <div class="card">
      <div class="label">Interface</div>
      <div class="value">${esc(overview.interface)}</div>
      <div class="sub"><span class="pill ${statusClass}">${esc(running)}</span></div>
    </div>
    <div class="card">
      <div class="label">Peers online</div>
      <div class="value">${overview.peers.online} <span style="color:var(--muted);font-size:14px">/ ${overview.peers.total}</span></div>
      <div class="sub">${overview.peers.active} active · ${overview.peers.disabled} disabled${
        overview.peers.expired ? ` · ${overview.peers.expired} expired` : ''
      }</div>
    </div>
    <div class="card">
      <div class="label">Traffic (total)</div>
      <div class="value">${formatBytes(traffic)}</div>
      <div class="sub">↓ ${formatBytes(overview.traffic.rxBytes)} · ↑ ${formatBytes(overview.traffic.txBytes)}</div>
    </div>
    <div class="card">
      <div class="label">Listening on</div>
      <div class="value">:${overview.server.listenPort}</div>
      <div class="sub">UDP · ${esc(overview.server.endpointHost || 'endpoint not set')}</div>
    </div>
  `;

  const server = overview.server;
  $('#identity-hint').textContent = overview.mode === 'dry' ? 'dry mode preview' : overview.wireguard.version || '';
  $('#identity-body').innerHTML = `
    <div class="key-line"><span class="k">Public key</span><code>${esc(server.publicKey)}</code></div>
    <div class="key-line"><span class="k">IPv4</span><code>${esc(server.addressV4)}</code></div>
    <div class="key-line"><span class="k">IPv6</span><code>${esc(server.addressV6)}</code></div>
    <div class="key-line"><span class="k">DNS</span><code>${esc(server.dns || '—')}</code></div>
    <div class="key-line"><span class="k">MTU</span><code>${server.mtu}</code></div>
    <div class="key-line"><span class="k">NAT device</span><code>${esc(server.wanInterface)}</code></div>
    <div class="key-line"><span class="k">Config file</span><code>${esc(overview.configPath)}</code></div>
    <div class="key-line"><span class="k">Panel uptime</span><code>${Math.floor(overview.uptimeSeconds / 60)}m</code></div>
  `;

  const online = state.peers.filter((peer) => peer.online);
  const recent = (online.length ? online : state.peers.slice(0, 5)).slice(0, 6);
  $('#overview-peers').innerHTML = recent.length
    ? `<table class="table">
        <thead><tr><th>Peer</th><th>Address</th><th>Last handshake</th><th>Traffic</th></tr></thead>
        <tbody>${recent
          .map(
            (peer) => `<tr>
              <td><span class="dot ${peer.online ? 'on' : 'off'}"></span>${esc(peer.name)}</td>
              <td class="mono">${esc(peer.addressV4)}</td>
              <td>${ago(peer.lastHandshake)}</td>
              <td>${formatBytes(peer.rxBytes)} ↓ / ${formatBytes(peer.txBytes)} ↑</td>
            </tr>`,
          )
          .join('')}</tbody>
      </table>`
    : '<div class="empty">No peers yet. Create one under <strong>Peers</strong>.</div>';
}

$('#refresh-overview').addEventListener('click', () => {
  loadOverview();
  toast('Refreshed');
});

$('#apply-overview').addEventListener('click', () => applyConfig());

async function applyConfig() {
  try {
    const result = await api('/api/server/apply', { method: 'POST' });
    toast(`${result.mode === 'dry' ? 'Rendered' : 'Applied'} · ${result.peerCount} peer(s)`);
    loadOverview();
  } catch (error) {
    toast(error.message, true);
  }
}

/* -------------------------------------------------------------------- peers */
function peerRows(peers) {
  if (!peers.length) {
    return `<div class="empty">${
      state.filter ? 'No peer matches that filter.' : 'No peers yet — create your first device.'
    }</div>`;
  }
  return `<table class="table">
    <thead>
      <tr>
        <th>Peer</th><th>Addresses</th><th>Status</th><th>Last handshake</th><th>Traffic</th><th style="text-align:right">Actions</th>
      </tr>
    </thead>
    <tbody>
      ${peers
        .map((peer) => {
          const statusPill = !peer.enabled
            ? '<span class="pill">disabled</span>'
            : peer.expiresAt && !peer.active
              ? '<span class="pill bad">expired</span>'
              : peer.online
                ? '<span class="pill ok">online</span>'
                : '<span class="pill warn">idle</span>';
          return `<tr>
            <td>
              <span class="dot ${peer.online ? 'on' : 'off'}"></span>
              <a href="#" data-action="edit" data-id="${esc(peer.id)}">${esc(peer.name)}</a>
              ${peer.email ? `<div class="help">${esc(peer.email)}</div>` : ''}
            </td>
            <td class="mono">${esc(peer.addressV4)}<div class="help mono">${esc(peer.addressV6 || '')}</div></td>
            <td>${statusPill}${
              peer.hasPresharedKey ? ' <span class="pill" title="preshared key enabled">psk</span>' : ''
            }</td>
            <td>${ago(peer.lastHandshake)}</td>
            <td class="mono">${formatBytes(peer.rxBytes)} ↓<div class="help mono">${formatBytes(peer.txBytes)} ↑</div></td>
            <td>
              <div class="actions">
                <button class="btn-sm" data-action="config" data-id="${esc(peer.id)}">Config</button>
                <button class="btn-sm" data-action="handout" data-id="${esc(peer.id)}">Handout</button>
                <button class="btn-sm" data-action="toggle" data-id="${esc(peer.id)}">${peer.enabled ? 'Disable' : 'Enable'}</button>
                <button class="btn-sm" data-action="rotate" data-id="${esc(peer.id)}">Rotate</button>
                <button class="btn-sm btn-danger" data-action="delete" data-id="${esc(peer.id)}">Delete</button>
              </div>
            </td>
          </tr>`;
        })
        .join('')}
    </tbody>
  </table>`;
}

function renderPeers() {
  const filter = state.filter.trim().toLowerCase();
  const peers = filter
    ? state.peers.filter(
        (peer) =>
          peer.name.toLowerCase().includes(filter) ||
          peer.addressV4.includes(filter) ||
          (peer.email || '').toLowerCase().includes(filter),
      )
    : state.peers;
  $('#peer-table').innerHTML = peerRows(peers);
}

async function loadPeers() {
  try {
    const [peerData, overview] = await Promise.all([api('/api/peers'), api('/api/overview')]);
    state.peers = peerData.peers;
    state.overview = overview;
    renderPeers();
  } catch (error) {
    toast(error.message, true);
  }
}

$('#peer-search').addEventListener('input', (event) => {
  state.filter = event.target.value;
  renderPeers();
});

$('#peer-table').addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  event.preventDefault();
  const id = target.dataset.id;
  const peer = state.peers.find((item) => item.id === id);
  if (!peer) return;

  if (target.dataset.action === 'config') return showPeerConfig(peer);
  if (target.dataset.action === 'edit') return openPeerModal(peer);

  if (target.dataset.action === 'handout') {
    try {
      const response = await fetch(`/api/peers/${id}/handout`);
      if (!response.ok) throw new Error('Could not load the handout');
      const text = await response.text();
      $('#text-title').textContent = `${peer.name} — client handout`;
      $('#text-body').textContent = text;
      openModal('text-modal');
    } catch (error) {
      toast(error.message, true);
    }
    return;
  }

  if (target.dataset.action === 'toggle') {
    try {
      await api(`/api/peers/${id}`, { method: 'PATCH', body: { enabled: !peer.enabled } });
      toast(`${peer.name} ${peer.enabled ? 'disabled' : 'enabled'}`);
      loadPeers();
      loadOverview();
    } catch (error) {
      toast(error.message, true);
    }
    return;
  }

  if (target.dataset.action === 'rotate') {
    const ok = await confirmAction(
      'Rotate keys?',
      `A new key pair is generated for ${peer.name}. The device must import its config again.`,
    );
    if (!ok) return;
    try {
      await api(`/api/peers/${id}`, { method: 'PATCH', body: { rotateKeys: true, rotatePresharedKey: true } });
      toast('Keys rotated — hand out the new config');
      loadPeers();
    } catch (error) {
      toast(error.message, true);
    }
    return;
  }

  if (target.dataset.action === 'delete') {
    const ok = await confirmAction('Delete peer?', `${peer.name} loses access immediately after the next config push.`);
    if (!ok) return;
    try {
      await api(`/api/peers/${id}`, { method: 'DELETE' });
      toast('Peer deleted');
      loadPeers();
      loadOverview();
    } catch (error) {
      toast(error.message, true);
    }
  }
});

function openPeerModal(peer) {
  state.editing = peer || null;
  $('#peer-modal-title').textContent = peer ? `Edit ${peer.name}` : 'New peer';
  $('#peer-save').textContent = peer ? 'Save changes' : 'Create peer';
  $('#f-name').value = peer ? peer.name : '';
  $('#f-email').value = peer ? peer.email : '';
  $('#f-expires').value = peer && peer.expiresAt ? peer.expiresAt.slice(0, 10) : '';
  $('#f-dns').value = peer ? peer.dns : '';
  $('#f-mtu').value = peer && peer.mtu ? peer.mtu : '';
  $('#f-allowed').value = peer ? peer.allowedIps : '';
  $('#f-notes').value = peer ? peer.notes : '';
  $('#f-psk').checked = peer ? peer.hasPresharedKey : true;
  $('#f-psk').disabled = Boolean(peer);
  openModal('peer-modal');
  setTimeout(() => $('#f-name').focus(), 40);
}

$('#add-peer').addEventListener('click', () => openPeerModal(null));

$('#peer-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const payload = {
    name: $('#f-name').value.trim(),
    email: $('#f-email').value.trim(),
    expiresAt: $('#f-expires').value.trim() ? new Date($('#f-expires').value.trim()).toISOString() : null,
    dns: $('#f-dns').value.trim(),
    mtu: Number($('#f-mtu').value) || 0,
    allowedIps: $('#f-allowed').value.trim(),
    notes: $('#f-notes').value.trim(),
    usePresharedKey: $('#f-psk').checked,
  };
  const button = $('#peer-save');
  button.disabled = true;
  try {
    if (state.editing) {
      const { peer } = await api(`/api/peers/${state.editing.id}`, { method: 'PATCH', body: payload });
      closeModal('peer-modal');
      toast('Peer updated');
      loadPeers();
      showPeerConfig(peer);
    } else {
      const { peer } = await api('/api/peers', { method: 'POST', body: payload });
      closeModal('peer-modal');
      toast('Peer created');
      loadPeers();
      showPeerConfig(peer);
    }
  } catch (error) {
    toast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

async function showPeerConfig(peer) {
  $('#config-title').textContent = `${peer.name} — WireGuard config`;
  if (!state.transport) {
    try {
      state.transport = (await api('/api/transport')).transport;
    } catch {
      // the note stays hidden if the transport cannot be loaded
    }
  }
  $('#config-transport-note').hidden = state.transport?.kind !== 'wss';
  try {
    const response = await fetch(`/api/peers/${peer.id}/config`);
    if (!response.ok) throw new Error('Could not load config');
    const text = await response.text();
    $('#config-text').textContent = text;
    $('#config-qr').src = `/api/peers/${peer.id}/qr?t=${Date.now()}`;
    $('#copy-config').onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        toast('Config copied');
      } catch {
        toast('Clipboard blocked by the browser', true);
      }
    };
    $('#download-config').onclick = () => {
      const blob = new Blob([text], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${peer.name.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'peer'}.conf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
    openModal('config-modal');
  } catch (error) {
    toast(error.message, true);
  }
}

/* ------------------------------------------------------------------- server */
async function loadServer() {
  try {
    const { server } = await api('/api/server');
    $('#s-endpoint').value = server.endpointHost;
    $('#s-port').value = server.listenPort;
    $('#s-v4').value = server.addressV4;
    $('#s-v6').value = server.addressV6;
    $('#s-dns').value = server.dns;
    $('#s-mtu').value = server.mtu;
    $('#s-wan').value = server.wanInterface;
    $('#s-allowed').value = server.clientAllowedIps;
    $('#s-keepalive').value = server.clientKeepalive;
    $('#server-key').innerHTML = `
      <div class="key-line"><span class="k">Public key</span><code>${esc(server.publicKey)}</code></div>
      <div class="key-line"><span class="k">Private key</span><code>stored on the server, never shown by the API</code></div>
      <div class="key-line"><span class="k">Created</span><code>${esc(formatDate(server.createdAt))}</code></div>
    `;
  } catch (error) {
    toast(error.message, true);
  }
}

$('#server-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/server', {
      method: 'PATCH',
      body: {
        endpointHost: $('#s-endpoint').value.trim(),
        listenPort: Number($('#s-port').value),
        addressV4: $('#s-v4').value.trim(),
        addressV6: $('#s-v6').value.trim(),
        dns: $('#s-dns').value.trim(),
        mtu: Number($('#s-mtu').value),
        wanInterface: $('#s-wan').value.trim(),
        clientAllowedIps: $('#s-allowed').value.trim(),
        clientKeepalive: Number($('#s-keepalive').value),
      },
    });
    $('#server-saved').textContent = 'Saved. Push the config to apply.';
    toast('Interface saved');
    loadServer();
    loadOverview();
  } catch (error) {
    toast(error.message, true);
  }
});

$('#apply-server').addEventListener('click', () => applyConfig());

/* ---------------------------------------------------------------- transport */
const TRANSPORT_DESCRIPTIONS = {
  direct: 'Stock WireGuard over UDP. Fastest, but ISPs that drop UDP or fingerprint the WireGuard handshake will block it.',
  amneziawg: 'AmneziaWG keeps UDP but randomizes handshake headers and packet padding. Use it when UDP works but plain WireGuard is detected.',
  wss: 'WireGuard inside wstunnel over WebSocket + TLS on TCP 443. Use it when UDP is blocked entirely; traffic looks like ordinary HTTPS.',
};

function fillAmnezia(params) {
  for (const key of ['Jc', 'Jmin', 'Jmax', 'S1', 'S2', 'S3', 'S4', 'H1', 'H2', 'H3', 'H4']) {
    const input = $(`#t-${key.toLowerCase()}`);
    if (input) input.value = params ? params[key] : '';
  }
}

function applyTransportToForm(transport) {
  state.transport = transport;
  $('#t-kind').value = transport.kind;
  $('#t-host').value = transport.ws.host;
  $('#t-port').value = transport.ws.port;
  $('#t-path').value = transport.ws.pathSecret;
  $('#t-local').value = transport.ws.localPort;
  $('#t-tls').checked = transport.ws.tls;
  fillAmnezia(transport.amnezia);
  const labels = { direct: 'UDP direct', amneziawg: 'AmneziaWG (UDP)', wss: 'WSS / TCP 443' };
  $('#transport-hint').textContent = labels[transport.kind] || transport.kind;
  $('#t-desc').textContent = TRANSPORT_DESCRIPTIONS[transport.kind] || '';
  $('#t-wss-fields').hidden = transport.kind !== 'wss';
  $('#t-awg-fields').hidden = transport.kind !== 'amneziawg';
  $('#t-plan').textContent = transport.kind === 'direct' ? 'Transport notes…' : 'Server setup…';
}

async function loadTransport() {
  try {
    const data = await api('/api/transport');
    applyTransportToForm(data.transport);
  } catch (error) {
    toast(error.message, true);
  }
}

function transportFromForm() {
  const amnezia = {};
  for (const key of ['Jc', 'Jmin', 'Jmax', 'S1', 'S2', 'S3', 'S4', 'H1', 'H2', 'H3', 'H4']) {
    const input = $(`#t-${key.toLowerCase()}`);
    if (input) amnezia[key] = Number(input.value);
  }
  return {
    kind: $('#t-kind').value,
    ws: {
      host: $('#t-host').value.trim(),
      port: Number($('#t-port').value),
      tls: $('#t-tls').checked,
      pathSecret: $('#t-path').value.trim(),
      localPort: Number($('#t-local').value),
    },
    amnezia,
  };
}

$('#t-kind').addEventListener('change', () => {
  $('#t-wss-fields').hidden = $('#t-kind').value !== 'wss';
  $('#t-awg-fields').hidden = $('#t-kind').value !== 'amneziawg';
  $('#t-desc').textContent = TRANSPORT_DESCRIPTIONS[$('#t-kind').value] || '';
});

$('#t-save').addEventListener('click', async () => {
  const button = $('#t-save');
  button.disabled = true;
  try {
    const data = await api('/api/transport', { method: 'PATCH', body: transportFromForm() });
    applyTransportToForm(data.transport);
    $('#t-saved').textContent = 'Saved. Push the config to apply.';
    toast('Transport saved');
    loadOverview();
  } catch (error) {
    toast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$('#t-regenerate').addEventListener('click', async () => {
  try {
    const data = await api('/api/transport/amnezia', { method: 'POST', body: {} });
    applyTransportToForm(data.transport);
    toast('New obfuscation set generated');
  } catch (error) {
    toast(error.message, true);
  }
});

$('#t-plan').addEventListener('click', async () => {
  try {
    const data = await api('/api/transport');
    const labels = { direct: 'UDP direct', amneziawg: 'AmneziaWG', wss: 'WSS / wstunnel' };
    $('#text-title').textContent = `Server setup — ${labels[data.transport.kind] || data.transport.kind}`;
    $('#text-body').textContent = data.plan;
    openModal('text-modal');
  } catch (error) {
    toast(error.message, true);
  }
});

$('#rotate-keys').addEventListener('click', async () => {
  const ok = await confirmAction(
    'Rotate server keys?',
    'Every existing client config stops working. Create fresh configs for all peers afterwards.',
  );
  if (!ok) return;
  try {
    await api('/api/server/rotate-keys', { method: 'POST' });
    toast('Server keys rotated — re-issue peer configs');
    loadServer();
    loadOverview();
  } catch (error) {
    toast(error.message, true);
  }
});

$('#preview-config').addEventListener('click', async () => {
  try {
    const response = await fetch('/api/config/preview');
    const text = await response.text();
    $('#text-title').textContent = 'Generated server config';
    $('#text-body').textContent = text;
    openModal('text-modal');
  } catch (error) {
    toast(error.message, true);
  }
});

/* ----------------------------------------------------------------- activity */
async function loadAudit() {
  try {
    const { entries } = await api('/api/audit?limit=200');
    $('#audit-table').innerHTML = entries.length
      ? `<table class="table">
          <thead><tr><th>When</th><th>Action</th><th>Detail</th><th>Source</th></tr></thead>
          <tbody>${entries
            .map(
              (entry) => `<tr>
                <td>${esc(formatDate(entry.at))}</td>
                <td><span class="pill">${esc(entry.action)}</span></td>
                <td>${esc(entry.detail)}</td>
                <td class="mono">${esc(entry.ip)}</td>
              </tr>`,
            )
            .join('')}</tbody>
        </table>`
      : '<div class="empty">No activity recorded yet.</div>';
  } catch (error) {
    toast(error.message, true);
  }
}

$('#refresh-audit').addEventListener('click', () => {
  loadAudit();
  toast('Refreshed');
});

/* ----------------------------------------------------------------- settings */
async function loadSettings() {
  try {
    const setup = await api('/api/setup');
    $('#metrics-info').innerHTML = `
      <div class="key-line"><span class="k">Metrics URL</span><code>${esc(location.origin)}/metrics</code></div>
      <div class="key-line"><span class="k">Format</span><code>Prometheus text exposition</code></div>
      <div class="key-line"><span class="k">Auth</span><code>${
        'set TW_METRICS_TOKEN to require Authorization: Bearer &lt;token&gt;'
      }</code></div>
      <div class="key-line"><span class="k">Panel mode</span><code>${esc(setup.mode)}</code></div>
    `;
  } catch (error) {
    toast(error.message, true);
  }
}

$('#password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const current = $('#p-current').value;
  const next = $('#p-next').value;
  if (next.length < 10) return toast('New password must be at least 10 characters', true);
  try {
    await api('/api/password', { method: 'POST', body: { current, next } });
    $('#p-current').value = '';
    $('#p-next').value = '';
    toast('Password updated — sign in again');
    setTimeout(() => (window.location.href = '/login.html'), 900);
  } catch (error) {
    toast(error.message, true);
  }
});

$('#restore-button').addEventListener('click', () => $('#restore-file').click());

$('#restore-file').addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const payload = JSON.parse(text);
    const result = await api('/api/restore', { method: 'POST', body: payload });
    toast(`Restored ${result.imported} peer(s)`);
    loadOverview();
  } catch (error) {
    toast(error.message, true);
  } finally {
    event.target.value = '';
  }
});

/* -------------------------------------------------------------------- start */
(async function start() {
  try {
    const setup = await api('/api/setup');
    if (setup.needsPassword) {
      window.location.replace('/login.html');
      return;
    }
    await loadOverview();
    await loadPeers();
  } catch (error) {
    toast(error.message, true);
  }
  setInterval(() => {
    if (state.view === 'overview') loadOverview();
  }, 15000);
})();
