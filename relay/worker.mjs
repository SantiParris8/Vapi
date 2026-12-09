const pagesOrigin = 'https://santiparris8.github.io';
const githubRoot = 'https://api.github.com/repos/SantiParris8/Vapi-datos';
const text = new TextEncoder();
const mutationKinds = new Set([
  'purchase', 'sale', 'purchase-update', 'sale-update', 'purchase-delete', 'sale-delete',
  'suggestion-hide', 'suggestion-show',
]);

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
      'Access-Control-Allow-Headers': 'Content-Type, X-Vapi-Key',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      Vary: 'Origin',
    };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (!env.VAPI_KEY || !env.VAPI_GITHUB_TOKEN) return json({ message: 'Falta configurar el guardado de Vapi.' }, 503);
    if (!await validKey(request.headers.get('X-Vapi-Key'), env.VAPI_KEY)) {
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

    try {
      if (request.method === 'GET' && pathname === '/ledger') {
        const file = await github('/contents/data/ledger.json?ref=main');
        if (!file.ok) return json({ message: 'No pude leer los registros de GitHub.' }, 502);
        const { content } = await file.json();
        const bytes = Uint8Array.from(atob(content), char => char.charCodeAt(0));
        const ledger = JSON.parse(new TextDecoder().decode(bytes));
        return json(ledger);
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
        if (!operation || !/^[a-f0-9-]{36}$/i.test(operation.id) || !mutationKinds.has(operation.kind)
          || !operation.record || typeof operation.record !== 'object') {
          return json({ message: 'El registro es inválido.' }, 400);
        }
        const dispatch = await github('/actions/workflows/save.yml/dispatches', {
          ref: 'main',
          inputs: { operation_id: operation.id, operation: JSON.stringify(operation) },
        });
        if (!dispatch.ok) return json({ message: 'GitHub rechazó el inicio del agente de guardado.' }, 502);
        const run = dispatch.status === 204 ? null : await dispatch.json();
        return json({ runId: run?.workflow_run_id ?? null });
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
