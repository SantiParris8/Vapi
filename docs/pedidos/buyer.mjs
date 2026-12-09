import { nameKey, orderTotal, usdRate, usernameOf } from '../model.mjs?v=b2b2';
import { relayUrl } from '../relay.mjs?v=b2b2';

const $ = selector => document.querySelector(selector);
const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const currency = code => new Intl.NumberFormat('es-UY', { style: 'currency', currency: code, currencyDisplay: code === 'USD' ? 'code' : 'symbol' });
const dollars = currency('USD');
const pesos = currency('UYU');
const percent = new Intl.NumberFormat('es-UY', { style: 'percent', maximumFractionDigits: 2 });
const discountText = value => percent.format(value / 10000) + ' de descuento';
const usd = cents => dollars.format(cents / 100);
const approx = cents => '≈ ' + pesos.format(cents * usdRate / 100);
const label = item => item.brand + ' · ' + (item.flavor || 'Sin sabor');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const quantities = new Map();
let products = [];
let username;
let auth;
let draft;
let busy = false;

async function request(path, body) {
  const response = await fetch(relayUrl + '/buyer/' + path, {
    method: body ? 'POST' : 'GET', cache: 'no-store', signal: AbortSignal.timeout(15000),
    headers: { 'X-Vapi-Buyer': auth, ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.message || 'El portal no pudo conectar. Probá de nuevo.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function notify(message) {
  $('#buyer-status').textContent = message;
  $('#buyer-status').hidden = !message;
}

const draftKey = () => 'vapi-buyer-order:' + username;
function setDraft(value) {
  draft = value;
  if (value) sessionStorage.setItem(draftKey(), JSON.stringify(value));
  else sessionStorage.removeItem(draftKey());
}

function selectedItems() {
  return products.filter(item => quantities.get(item.key) > 0).map(item => ({
    brand: item.brand, flavor: item.flavor, quantity: quantities.get(item.key), unitUsd: item.unitUsd,
  }));
}

function renderSummary() {
  const items = draft?.items ?? selectedItems();
  const count = items.reduce((total, item) => total + item.quantity, 0);
  const total = orderTotal({ items });
  $('#summary').dataset.active = String(count > 0);
  $('#count').textContent = count + (count === 1 ? ' unidad' : ' unidades');
  $('#total').textContent = usd(total);
  $('#total-pesos').textContent = approx(total);
  $('#checkout').disabled = busy || count === 0;
  $('#checkout').textContent = busy ? 'Guardando pedido…' : draft ? 'Confirmar pedido' : 'Terminar compra';
  $('#logout').disabled = busy;
  for (const row of $('#items').querySelectorAll('[data-product]')) {
    const product = products.find(item => item.key === row.dataset.product);
    const quantity = quantities.get(product.key) ?? 0;
    row.querySelector('input').disabled = busy || Boolean(draft);
    row.querySelector('[data-step="-1"]').disabled = busy || Boolean(draft) || quantity === 0;
    row.querySelector('[data-step="1"]').disabled = busy || Boolean(draft) || quantity >= product.quantity;
  }
}

function renderProducts() {
  const search = nameKey($('#catalog-search').value);
  const filtered = products.filter(item => nameKey(item.brand + ' ' + (item.flavor || 'Sin sabor')).includes(search));
  $('#items').innerHTML = filtered.length ? filtered.map(item => {
    const title = escape(label(item));
    return `<li data-product="${escape(item.key)}">
      <div><strong>${escape(item.brand)}</strong><span>${escape(item.flavor || 'Sin sabor')}</span>
        <span class="field-note">${item.quantity} disponibles</span></div>
      <div class="product-price">${item.listUnitUsd > item.unitUsd ? '<del class="field-note">' + usd(item.listUnitUsd) + '</del>' : ''}
        <strong>${usd(item.unitUsd)}</strong><span class="field-note">${approx(item.unitUsd)}</span></div>
      <div class="stepper">
        <button type="button" data-step="-1" aria-label="Quitar una unidad de ${title}">−</button>
        <input type="number" min="0" max="${item.quantity}" step="1" inputmode="numeric"
          aria-label="Cantidad de ${title}" value="${quantities.get(item.key) ?? 0}">
        <button type="button" data-step="1" aria-label="Agregar una unidad de ${title}">+</button>
      </div></li>`;
  }).join('') : '<li class="catalog-empty">' + (search ? 'No encontramos productos con esa búsqueda.' : 'No hay stock disponible por el momento.') + '</li>';
  renderSummary();
}

function whatsapp(order) {
  const lines = order.items.map(item => '• ' + label(item) + ' × ' + item.quantity + ' — ' + usd(item.unitUsd * item.quantity));
  const total = orderTotal(order);
  const text = ['Hola, soy ' + order.customer + '. Armé el pedido Vapi #' + order.id.slice(0, 8) + ':',
    ...lines, ...(order.discountBps ? ['Incluye ' + discountText(order.discountBps) + '.'] : []),
    'Total: ' + usd(total) + ' (' + approx(total) + ' UYU).', 'Quedo a la espera de confirmación.'].join('\n');
  return 'https://wa.me/59898055463?text=' + encodeURIComponent(text);
}

function renderPending(orders) {
  $('#pending-section').hidden = !orders.length;
  $('#pending-orders').innerHTML = [...orders].reverse().map(order => `<li>
    <div><strong>Pedido #${escape(order.id.slice(0, 8))}</strong><span class="field-note">${usd(orderTotal(order))}</span></div>
    <a class="button secondary button-link" href="${escape(whatsapp(order))}" target="_blank" rel="noopener">Abrir WhatsApp</a></li>`).join('');
}

function acceptCatalog(data) {
  products = data.products;
  const offered = new Map(products.map(item => [item.key, item.quantity]));
  for (const [key, quantity] of quantities) quantities.set(key, Math.min(quantity, offered.get(key) ?? 0));
  $('#buyer-name').textContent = data.name;
  $('#buyer-discount').hidden = !data.discountBps;
  $('#buyer-discount').textContent = data.discountBps ? 'Precios con ' + discountText(data.discountBps) + ' incluido.' : '';
  renderProducts();
  renderPending(data.orders);
}

async function confirmOrder(id) {
  for (let attempt = 0; attempt < 22; attempt++) {
    const { order } = await request('orders/' + id);
    if (order) return order;
    await wait(2600);
  }
  return null;
}

$('#buyer-login').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  button.disabled = true;
  $('#login-status').textContent = '';
  try {
    username = usernameOf(form.elements.username.value);
    const bytes = new TextEncoder().encode(username + ':' + form.elements.password.value);
    auth = btoa(String.fromCharCode(...bytes));
    const data = await request('catalog');
    draft = JSON.parse(sessionStorage.getItem(draftKey()) || 'null');
    form.elements.password.value = '';
    $('#login').hidden = true;
    $('#catalog').hidden = false;
    $('#logout').hidden = false;
    acceptCatalog(data);
  } catch (error) {
    auth = undefined;
    $('#login-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$('#logout').addEventListener('click', () => {
  auth = undefined;
  draft = undefined;
  quantities.clear();
  products = [];
  $('#catalog-search').value = '';
  $('#login').hidden = false;
  $('#catalog').hidden = true;
  $('#logout').hidden = true;
  notify('');
});

$('#catalog-search').addEventListener('input', renderProducts);

function updateQuantity(row, value) {
  const product = products.find(item => item.key === row.dataset.product);
  const quantity = Math.max(0, Math.min(product.quantity, Math.trunc(Number(value) || 0)));
  quantities.set(product.key, quantity);
  const input = row.querySelector('input');
  if (input.value !== '' || value !== '') input.value = quantity;
  renderSummary();
}

$('#items').addEventListener('input', event => {
  if (event.target.matches('input')) updateQuantity(event.target.closest('[data-product]'), event.target.value);
});
$('#items').addEventListener('click', event => {
  const button = event.target.closest('[data-step]');
  if (!button) return;
  const row = button.closest('[data-product]');
  updateQuantity(row, (quantities.get(row.dataset.product) ?? 0) + Number(button.dataset.step));
});

$('#checkout').addEventListener('click', async () => {
  if (busy) return;
  if (!draft) {
    const items = selectedItems();
    if (!items.length) return;
    setDraft({ id: crypto.randomUUID(), items });
  }
  busy = true;
  notify('Estamos registrando el pedido antes de abrir WhatsApp.');
  renderSummary();
  try {
    const result = await request('orders', draft);
    const order = result.order ?? await confirmOrder(draft.id);
    if (!order) {
      notify('Todavía no pudimos confirmar el pedido. Probá «Confirmar pedido» para consultar el mismo registro.');
      return;
    }
    setDraft(null);
    quantities.clear();
    renderProducts();
    renderPending([order]);
    notify('Pedido registrado. Queda pendiente de aceptación.');
    window.location.href = whatsapp(order);
  } catch (error) {
    if (error.status === 409) {
      setDraft(null);
      try { acceptCatalog(await request('catalog')); } catch { /* Keep the original error visible. */ }
    }
    notify(error.message);
  } finally {
    busy = false;
    renderSummary();
  }
});
