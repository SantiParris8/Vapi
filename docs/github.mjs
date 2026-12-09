import { hasOperation, readLedger } from './model.mjs';

const workflow = 'actions/workflows/save.yml';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function connectGitHub(repo, token) {
  const parts = repo.trim().split('/');
  if (parts.length !== 2 || !parts.every(part => /^[\w.-]+$/.test(part) && !/^\.{1,2}$/.test(part))) {
    throw new Error('Usá el formato usuario/repositorio.');
  }

  const root = 'https://api.github.com/repos/' + parts.map(encodeURIComponent).join('/');
  async function request(path = '', { allowMissing = false, ...options } = {}) {
    const response = await fetch(root + path, {
      ...options,
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'X-GitHub-Api-Version': '2026-03-10',
        ...(options.body && { 'Content-Type': 'application/json' }),
      },
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 401) throw new Error('El token de GitHub es inválido o venció.');
    if (response.status === 403) throw new Error('GitHub rechazó el acceso. Revisá los permisos del token.');
    if (response.status === 404 && allowMissing) return null;
    if (response.status === 404) throw new Error('GitHub no encontró el repositorio, el archivo o el agente. Revisá el nombre y los permisos.');
    if (!response.ok) throw new Error('GitHub devolvió un error (' + response.status + ').');
    return response.status === 204 ? null : response.json();
  }

  const repository = await request();
  if (!repository.private) throw new Error('Elegí el repositorio privado de datos de Vapi.');
  const branch = encodeURIComponent(repository.default_branch);
  const saveWorkflow = await request('/' + workflow);
  if (saveWorkflow.state !== 'active') throw new Error('Activá el agente Guardar en Vapi en GitHub Actions.');

  async function read() {
    const file = await request('/contents/data/ledger.json?ref=' + branch);
    const bytes = Uint8Array.from(atob(file.content), character => character.charCodeAt(0));
    return readLedger(JSON.parse(new TextDecoder().decode(bytes)));
  }

  async function dispatch(operation) {
    const run = await request('/' + workflow + '/dispatches', {
      method: 'POST',
      body: JSON.stringify({
        ref: repository.default_branch,
        inputs: { operation_id: operation.id, operation: JSON.stringify(operation) },
      }),
    });
    return run?.workflow_run_id ?? null;
  }

  async function confirm(id, runId) {
    for (let attempt = 0; attempt < 22; attempt++) {
      const ledger = await read();
      if (hasOperation(ledger, id)) return { ledger, result: 'saved' };

      if (!runId && attempt % 3 === 0) {
        const result = await request('/' + workflow + '/runs?event=workflow_dispatch&per_page=25');
        runId = result.workflow_runs.find(run => run.display_title === 'Vapi ' + id)?.id;
      }
      if (runId) {
        const run = await request('/actions/runs/' + runId, { allowMissing: true });
        if (run?.status === 'completed' && run.conclusion !== 'success') {
          const latest = await read();
          return { ledger: latest, result: hasOperation(latest, id) ? 'saved' : 'failed' };
        }
      }
      await wait(2700);
    }
    return { result: 'pending' };
  }

  return { repo: repository.full_name, read, dispatch, confirm };
}
