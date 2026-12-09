import { hasOperation, readLedger } from './model.mjs?v=instant1';

export const relayUrl = 'https://vapi-guardado.santiiparrisopen.chatgpt.site';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function connectRelay(pin) {
  async function request(path, operation) {
    const response = await fetch(relayUrl + path, {
      method: operation ? 'POST' : 'GET',
      cache: 'no-store',
      headers: {
        'X-Vapi-Key': pin,
        ...(operation && { 'Content-Type': 'application/json' }),
      },
      body: operation ? JSON.stringify(operation) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.message || 'El servicio de guardado no respondió.');
    return data;
  }

  const read = async () => readLedger(await request('/ledger'));
  const dispatch = async operation => (await request('/operations', operation)).runId;
  async function confirm(id, runId) {
    for (let attempt = 0; attempt < 22; attempt++) {
      const ledger = await read();
      if (hasOperation(ledger, id)) return { ledger, result: 'saved' };
      if (runId) {
        const run = await request('/runs/' + runId);
        if (run?.status === 'completed' && run.conclusion !== 'success') {
          const latest = await read();
          return { ledger: latest, result: hasOperation(latest, id) ? 'saved' : 'failed' };
        }
      }
      await wait(2700);
    }
    return { result: 'pending' };
  }

  return { repo: 'SantiParris8/Vapi-datos', read, dispatch, confirm };
}
