'use strict';

const t = window.t;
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
    throw new Error(t('js.notSignedIn'));
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || t('js.requestFailed', { status: response.status }));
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
  const locale = window.TW_I18N && window.TW_I18N.lang === 'fa' ? 'fa-IR' : undefined;
  return date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

function ago(epochSeconds) {
  if (!epochSeconds) return t('js.never');
  const seconds = Math.max(0, Math.round(Date.now() / 1000 - Number(epochSeconds)));
  if (seconds < 60) return t('js.secondsAgo', { n: seconds });
  if (seconds < 3600) return t('js.minutesAgo', { n: Math.floor(seconds / 60) });
  if (seconds < 86400) return t('js.hoursAgo', { n: Math.floor(seconds / 3600) });
  return t('js.daysAgo', { n: Math.floor(seconds / 86400) });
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
    parts.push(`<div class="notice">${t('js.dryBanner')}</div>`);
  }
  if (overview.mode === 'live' && overview.wireguard.available === false) {
    parts.push(
      `<div class="notice">${t('js.missingTools', {
        error: esc(overview.wireguard.error || 'unknown error'),
      })}</div>`,
    );
  }
  if (!overview.server.endpointHost) {
    parts.push(`<div class="notice info">${t('js.noEndpoint')}</div>`);
  }
  if (overview.transport === 'wss') {
    parts.push(`<div class="notice info">${t('js.wssBanner')}</div>`);
  }
  if (overview.transport === 'amneziawg') {
    parts.push(`<div class="notice info">${t('js.awgBanner')}</div>`);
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
  $('#side-mode').textContent = overview.mode;
  renderBanner(overview);

  const statusKey = overview.mode === 'dry' ? 'rendered' : overview.wireguard.running ? 'up' : 'down';
  const statusClass = overview.mode === 'dry' ? 'warn' : overview.wireguard.running ? 'ok' : 'bad';
  const traffic = overview.traffic.rxBytes + overview.traffic.txBytes;

  $('#overview-cards').innerHTML = `
    <div class="card">
      <div class="label">${t('overview.interface')}</div>
      <div class="value">${esc(overview.interface)}</div>
      <div class="sub"><span class="pill ${statusClass}">${esc(t(`overview.status.${statusKey}`))}</span></div>
    </div>
    <div class="card">
      <div class="label">${t('overview.peersOnline')}</div>
      <div class="value" dir="ltr">${overview.peers.online} <span style="color:var(--muted);font-size:14px">/ ${overview.peers.total}</span></div>
      <div class="sub">${overview.peers.active} ${t('overview.active')} · ${overview.peers.disabled} ${t('overview.disabled')}${
        overview.peers.expired ? ` · ${overview.peers.expired} ${t('overview.expired')}` : ''
      }</div>
    </div>
    <div class="card">
      <div class="label">${t('overview.traffic')}</div>
      <div class="value" dir="ltr">${formatBytes(traffic)}</div>
      <div class="sub" dir="ltr">↓ ${formatBytes(overview.traffic.rxBytes)} · ↑ ${formatBytes(overview.traffic.txBytes)}</div>
    </div>
    <div class="card">
      <div class="label">${t('overview.listeningOn')}</div>
      <div class="value" dir="ltr">:${overview.server.listenPort}</div>
      <div class="sub">UDP · ${esc(overview.server.endpointHost || t('overview.endpointNotSet'))}</div>
    </div>
  `;

  const server = overview.server;
  $('#identity-hint').textContent = overview.mode === 'dry' ? t('js.dryPreview') : overview.wireguard.version || '';
  $('#identity-body').innerHTML = `
    <div class="key-line"><span class="k">${t('overview.publicKey')}</span><code>${esc(server.publicKey)}</code></div>
    <div class="key-line"><span class="k">${t('overview.ipv4')}</span><code>${esc(server.addressV4)}</code></div>
    <div class="key-line"><span class="k">${t('overview.ipv6')}</span><code>${esc(server.addressV6)}</code></div>
    <div class="key-line"><span class="k">${t('overview.dns')}</span><code>${esc(server.dns || '—')}</code></div>
    <div class="key-line"><span class="k">${t('overview.mtu')}</span><code>${server.mtu}</code></div>
    <div class="key-line"><span class="k">${t('overview.nat')}</span><code>${esc(server.wanInterface)}</code></div>
    <div class="key-line"><span class="k">${t('overview.configFile')}</span><code>${esc(overview.configPath)}</code></div>
    <div class="key-line"><span class="k">${t('overview.uptime')}</span><code>${Math.floor(overview.uptimeSeconds / 60)}m</code></div>
  `;

  const online = state.peers.filter((peer) => peer.online);
  const recent = (online.length ? online : state.peers.slice(0, 5)).slice(0, 6);
  $('#overview-peers').innerHTML = recent.length
    ? `<table class="table">
        <thead><tr><th>${t('peers.th.peer')}</th><th>${t('peers.th.addresses')}</th><th>${t('peers.th.handshake')}</th><th>${t('peers.th.traffic')}</th></tr></thead>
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
    : `<div class="empty">${t('js.noPeersOverview')}</div>`;
}

$('#refresh-overview').addEventListener('click', () => {
  loadOverview();
  toast(t('js.refreshed'));
});

$('#apply-overview').addEventListener('click', () => applyConfig());

async function applyConfig() {
  try {
    const result = await api('/api/server/apply', { method: 'POST' });
    const label = result.mode === 'dry' ? t('js.rendered') : t('js.applied');
    toast(t('js.appliedPeers', { label, count: result.peerCount }));
    loadOverview();
  } catch (error) {
    toast(error.message, true);
  }
}

/* -------------------------------------------------------------------- peers */
function peerRows(peers) {
  if (!peers.length) {
    return `<div class="empty">${state.filter ? t('peers.empty.filtered') : t('peers.empty.none')}</div>`;
  }
  return `<table class="table">
    <thead>
      <tr>
        <th>${t('peers.th.peer')}</th><th>${t('peers.th.addresses')}</th><th>${t('peers.th.status')}</th><th>${t('peers.th.handshake')}</th><th>${t('peers.th.traffic')}</th><th style="text-align:end">${t('peers.th.actions')}</th>
      </tr>
    </thead>
    <tbody>
      ${peers
        .map((peer) => {
          const statusPill = !peer.enabled
            ? `<span class="pill">${t('peers.status.disabled')}</span>`
            : peer.expiresAt && !peer.active
              ? `<span class="pill bad">${t('peers.status.expired')}</span>`
              : peer.online
                ? `<span class="pill ok">${t('peers.status.online')}</span>`
                : `<span class="pill warn">${t('peers.status.idle')}</span>`;
          return `<tr>
            <td>
              <span class="dot ${peer.online ? 'on' : 'off'}"></span>
              <a href="#" data-action="edit" data-id="${esc(peer.id)}">${esc(peer.name)}</a>
              ${peer.email ? `<div class="help">${esc(peer.email)}</div>` : ''}
            </td>
            <td class="mono">${esc(peer.addressV4)}<div class="help mono">${esc(peer.addressV6 || '')}</div></td>
            <td>${statusPill}${
              peer.hasPresharedKey ? ` <span class="pill" title="${t('peers.pskTitle')}">psk</span>` : ''
            }</td>
            <td>${ago(peer.lastHandshake)}</td>
            <td class="mono">${formatBytes(peer.rxBytes)} ↓<div class="help mono">${formatBytes(peer.txBytes)} ↑</div></td>
            <td>
              <div class="actions">
                <button class="btn-sm" data-action="config" data-id="${esc(peer.id)}">${t('peers.action.config')}</button>
                <button class="btn-sm" data-action="handout" data-id="${esc(peer.id)}">${t('peers.action.handout')}</button>
                <button class="btn-sm" data-action="toggle" data-id="${esc(peer.id)}">${peer.enabled ? t('peers.action.disable') : t('peers.action.enable')}</button>
                <button class="btn-sm" data-action="rotate" data-id="${esc(peer.id)}">${t('peers.action.rotate')}</button>
                <button class="btn-sm btn-danger" data-action="delete" data-id="${esc(peer.id)}">${t('peers.action.delete')}</button>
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
      if (!response.ok) throw new Error(t('js.couldNotLoadHandout'));
      const text = await response.text();
      $('#text-title').textContent = t('js.handoutTitle', { name: peer.name });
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
      toast(t(peer.enabled ? 'js.peerDisabled' : 'js.peerEnabled', { name: peer.name }));
      loadPeers();
      loadOverview();
    } catch (error) {
      toast(error.message, true);
    }
    return;
  }

  if (target.dataset.action === 'rotate') {
    const ok = await confirmAction(
      t('js.rotatePeerTitle'),
      t('js.rotatePeerText', { name: peer.name }),
    );
    if (!ok) return;
    try {
      await api(`/api/peers/${id}`, { method: 'PATCH', body: { rotateKeys: true, rotatePresharedKey: true } });
      toast(t('js.keysRotated'));
      loadPeers();
    } catch (error) {
      toast(error.message, true);
    }
    return;
  }

  if (target.dataset.action === 'delete') {
    const ok = await confirmAction(
      t('js.deletePeerTitle'),
      t('js.deletePeerText', { name: peer.name }),
    );
    if (!ok) return;
    try {
      await api(`/api/peers/${id}`, { method: 'DELETE' });
      toast(t('js.peerDeleted'));
      loadPeers();
      loadOverview();
    } catch (error) {
      toast(error.message, true);
    }
  }
});

function openPeerModal(peer) {
  state.editing = peer || null;
  $('#peer-modal-title').textContent = peer
    ? t('peer.modal.edit', { name: peer.name })
    : t('peer.modal.new');
  $('#peer-save').textContent = peer ? t('peer.modal.save') : t('peer.modal.create');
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
      toast(t('js.peerUpdated'));
      loadPeers();
      showPeerConfig(peer);
    } else {
      const { peer } = await api('/api/peers', { method: 'POST', body: payload });
      closeModal('peer-modal');
      toast(t('js.peerCreated'));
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
  $('#config-title').textContent = t('config.title', { name: peer.name });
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
    if (!response.ok) throw new Error(t('js.couldNotLoadConfig'));
    const text = await response.text();
    $('#config-text').textContent = text;
    $('#config-qr').src = `/api/peers/${peer.id}/qr?t=${Date.now()}`;
    $('#copy-config').onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        toast(t('js.configCopied'));
      } catch {
        toast(t('js.clipboardBlocked'), true);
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
      <div class="key-line"><span class="k">${t('server.key.public')}</span><code>${esc(server.publicKey)}</code></div>
      <div class="key-line"><span class="k">${t('server.key.private')}</span><code>${t('server.key.privateValue')}</code></div>
      <div class="key-line"><span class="k">${t('server.key.created')}</span><code>${esc(formatDate(server.createdAt))}</code></div>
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
    $('#server-saved').textContent = t('js.savedPush');
    toast(t('js.interfaceSaved'));
    loadServer();
    loadOverview();
  } catch (error) {
    toast(error.message, true);
  }
});

$('#apply-server').addEventListener('click', () => applyConfig());

/* ---------------------------------------------------------------- transport */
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
  $('#transport-hint').textContent = t(`transport.hint.${transport.kind}`);
  $('#t-desc').textContent = t(`transport.desc.${transport.kind}`);
  $('#t-wss-fields').hidden = transport.kind !== 'wss';
  $('#t-awg-fields').hidden = transport.kind !== 'amneziawg';
  $('#t-plan').textContent =
    transport.kind === 'direct' ? t('js.transportNotes') : t('js.serverSetup');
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
  $('#t-desc').textContent = t(`transport.desc.${$('#t-kind').value}`);
});

$('#t-save').addEventListener('click', async () => {
  const button = $('#t-save');
  button.disabled = true;
  try {
    const data = await api('/api/transport', { method: 'PATCH', body: transportFromForm() });
    applyTransportToForm(data.transport);
    $('#t-saved').textContent = t('js.savedPush');
    toast(t('js.transportSaved'));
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
    toast(t('js.obfuscationGenerated'));
  } catch (error) {
    toast(error.message, true);
  }
});

$('#t-plan').addEventListener('click', async () => {
  try {
    const data = await api('/api/transport');
    const label = t(`transport.label.${data.transport.kind}`);
    $('#text-title').textContent = t('js.serverSetupTitle', { label });
    $('#text-body').textContent = data.plan;
    openModal('text-modal');
  } catch (error) {
    toast(error.message, true);
  }
});

$('#rotate-keys').addEventListener('click', async () => {
  const ok = await confirmAction(t('js.rotateServerTitle'), t('js.rotateServerText'));
  if (!ok) return;
  try {
    await api('/api/server/rotate-keys', { method: 'POST' });
    toast(t('js.serverKeysRotated'));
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
    $('#text-title').textContent = t('js.generatedConfig');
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
          <thead><tr><th>${t('activity.th.when')}</th><th>${t('activity.th.action')}</th><th>${t('activity.th.detail')}</th><th>${t('activity.th.source')}</th></tr></thead>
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
      : `<div class="empty">${t('activity.empty')}</div>`;
  } catch (error) {
    toast(error.message, true);
  }
}

$('#refresh-audit').addEventListener('click', () => {
  loadAudit();
  toast(t('js.refreshed'));
});

/* ----------------------------------------------------------------- settings */
async function loadSettings() {
  try {
    const setup = await api('/api/setup');
    $('#metrics-info').innerHTML = `
      <div class="key-line"><span class="k">${t('settings.metrics.url')}</span><code>${esc(location.origin)}/metrics</code></div>
      <div class="key-line"><span class="k">${t('settings.metrics.format')}</span><code>${t('settings.metrics.formatValue')}</code></div>
      <div class="key-line"><span class="k">${t('settings.metrics.auth')}</span><code>${t('settings.metrics.authValue')}</code></div>
      <div class="key-line"><span class="k">${t('settings.metrics.mode')}</span><code>${esc(setup.mode)}</code></div>
    `;
  } catch (error) {
    toast(error.message, true);
  }
}

$('#password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const current = $('#p-current').value;
  const next = $('#p-next').value;
  if (next.length < 10) return toast(t('js.passwordShort'), true);
  try {
    await api('/api/password', { method: 'POST', body: { current, next } });
    $('#p-current').value = '';
    $('#p-next').value = '';
    toast(t('js.passwordUpdated'));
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
    toast(t('js.restored', { n: result.imported }));
    loadOverview();
  } catch (error) {
    toast(error.message, true);
  } finally {
    event.target.value = '';
  }
});

/* ---------------------------------------------------------------- language */
if (window.TW_I18N) {
  window.TW_I18N.onChange(() => {
    if (state.overview) renderBanner(state.overview);
    if (state.view === 'server' && state.transport) applyTransportToForm(state.transport);
    setView(state.view);
  });
}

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
