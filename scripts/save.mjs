import { applyOperation, readLedger } from '../docs/model.mjs';

const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_REF_NAME, GH_TOKEN, VAPI_OPERATION } = process.env;
const operation = JSON.parse(VAPI_OPERATION);
const url = GITHUB_API_URL + '/repos/' + GITHUB_REPOSITORY + '/contents/data/ledger.json';
const headers = {
  Authorization: 'Bearer ' + GH_TOKEN,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};

for (let attempt = 0; attempt < 8; attempt++) {
  const response = await fetch(url + '?ref=' + encodeURIComponent(GITHUB_REF_NAME), { headers });
  if (!response.ok) throw new Error('Could not read ledger (' + response.status + ').');

  const file = await response.json();
  const ledger = readLedger(JSON.parse(Buffer.from(file.content, 'base64').toString('utf8')));
  const next = applyOperation(ledger, operation);
  if (next === ledger) break;

  const saved = await fetch(url, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      branch: GITHUB_REF_NAME,
      sha: file.sha,
      message: 'Vapi: ' + operation.kind + ' ' + operation.id,
      content: Buffer.from(JSON.stringify(next)).toString('base64'),
    }),
  });
  if (saved.ok) break;
  if (![409, 422].includes(saved.status) || attempt === 7) {
    throw new Error('Could not write ledger (' + saved.status + ').');
  }
  await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1) + Math.random() * 400));
}
