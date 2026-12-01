export function getReceiverHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>RelayBox Local Webhook Receiver</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      background: #09090b; color: #e4e4e7; line-height: 1.5;
    }
    header {
      border-bottom: 1px solid #27272a; padding: 14px 24px;
      display: flex; align-items: center; justify-content: space-between; background: #111113;
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 600; font-size: 15px; }
    .badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #18181b; border: 1px solid #27272a; color: #a1a1aa; }
    main { max-width: 1200px; margin: 0 auto; padding: 20px 24px; display: grid; gap: 20px; }
    .panel { background: #111113; border: 1px solid #27272a; border-radius: 8px; padding: 16px; }
    .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; align-items: end; }
    label { display: block; font-size: 12px; color: #a1a1aa; margin-bottom: 4px; }
    select, input {
      width: 100%; background: #09090b; color: #e4e4e7; border: 1px solid #27272a;
      border-radius: 6px; padding: 8px 10px; font-size: 13px;
    }
    button {
      background: #2563eb; color: white; border: none; border-radius: 6px;
      padding: 8px 14px; font-size: 13px; font-weight: 500; cursor: pointer;
    }
    button.secondary { background: #18181b; border: 1px solid #27272a; color: #e4e4e7; }
    button.danger { background: #991b1b; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .req-item { border: 1px solid #27272a; border-radius: 8px; padding: 14px; background: #0c0c0e; margin-bottom: 10px; }
    .req-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
    .pill { font-size: 11px; padding: 2px 8px; border-radius: 4px; font-weight: 600; }
    .pill-valid { background: #052e16; color: #4ade80; border: 1px solid #166534; }
    .pill-invalid { background: #450a0a; color: #f87171; border: 1px solid #991b1b; }
    .pill-unavail { background: #27272a; color: #a1a1aa; }
    .pill-status { background: #172554; color: #60a5fa; }
    pre {
      background: #09090b; border: 1px solid #27272a; border-radius: 6px;
      padding: 10px; font-size: 12px; overflow-x: auto; margin: 6px 0 0;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    .muted { color: #a1a1aa; font-size: 12px; }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <span>RelayBox Local Webhook Receiver</span>
      <span class="badge">Local Test Consumer</span>
    </div>
    <div class="row">
      <span class="mono muted" id="endpointUrl"></span>
      <button class="secondary" onclick="refreshAll()">Refresh</button>
      <button class="danger" onclick="clearRequests()">Clear History</button>
    </div>
  </header>
  <main>
    <section class="panel">
      <div class="controls">
        <div>
          <label for="mode">Response Simulation Mode</label>
          <select id="mode">
            <option value="200">200 OK (Success)</option>
            <option value="500">500 Internal Server Error (Retryable)</option>
            <option value="503">503 Service Unavailable (Retryable)</option>
            <option value="429">429 Too Many Requests (Retryable)</option>
            <option value="400">400 Bad Request (Permanent Failure)</option>
            <option value="delay">200 OK with Delay</option>
            <option value="timeout">Hang / Timeout Simulation</option>
          </select>
        </div>
        <div>
          <label for="delayMs">Delay (ms, for Delay mode)</label>
          <input id="delayMs" type="number" min="0" max="30000" value="1500" />
        </div>
        <div>
          <label for="signingSecret">Destination Signing Secret (whsec_...)</label>
          <input id="signingSecret" type="password" placeholder="Paste whsec_... to verify signatures" />
        </div>
        <div class="row">
          <button onclick="saveConfig()">Apply Config</button>
          <span class="muted" id="saveStatus"></span>
        </div>
      </div>
    </section>
    <section class="panel">
      <div class="req-head">
        <strong>Received Webhooks (<span id="count">0</span>)</strong>
        <span class="muted">Auto-polling every 2s</span>
      </div>
      <div id="requests"></div>
    </section>
  </main>
  <script>
    document.getElementById('endpointUrl').textContent = 'POST ' + window.location.origin + '/webhook';

    async function loadConfig() {
      const res = await fetch('/api/config');
      const cfg = await res.json();
      document.getElementById('mode').value = cfg.mode;
      document.getElementById('delayMs').value = cfg.delayMs;
      document.getElementById('signingSecret').value = cfg.signingSecret || '';
    }

    async function saveConfig() {
      const mode = document.getElementById('mode').value;
      const delayMs = Number(document.getElementById('delayMs').value);
      const signingSecret = document.getElementById('signingSecret').value;
      const res = await fetch('/api/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, delayMs, signingSecret }),
      });
      const el = document.getElementById('saveStatus');
      el.textContent = res.ok ? 'Saved' : 'Error';
      setTimeout(() => (el.textContent = ''), 2000);
    }

    async function clearRequests() {
      await fetch('/api/requests', { method: 'DELETE' });
      await loadRequests();
    }

    function esc(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    async function loadRequests() {
      const res = await fetch('/api/requests');
      const data = await res.json();
      document.getElementById('count').textContent = data.items.length;
      const container = document.getElementById('requests');
      if (data.items.length === 0) {
        container.innerHTML = '<p class="muted">No webhooks received yet. Register <code>' + esc(window.location.origin + '/webhook') + '</code> as a destination in RelayBox and send a test event.</p>';
        return;
      }
      container.innerHTML = data.items.map(item => {
        const sigClass = item.signatureStatus === 'valid' ? 'pill-valid' : item.signatureStatus === 'invalid' ? 'pill-invalid' : 'pill-unavail';
        const sigText = item.signatureStatus === 'valid' ? 'Signature Valid' : item.signatureStatus === 'invalid' ? 'Signature Invalid' : 'Signature Unavailable';
        return '<div class="req-item">' +
          '<div class="req-head">' +
            '<div class="row">' +
              '<span class="pill pill-status">HTTP ' + esc(item.simulatedStatus) + '</span>' +
              '<span class="pill ' + sigClass + '">' + sigText + '</span>' +
              '<strong class="mono">' + esc(item.eventType || 'unknown') + '</strong>' +
              '<span class="muted mono">Attempt #' + esc(item.attempt || '?') + '</span>' +
            '</div>' +
            '<span class="muted mono">' + esc(new Date(item.receivedAt).toLocaleString()) + '</span>' +
          '</div>' +
          '<div class="muted mono">Delivery: ' + esc(item.deliveryId || '-') + ' | Event: ' + esc(item.eventId || '-') + ' | ' + esc(item.signatureReason) + '</div>' +
          '<details style="margin-top:8px"><summary class="muted" style="cursor:pointer">Payload & Headers</summary>' +
            '<pre>' + esc(JSON.stringify(item.parsedBody ?? item.rawBody, null, 2)) + '</pre>' +
            '<pre>' + esc(JSON.stringify(item.headers, null, 2)) + '</pre>' +
          '</details>' +
        '</div>';
      }).join('');
    }

    async function refreshAll() {
      await Promise.all([loadConfig(), loadRequests()]);
    }

    refreshAll();
    setInterval(loadRequests, 2000);
  </script>
</body>
</html>`;
}
