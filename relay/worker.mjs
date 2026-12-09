import { applyOperation, buyerStock, hasOperation, readLedger, usernameOf } from '../docs/model.mjs';
import { buyerHash } from '../docs/buyer-credentials.mjs';

const pagesOrigin = 'https://santiparris8.github.io';
const githubRoot = 'https://api.github.com/repos/SantiParris8/Vapi-datos';
const text = new TextEncoder();
const mutationKinds = new Set([
  'purchase', 'sale', 'purchase-update', 'sale-update', 'purchase-delete', 'sale-delete',
  'suggestion-hide', 'suggestion-show',
  'stock-price', 'buyer-save', 'order-accept', 'order-reject', 'orders-delete',
]);
const uuid = /^[a-f0-9-]{36}$/i;

function buyerAuth(encoded) {
  try {
    const bytes = Uint8Array.from(atob(encoded || ''), char => char.charCodeAt(0));
    const data = new TextDecoder().decode(bytes);
    const separator = data.indexOf(':');
    if (separator < 0 || data.length > 160) return null;
    return { username: usernameOf(data.slice(0, separator)), password: data.slice(separator + 1) };
  } catch {
    return null;
  }
}

async function validKey(candidate, expected) {
  if (!candidate || !/^\d{8}$/.test(candidate)) return false;
  const hashes = await Promise.all([candidate, expected]
    .map(value => crypto.subtle.digest('SHA-256', text.encode(value))));
  const [left, right] = hashes.map(value => new Uint8Array(value));
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index];
  return difference === 0;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const origin = request.headers.get('Origin');
    if (origin && origin !== pagesOrigin) return new Response(null, { status: 403 });

    const headers = {
      'Access-Control-Allow-Origin': pagesOrigin,
      'Access-Control-Allow-Headers': 'Content-Type, X-Vapi-Key, X-Vapi-Buyer',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      Vary: 'Origin',
    };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (!env.VAPI_KEY || !env.VAPI_GITHUB_TOKEN) return json({ message: 'Falta configurar el guardado de Vapi.' }, 503);
    const buyerRoute = pathname.startsWith('/buyer/');
    if (!buyerRoute && !await validKey(request.headers.get('X-Vapi-Key'), env.VAPI_KEY)) {
      return json({ message: 'La llave es incorrecta.' }, 401);
    }

    function github(path, body) {
      return fetch(githubRoot + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: 'Bearer ' + env.VAPI_GITHUB_TOKEN,
          'X-GitHub-Api-Version': '2026-03-10',
          'User-Agent': 'Vapi',
          ...(body && { 'Content-Type': 'application/json' }),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(12000),
      });
    }

    async function ledgerOf() {
      const file = await github('/contents/data/ledger.json?ref=main');
      if (!file.ok) throw new Error('GitHub ledger unavailable.');
      const { content } = await file.json();
      const bytes = Uint8Array.from(atob(content), char => char.charCodeAt(0));
      return readLedger(JSON.parse(new TextDecoder().decode(bytes)));
    }

    async function dispatch(operation) {
      const run = await github('/actions/workflows/save.yml/dispatches', {
        ref: 'main',
        inputs: { operation_id: operation.id, operation: JSON.stringify(operation) },
      });
      if (!run.ok) return json({ message: 'GitHub rechazó el inicio del guardado.' }, 502);
      const details = run.status === 204 ? null : await run.json();
      return json({ runId: details?.workflow_run_id ?? null });
    }

    try {
      if (buyerRoute) {
        const identity = buyerAuth(request.headers.get('X-Vapi-Buyer'));
        if (!identity) return json({ message: 'Usuario o contraseña incorrectos.' }, 401);
        const ledger = await ledgerOf();
        const buyer = ledger.buyers?.find(item => item.username === identity.username);
        if (!buyer || await buyerHash(identity.password, buyer.salt) !== buyer.passwordHash) {
          return json({ message: 'Usuario o contraseña incorrectos.' }, 401);
        }
        if (request.method === 'GET' && pathname === '/buyer/catalog') {
          const orders = (ledger.orders ?? []).filter(item => item.buyer === buyer.username && item.status === 'pending');
          return json({ name: buyer.name, products: buyerStock(ledger, buyer), discountBps: buyer.discountBps ?? 0, orders });
        }
        const orderId = pathname.match(/^\/buyer\/orders\/([a-f0-9-]{36})$/i)?.[1];
        if (request.method === 'GET' && orderId) {
          const order = ledger.orders?.find(item => item.id === orderId && item.buyer === buyer.username);
          return json({ order: order ?? null });
        }
        if (request.method === 'POST' && pathname === '/buyer/orders') {
          const body = await request.text();
          if (body.length > 16000) return json({ message: 'El pedido es demasiado grande.' }, 413);
          let input;
          try { input = JSON.parse(body); } catch { return json({ message: 'El pedido es inválido.' }, 400); }
          if (!uuid.test(input?.id)) return json({ message: 'El pedido es inválido.' }, 400);
          const existing = ledger.orders?.find(item => item.id === input.id);
          if (existing) return existing.buyer === buyer.username ? json({ order: existing }) : json({ message: 'El pedido es inválido.' }, 409);
          if (hasOperation(ledger, input.id)) return json({ message: 'El pedido ya no está disponible. Armá uno nuevo.' }, 409);
          const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Montevideo' }).format(new Date());
          const operation = { id: input.id, kind: 'order-submit', record: { buyer: buyer.username, date, items: input.items } };
          try { applyOperation(ledger, operation); } catch (error) { return json({ message: error.message }, 409); }
          return await dispatch(operation);
        }
        return json({ message: 'Ruta desconocida.' }, 404);
      }

      if (request.method === 'GET' && pathname === '/ledger') {
        return json(await ledgerOf());
      }

      if (request.method === 'POST' && pathname === '/operations') {
        const body = await request.text();
        if (body.length > 16000) return json({ message: 'El registro es demasiado grande.' }, 413);
        let operation;
        try {
          operation = JSON.parse(body);
        } catch {
          return json({ message: 'El registro es inválido.' }, 400);
        }
        if (!operation || !uuid.test(operation.id) || !mutationKinds.has(operation.kind)
          || !operation.record || typeof operation.record !== 'object') {
          return json({ message: 'El registro es inválido.' }, 400);
        }
        return await dispatch(operation);
      }

      if (request.method === 'GET' && /^\/runs\/\d+$/.test(pathname)) {
        const run = await github('/actions' + pathname);
        if (run.status === 404) return json(null);
        if (!run.ok) return json({ message: 'No pude consultar el estado del guardado.' }, 502);
        const { status, conclusion } = await run.json();
        return json({ status, conclusion });
      }

      return json({ message: 'Ruta desconocida.' }, 404);
    } catch {
      return json({ message: 'GitHub no respondió. Probá de nuevo en unos segundos.' }, 502);
    }
  },
};
