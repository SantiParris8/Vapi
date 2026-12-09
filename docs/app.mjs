import {
  applyOperation, costOfSales, empty, hasOperation, nameKey, purchaseTotal, readLedger, saleTotal, stockOf, uniqueNames,
  orderTotal, pricedStock, stockKey, suggestionLabels, suggestionOptions, usdRate, usernameOf,
} from './model.mjs?v=instant1';
import { connectGitHub } from './github.mjs';
import { connectRelay } from './relay.mjs?v=instant1';
import { buyerHash, randomSalt } from './buyer-credentials.mjs';

const $ = selector => document.querySelector(selector);
const views = { stock: 'Stock', compras: 'Compras', ventas: 'Ventas', pedidos: 'Pedidos', ingresos: 'Ingresos' };
const get = key => localStorage.getItem('vapi:' + key);
const set = (key, value) => localStorage.setItem('vapi:' + key, value);
const remove = key => localStorage.removeItem('vapi:' + key);
const localLedger = () => get('local') ? readLedger(JSON.parse(get('local'))) : empty();
const pendingPrefix = repo => 'pending:' + repo.toLowerCase() + ':';
function pendingChanges(repo) {
  const prefix = 'vapi:' + pendingPrefix(repo);
  return Object.keys(localStorage).filter(key => key.startsWith(prefix))
    .map(key => ({ key: key.slice(5), entry: JSON.parse(localStorage.getItem(key)) }))
    .filter(item => item.entry)
    .sort((a, b) => (a.entry.queuedAt ?? 0) - (b.entry.queuedAt ?? 0) || a.key.localeCompare(b.key));
}
const servedOnPages = location.hostname.endsWith('.github.io');
const sharedKey = location.hostname === 'santiparris8.github.io' && /^\/vapi(?:\/|$)/i.test(location.pathname);
const defaultRepo = servedOnPages
  ? location.hostname.split('.')[0] + '/' + (location.pathname.split('/')[1] || 'Vapi') + '-datos' : '';
let preferredRepo = get('repo') || defaultRepo;
let mode = preferredRepo ? 'waiting' : 'local';
let ledger = mode === 'local' ? localLedger() : empty();
let remote;
let remoteLedger;
let syncing = false;
let syncMessage = '';
let syncTimer;
let kind;
let editing;
let deletion;
let orderEditing;
let toastTimer;
let lastVersionCheck = 0;
const selectedOrders = new Set();

const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const currency = new Intl.NumberFormat('es-UY', { style: 'currency', currency: 'UYU' });
const dollars = new Intl.NumberFormat('es-UY', { style: 'currency', currency: 'USD', currencyDisplay: 'code' });
const percent = new Intl.NumberFormat('es-UY', { style: 'percent', maximumFractionDigits: 2 });
const monthFormat = new Intl.DateTimeFormat('es-UY', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const money = cents => currency.format(cents / 100);
const usd = cents => dollars.format(cents / 100);
const integer = number => number.toLocaleString('es-UY');
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Montevideo' }).format(new Date());
const displayDate = value => value.split('-').reverse().join('/');
const sum = (items, getValue) => items.reduce((total, item) => total + getValue(item), 0);
const units = record => sum(record.items, item => item.quantity);
const inDateOrder = records => [...records].reverse().sort((a, b) => b.date.localeCompare(a.date));
const flavorOf = item => item.flavor || 'Sin sabor';
const detail = value => '<span class="detail">' + escape(value) + '</span>';
const metric = (label, value, icon, negative = false) => `<article class="metric"><div class="metric-label">${label}
  <span aria-hidden="true" class="metric-mark">${icon}</span></div>
  <strong${negative ? ' class="negative"' : ''}>${value}</strong></article>`;
const emptyState = (title, message, action = '') => `<div class="empty"><span class="empty-icon" aria-hidden="true">▣</span>
  <strong>${title}</strong><p>${message}</p>${action}</div>`;
const buyButton = '<button class="button primary" type="button" data-start="purchase">＋ Registrar compra</button>';
const githubButton = '<button class="button secondary" type="button" data-connect>'
  + (sharedKey ? '🔑 Desbloquear' : 'Conectar con GitHub') + '</button>';
const table = (headers, rows) => `<div class="table-wrap"><table><thead><tr>${headers.map(header =>
  '<th scope="col"' + (header.startsWith('#') ? ' class="numeric"' : '') + '>' + header.replace(/^#/, '') + '</th>').join('')}
  </tr></thead><tbody>${rows.map(row => '<tr>' + row.map((cell, index) =>
    '<td' + (headers[index].startsWith('#') ? ' class="numeric"' : '') + '>' + cell + '</td>').join('') + '</tr>').join('')}
  </tbody></table></div>`;
const recordActions = (type, id) => `<div class="record-actions">
  <button type="button" class="button secondary" data-edit="${type}" data-id="${escape(id)}">Editar</button>
  <button type="button" class="button danger-outline" data-delete="${type}" data-id="${escape(id)}">Eliminar</button>
  </div>`;
const recordFor = (type, id) => (type === 'purchase' ? ledger.purchases : ledger.sales).find(item => item.id === id);

function renderStock() {
  const stock = pricedStock(ledger);
  const hasUnits = stock.filter(item => item.quantity > 0);
  $('#stock-metrics').innerHTML = [
    metric('Unidades disponibles', integer(sum(stock, item => item.quantity)), '▣'),
    metric('Marcas con stock', uniqueNames(hasUnits.map(item => item.brand)).length, '◇'),
    metric('Variantes con stock', hasUnits.length, '≡'),
  ].join('');
  const search = nameKey($('#stock-search').value);
  const filter = $('#stock-filter').value;
  const results = stock.filter(item => nameKey(item.brand + ' ' + flavorOf(item)).includes(search)
    && (filter === 'all' || (filter === 'available' ? item.quantity > 0 : item.quantity === 0)));
  let content;
  if (mode === 'waiting') content = sharedKey
    ? emptyState('Vapi está bloqueado', 'Ingresá la llave para abrir tus registros compartidos.', githubButton)
    : emptyState('Conectá tus registros', 'Ingresá tu token para consultar el stock compartido.', githubButton);
  else if (!stock.length) content = emptyState('Todavía no hay stock', 'Registrá una compra para empezar a cargar unidades.', buyButton);
  else if (!results.length) content = emptyState('Sin resultados', 'Probá con otra marca, sabor o filtro.');
  else content = table(['Marca', 'Sabor', '#Unidades', 'Estado', 'Precio de venta'], results.map(item => [
    '<strong>' + escape(item.brand) + '</strong>', escape(flavorOf(item)), integer(item.quantity),
    item.quantity ? '<span class="tag">Disponible</span>' : '<span class="tag out">Agotado</span>',
    (item.unitUsd ? '<strong>' + usd(item.unitUsd) + '</strong>' + detail('≈ ' + money(item.unitUsd * usdRate))
      + (item.estimated ? detail('Estimado · costo × 2') : '') : detail('Sin precio'))
      + '<div class="stock-price"><button class="button secondary" type="button" data-price="'
      + escape(item.key) + '">Editar precio</button></div>',
  ]));
  $('#stock-table').innerHTML = content;
}

function renderOrders() {
  const filter = $('#order-filter').value;
  const orders = inDateOrder(ledger.orders ?? []).filter(order => filter === 'all' || order.status === filter);
  const shown = new Set(orders.map(order => order.id));
  for (const id of selectedOrders) if (!shown.has(id)) selectedOrders.delete(id);
  renderOrderSelection();
  const status = { pending: 'Pendiente', accepted: 'Aceptado', rejected: 'Rechazado' };
  $('#order-list').innerHTML = orders.length ? '<div class="order-list">' + orders.map(order => `<article class="order-card">
    <div class="order-heading"><label class="order-select">
      <input type="checkbox" data-select-order="${escape(order.id)}" ${selectedOrders.has(order.id) ? 'checked' : ''}
        aria-label="Seleccionar pedido de ${escape(order.customer)} #${escape(order.id.slice(0, 8))}">
      <span><strong>${escape(order.customer)}</strong>${detail(displayDate(order.date) + ' · #' + order.id.slice(0, 8))}</span></label>
      <span class="tag ${order.status === 'rejected' ? 'out' : ''}">${status[order.status]}</span></div>
    <ul>${order.items.map(item => '<li>' + escape(item.brand + ' · ' + flavorOf(item)) + ' × ' + integer(item.quantity)
      + ' · ' + usd(item.unitUsd) + ' c/u</li>').join('')}</ul>
    <div class="order-heading"><div><strong>${usd(orderTotal(order))}</strong>
      ${order.discountBps ? detail(percent.format(order.discountBps / 10000) + ' de descuento incluido') : ''}
      ${detail('≈ ' + money(orderTotal(order) * usdRate))}</div>
    ${order.status === 'pending' ? `<div class="actions">
      <button class="button primary" type="button" data-order-action="accept" data-id="${escape(order.id)}">Aceptar</button>
      <button class="button danger-outline" type="button" data-order-action="reject" data-id="${escape(order.id)}">Rechazar</button>
    </div>` : ''}</div></article>`).join('') + '</div>'
    : emptyState('Sin pedidos en esta vista', 'Los pedidos de tus compradores aparecerán acá.', mode === 'waiting' ? githubButton : '');
  const buyers = ledger.buyers ?? [];
  $('#buyer-list').innerHTML = buyers.length ? '<div class="order-list">' + buyers.map(buyer => `<div class="order-card order-heading">
    <div><strong>${escape(buyer.name)}</strong>
      ${detail(buyer.username + ' · ' + percent.format((buyer.discountBps ?? 0) / 10000) + ' de descuento')}</div>
    <button class="button secondary" type="button" data-buyer="${escape(buyer.username)}">Editar acceso</button>
    </div>`).join('') + '</div>' : emptyState('Sin compradores', 'Creá un usuario y una contraseña para compartir el portal.');
}

function renderOrderSelection() {
  const button = $('#delete-orders');
  button.hidden = selectedOrders.size === 0;
  button.textContent = selectedOrders.size === 1 ? 'Eliminar pedido' : 'Eliminar ' + selectedOrders.size + ' pedidos';
}

function renderHistory() {
  const purchaseRows = inDateOrder(ledger.purchases).map(record => [
    displayDate(record.date),
    '<strong>' + escape(record.brand) + '</strong>' + (record.supplier ? detail(record.supplier) : '')
      + recordActions('purchase', record.id),
    record.items.map(item => detail(flavorOf(item) + ' × ' + item.quantity)).join(''),
    '<strong>' + money(purchaseTotal(record) / record.quantity) + '</strong>' + detail('Base: ' + money(record.unitCost)),
    money(record.shipping) + record.costs.map(cost => detail(cost.name + ' · ' + money(cost.amount))).join(''),
    '<strong>' + money(purchaseTotal(record)) + '</strong>',
  ]);
  $('#purchase-table').innerHTML = purchaseRows.length
    ? table(['Fecha', 'Marca', 'Unidades por sabor', '#Costo unitario final', '#Envío y otros', '#Costo total'], purchaseRows)
    : emptyState('Todavía no hay compras', 'Las entradas de stock aparecen acá.', mode === 'waiting' ? githubButton : buyButton);
  const saleRows = inDateOrder(ledger.sales).map(record => [
    displayDate(record.date),
    '<strong>' + escape(record.customer) + '</strong>' + (record.seller ? detail('Vendedor: ' + record.seller) : '')
      + recordActions('sale', record.id),
    record.items.map(item => detail(item.brand + ' · ' + flavorOf(item) + ' × ' + item.quantity + ' · ' + money(item.unitPrice) + ' c/u')).join(''),
    escape(record.payment), '<strong>' + money(saleTotal(record)) + '</strong>',
  ]);
  $('#sale-table').innerHTML = saleRows.length ? table(['Fecha', 'Cliente', 'Productos', 'Método de pago', '#Total'], saleRows)
    : emptyState('Todavía no hay ventas', 'Las ventas registradas aparecen acá.', mode === 'waiting' ? githubButton :
      '<button class="button primary" type="button" data-start="sale">＋ Registrar venta</button>');
}

function reportRange() {
  const period = $('#report-period').value;
  const current = today();
  const monthValue = $('#report-month').value;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(monthValue) ? monthValue : current.slice(0, 7);
  const yearControl = $('#report-year');
  const selectedYear = yearControl.value || current.slice(0, 4);
  const years = [...new Set([current.slice(0, 4), ...ledger.sales.map(sale => sale.date.slice(0, 4))])].sort().reverse();
  yearControl.replaceChildren(...years.map(year => new Option(year, year)));
  yearControl.value = years.includes(selectedYear) ? selectedYear : years[0];
  $('#report-month-field').hidden = period !== 'month';
  $('#report-year-field').hidden = period !== 'year';

  const format = value => monthFormat.format(new Date(value + '-01T00:00:00Z'));
  if (period === 'year') {
    const year = yearControl.value;
    return { start: year + '-01', end: year + '-12', label: year };
  }
  if (period === 'last-three') {
    const end = current.slice(0, 7);
    const first = new Date(end + '-01T00:00:00Z');
    first.setUTCMonth(first.getUTCMonth() - 2);
    const start = first.toISOString().slice(0, 7);
    return { start, end, label: format(start) + ' a ' + format(end) };
  }
  return { start: month, end: month, label: format(month) };
}

function renderReport() {
  const { start, end, label } = reportRange();
  $('#report-range').textContent = label;
  const sales = ledger.sales.filter(sale => sale.date.slice(0, 7) >= start && sale.date.slice(0, 7) <= end);
  const costs = costOfSales(ledger);
  const knownCosts = sales.every(sale => costs.get(sale.id) != null);
  const soldCost = sum(sales, sale => costs.get(sale.id) ?? 0);
  const revenue = sum(sales, saleTotal);
  const profit = revenue - soldCost;
  const totals = new Map();
  for (const sale of sales) {
    const key = nameKey(sale.payment);
    const item = totals.get(key) ?? { payment: sale.payment, count: 0, total: 0 };
    item.count++;
    item.total += saleTotal(sale);
    totals.set(key, item);
  }
  $('#report-metrics').innerHTML = [
    metric('Ingresos', money(revenue), '↗'),
    metric('Costo de lo vendido', knownCosts ? money(soldCost) : '—', '▣'),
    metric('Ganancia bruta', knownCosts ? money(profit) : '—', '$', knownCosts && profit < 0),
  ].join('');
  const totalUnits = sum(sales, units);
  $('#report-volume').textContent = integer(sales.length) + (sales.length === 1 ? ' venta' : ' ventas') + ' · '
    + integer(totalUnits) + (totalUnits === 1 ? ' unidad' : ' unidades');
  $('#report-table').innerHTML = sales.length ? table(['Método de pago', '#Ventas', '#Ingresos'],
    [...totals.values()].sort((a, b) => b.total - a.total).map(item =>
      [escape(item.payment), integer(item.count), money(item.total)]))
    : emptyState('Sin ventas en este período', 'Elegí otro período para consultar sus ingresos.', mode === 'waiting' ? githubButton : '');
}

function renderConnection() {
  $('#connection').dataset.connected = String(mode === 'github');
  $('#connection-label').textContent = {
    github: sharedKey ? 'Desbloqueado' : 'GitHub conectado',
    waiting: sharedKey ? 'Desbloquear' : 'Conectar GitHub',
    local: 'Modo local',
  }[mode];
  const banner = $('#sync-banner');
  const pending = remote ? pendingChanges(remote.repo).length : 0;
  banner.hidden = !pending;
  if (!pending) return;
  const label = pending === 1 ? '1 cambio pendiente' : integer(pending) + ' cambios pendientes';
  const message = syncing ? 'Guardando en GitHub…' : syncMessage || 'Esperando sincronización.';
  $('#sync-status').textContent = label + ' · ' + message;
  $('#retry').hidden = syncing;
}

function render() {
  renderStock();
  renderHistory();
  renderOrders();
  renderReport();
  renderConnection();
  if ($('#suggestion-manager').open) renderSuggestions();
}

function navigate() {
  const selected = location.hash.slice(1);
  const view = Object.hasOwn(views, selected) ? selected : 'stock';
  for (const id of Object.keys(views)) {
    $('#view-' + id).hidden = id !== view;
    $('nav [data-view="' + id + '"]').setAttribute('aria-current', id === view ? 'page' : 'false');
  }
  $('#breadcrumb').textContent = views[view];
  if (view === 'pedidos') void refreshRemote();
  void checkVersion();
}

async function checkVersion() {
  const banner = $('#update-banner');
  if (!servedOnPages || document.hidden || !banner.hidden || Date.now() - lastVersionCheck < 60000) return;
  lastVersionCheck = Date.now();
  const home = new URL('./', import.meta.url);
  try {
    const latest = new URL(home);
    latest.searchParams.set('release-check', String(lastVersionCheck));
    const response = await fetch(latest, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) return;
    const html = new DOMParser().parseFromString(await response.text(), 'text/html');
    const entry = html.querySelector('script[data-vapi-entry]')?.getAttribute('src');
    if (!entry || new URL(entry, home).href === import.meta.url) return;
    home.searchParams.set('actualizar', String(lastVersionCheck));
    home.hash = location.hash;
    $('#update-app').href = home.href;
    banner.hidden = false;
  } catch {
    // Keep working when the deployment check cannot reach GitHub Pages.
  }
}

$('#update-app').addEventListener('click', event => {
  const destination = new URL(event.currentTarget.href);
  destination.hash = location.hash;
  event.currentTarget.href = destination.href;
});

const input = (label, name, attributes) => `<label>${label}<input name="${name}" ${attributes}></label>`;
let suggestionId = 0;
function suggest(label, name, required = false) {
  const id = 'suggest-' + (++suggestionId);
  return `<div class="suggest-field"><label for="${id}">${label}</label><div class="suggest-wrap">
    <input id="${id}" name="${name}" role="combobox" aria-autocomplete="list" aria-expanded="false"
      aria-controls="${id}-options" autocomplete="off" maxlength="100" ${required ? 'required' : ''}>
    <div id="${id}-options" class="suggestions" role="listbox" aria-label="${label}" hidden></div></div></div>`;
}
const quantity = 'type="number" min="1" max="100000" step="1" required';
const amount = 'type="number" min="0" max="1000000" step="0.01" inputmode="decimal"';
const usdInput = 'type="number" min="0.01" max="23809.52" step="0.01" inputmode="decimal"';
const calendar = () => input('Fecha', 'date', 'type="date" required value="' + today() + '"');
const section = (title, add, type, note = '') => `<div class="form-section">
  <div class="section-row"><h2>${title}</h2><button class="button secondary" type="button" data-add="${type}">＋ ${add}</button></div>
  ${note}<div class="dynamic-group" data-group="${type}"></div></div>`;
const purchaseForm = () => `<div class="stack"><div class="form-grid">
  ${calendar()}${input('Cantidad total', 'quantity', quantity)}
  ${suggest('Marca', 'brand', true)}${suggest('Proveedor (opcional)', 'supplier')}
  ${input('Costo unitario ($)', 'unitCost', amount + ' required')}${input('Envío ($)', 'shipping', amount + ' placeholder="0"')}
  ${editing ? '' : input('Precio de venta (USD, opcional)', 'unitUsd', usdInput)}
  </div>${section('Sabores', 'Sabor', 'flavor', '<p class="field-note" id="unassigned" aria-live="polite"></p>')}
  ${section('Otros costos', 'Costo', 'cost')}
  <div class="form-total form-summary">
    <div class="field-note"><span>Envío por unidad</span><strong id="shipping-per-unit"></strong></div>
    <div><span>Costo final por unidad</span><strong id="unit-total"></strong></div>
    <div><span>Costo total</span><strong id="form-total"></strong></div>
  </div></div>`;
const saleForm = () => `<div class="stack"><div class="form-grid">
  ${calendar()}${suggest('Cliente', 'customer', true)}
  ${suggest('Método de pago', 'payment', true)}${suggest('Vendedor (opcional)', 'seller')}
  </div>${section('Productos', 'Producto', 'sale')}
  <div class="form-total"><span>Total de venta</span><strong id="form-total"></strong></div></div>`;

const field = name => $('#editor-body [name="' + name + '"]');
const cents = value => Math.round(Number(value) * 100);
const values = group => [...document.querySelectorAll('[data-group="' + group + '"] .dynamic-row')];
const rowValue = (row, fieldName) => row.querySelector('[name="' + fieldName + '"]').value;

function optionsFor(fieldName) {
  return suggestionOptions(ledger, fieldName, fieldName === 'flavor' ? field('brand').value : '')
    .map(item => item.value);
}

function bindSuggestions(scope) {
  for (const element of scope.querySelectorAll('[role="combobox"]')) {
    const list = element.nextElementSibling;
    let selected = -1;
    let gesture = null;
    function hide() {
      list.hidden = true;
      selected = -1;
      element.setAttribute('aria-expanded', 'false');
      element.removeAttribute('aria-activedescendant');
    }
    function pick(value) {
      element.value = value;
      element.dispatchEvent(new Event('change', { bubbles: true }));
      hide();
    }
    function show() {
      const query = nameKey(element.value);
      const entries = optionsFor(element.name).filter(value => nameKey(value).includes(query)).slice(0, 10);
      selected = -1;
      element.removeAttribute('aria-activedescendant');
      list.replaceChildren(...entries.map((value, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.tabIndex = -1;
        button.id = list.id + '-' + index;
        button.setAttribute('role', 'option');
        button.textContent = value;
        return button;
      }));
      list.hidden = !entries.length;
      element.setAttribute('aria-expanded', String(Boolean(entries.length)));
    }
    function optionAt(target) {
      const option = target?.closest('[role="option"]');
      return !list.hidden && list.contains(option) ? option : null;
    }
    function endGesture(event) {
      if (event.pointerId !== gesture?.pointerId) return;
      const pressed = gesture.option;
      gesture = null;
      const option = event.type === 'pointerup'
        ? optionAt(document.elementFromPoint(event.clientX, event.clientY)) : null;
      if (option === pressed) pick(option.textContent);
      else if (document.activeElement !== element) hide();
    }
    list.addEventListener('pointerdown', event => {
      const option = optionAt(event.target);
      if (!event.isPrimary || event.button !== 0 || !option) return;
      // Keep options mounted through the input blur some touch browsers emit
      // before the finger is lifted. Native scrolling still cancels the tap.
      gesture = { pointerId: event.pointerId, option };
      list.setPointerCapture(event.pointerId);
      event.preventDefault();
    }, true);
    list.addEventListener('pointerup', endGesture);
    list.addEventListener('pointercancel', endGesture);
    list.addEventListener('lostpointercapture', endGesture);
    list.addEventListener('click', event => {
      const option = optionAt(event.target);
      if (option) pick(option.textContent);
    });
    element.addEventListener('focus', show);
    element.addEventListener('input', show);
    element.addEventListener('click', () => { if (list.hidden) show(); });
    element.addEventListener('blur', () => { if (!gesture) hide(); });
    element.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !list.hidden) {
        event.preventDefault();
        hide();
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (list.hidden) show();
        const items = [...list.children];
        if (!items.length) return;
        event.preventDefault();
        selected = event.key === 'ArrowDown' ? Math.min(selected + 1, items.length - 1) : Math.max(0, selected - 1);
        items.forEach((item, index) => item.setAttribute('aria-selected', String(index === selected)));
        element.setAttribute('aria-activedescendant', items[selected].id);
        items[selected].scrollIntoView({ block: 'nearest' });
      }
      if (event.key === 'Enter' && !list.hidden && selected >= 0) {
        event.preventDefault();
        pick(list.children[selected].textContent);
      }
    });
  }
}

function saleStock() {
  const available = editing ? { ...ledger, sales: ledger.sales.filter(sale => sale.id !== editing.id) } : ledger;
  return stockOf(available).filter(item => item.quantity > 0);
}

function addRow(type, focus = true, existing) {
  const group = $('[data-group="' + type + '"]');
  if (group.children.length >= 50) return;
  const row = document.createElement('div');
  row.className = 'dynamic-row' + (type === 'sale' ? ' sale-row' : '');
  const removeButton = '<button type="button" class="remove" aria-label="Quitar fila">×</button>';
  const defaultQuantity = Math.max(1, Number(field('quantity')?.value || 0)
    - sum(values('flavor'), item => Number(rowValue(item, 'flavorQty'))));
  const fields = {
    flavor: () => suggest('Sabor', 'flavor', true) + input('Unidades', 'flavorQty', quantity + ' value="' + defaultQuantity + '"'),
    cost: () => suggest('Concepto', 'cost', true) + input('Importe ($)', 'costAmount', amount + ' required'),
    sale: () => '<label>Marca y sabor<select name="product" required><option value="">Elegir del stock</option>'
      + saleStock().map(item =>
        `<option value="${escape(item.key)}">${escape(item.brand + ' · ' + flavorOf(item))} (${item.quantity})</option>`).join('')
      + '</select></label>' + input('Unidades', 'saleQty', quantity + ' value="1"')
      + input('Precio unit. ($)', 'unitPrice', amount + ' required'),
  };
  row.innerHTML = fields[type]() + removeButton;
  if (existing) {
    const fieldValues = {
      flavor: () => ({ flavor: existing.flavor, flavorQty: existing.quantity }),
      cost: () => ({ cost: existing.name, costAmount: existing.amount / 100 }),
      sale: () => ({
        product: stockKey(existing.brand, existing.flavor), saleQty: existing.quantity, unitPrice: existing.unitPrice / 100,
      }),
    };
    for (const [name, value] of Object.entries(fieldValues[type]())) {
      row.querySelector('[name="' + name + '"]').value = value;
    }
  }
  if (type === 'sale') {
    const product = row.querySelector('[name="product"]');
    product.addEventListener('change', () => {
      const item = pricedStock(ledger).find(entry => entry.key === product.value);
      row.querySelector('[name="unitPrice"]').value = item?.unitUsd ? item.unitUsd * usdRate / 100 : '';
    });
  }
  group.append(row);
  row.querySelector('.remove').addEventListener('click', () => {
    row.remove();
    updateTotals();
    group.parentElement.querySelector('[data-add]').focus();
  });
  bindSuggestions(row);
  if (focus) row.querySelector('input, select').focus();
  updateTotals();
}

function updateTotals() {
  if (kind === 'purchase') {
    const total = Number(field('quantity').value);
    const remaining = total - sum(values('flavor'), row => Number(rowValue(row, 'flavorQty')));
    let note = 'Agregá sabores o dejá la compra sin sabor.';
    if (total && remaining === 0) note = 'Todas las unidades tienen sabor asignado.';
    if (remaining > 0) note = integer(remaining) + ' sin asignar. Se guardarán como «Sin sabor».';
    if (remaining < 0) note = 'Los sabores superan la compra por ' + integer(-remaining) + ' unidades.';
    $('#unassigned').textContent = note;
    const shipping = cents(field('shipping').value);
    const cost = total * cents(field('unitCost').value) + shipping
      + sum(values('cost'), row => cents(rowValue(row, 'costAmount')));
    $('#shipping-per-unit').textContent = total ? money(shipping / total) : '—';
    $('#unit-total').textContent = total ? money(cost / total) : '—';
    $('#form-total').textContent = money(cost);
  } else {
    $('#form-total').textContent = money(sum(values('sale'),
      row => Number(rowValue(row, 'saleQty')) * cents(rowValue(row, 'unitPrice'))));
  }
}

function operationOf() {
  const date = field('date').value;
  const products = kind === 'sale' ? new Map(saleStock().map(item => [item.key, item])) : null;
  const record = kind === 'purchase' ? {
    date, brand: field('brand').value, supplier: field('supplier').value, quantity: Number(field('quantity').value),
    unitCost: cents(field('unitCost').value), shipping: cents(field('shipping').value),
    ...(field('unitUsd')?.value && { unitUsd: cents(field('unitUsd').value) }),
    items: values('flavor').map(row => ({ flavor: rowValue(row, 'flavor'), quantity: Number(rowValue(row, 'flavorQty')) })),
    costs: values('cost').map(row => ({ name: rowValue(row, 'cost'), amount: cents(rowValue(row, 'costAmount')) })),
  } : {
    date, customer: field('customer').value, seller: field('seller').value, payment: field('payment').value,
    items: values('sale').map(row => {
      const product = products.get(rowValue(row, 'product'));
      if (!product) throw new Error('Elegí un producto que esté en stock.');
      return { brand: product.brand, flavor: product.flavor, quantity: Number(rowValue(row, 'saleQty')),
        unitPrice: cents(rowValue(row, 'unitPrice')) };
    }),
  };
  return operation(editing ? kind + '-update' : kind, record, editing);
}

function operation(type, record, original) {
  const mutation = { id: crypto.randomUUID(), kind: type, record };
  if (original) {
    mutation.targetId = original.id;
    mutation.expectedRevision = original.revision ?? 0;
  }
  return mutation;
}

function toast(message) {
  if ($('#suggestion-manager').open) {
    $('#suggestion-status').textContent = message;
    return;
  }
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 6000);
}

function canChange() {
  if (mode === 'waiting') {
    openConnection();
    return false;
  }
  return true;
}

function startEditor(type, record) {
  if (!canChange()) return;
  if (type === 'sale' && !record && !stockOf(ledger).some(item => item.quantity > 0)) {
    toast('Cargá una compra para tener unidades disponibles.');
    return;
  }
  kind = type;
  editing = record;
  $('#editor-title').textContent = (record ? 'Editar ' : 'Registrar ') + (type === 'purchase' ? 'compra' : 'venta');
  $('#record-error').textContent = '';
  $('#editor-body').innerHTML = type === 'purchase' ? purchaseForm() : saleForm();
  bindSuggestions($('#editor-body'));
  if (record) {
    const initial = type === 'purchase'
      ? { date: record.date, brand: record.brand, supplier: record.supplier ?? '', quantity: record.quantity,
          unitCost: record.unitCost / 100, shipping: record.shipping / 100 }
      : { date: record.date, customer: record.customer, seller: record.seller ?? '', payment: record.payment };
    for (const [name, value] of Object.entries(initial)) field(name).value = value;
    if (type === 'purchase') {
      for (const item of record.items.filter(item => item.flavor)) addRow('flavor', false, item);
      for (const cost of record.costs) addRow('cost', false, cost);
    } else {
      for (const item of record.items) addRow('sale', false, item);
    }
  } else if (type === 'sale') addRow('sale', false);
  updateTotals();
  $('#save-record').textContent = record ? 'Guardar cambios' : 'Guardar';
  $('#editor').showModal();
}

function promptDelete(type, record) {
  if (!canChange()) return;
  deletion = operation(type + '-delete', {}, record);
  const purchase = type === 'purchase';
  $('#delete-title').textContent = purchase ? 'Eliminar compra' : 'Eliminar venta';
  $('#delete-description').textContent = (purchase ? record.brand : record.customer) + ' · ' + displayDate(record.date);
  $('#delete-effect').textContent = purchase
    ? 'Se descontarán las unidades de esta compra y se actualizarán los costos.'
    : 'Las unidades volverán al stock y se actualizarán los ingresos.'
      + (record.orderId ? ' El pedido volverá a pendientes.' : '');
  $('#delete-error').textContent = '';
  $('#delete-record').showModal();
}

function renderSuggestions() {
  const type = $('#suggestion-kind').value;
  const brandField = $('#suggestion-brand');
  const previous = brandField.value;
  $('#suggestion-brand-field').hidden = type !== 'flavor';
  if (type === 'flavor') {
    const brands = suggestBrands();
    brandField.replaceChildren(...brands.map(brand => new Option(brand, brand)));
    if (brands.includes(previous)) brandField.value = previous;
  }
  const brand = type === 'flavor' ? brandField.value : '';
  const options = suggestionOptions(ledger, type, brand, true);
  $('#suggestion-items').innerHTML = options.length ? options.map(({ value, hidden }) =>
    `<li><span>${escape(value)}${hidden ? detail('Oculta') : ''}</span>
    <button type="button" class="button secondary" data-suggestion="${hidden ? 'show' : 'hide'}"
      data-value="${escape(value)}" aria-label="${hidden ? 'Mostrar' : 'Ocultar'} ${escape(value)}">${hidden ? 'Mostrar' : 'Ocultar'}</button></li>`).join('')
    : '<li class="field-note">Todavía no hay opciones en esta lista.</li>';
}

function suggestBrands() {
  return uniqueNames([
    ...suggestionOptions(ledger, 'brand', '', true).map(item => item.value),
    ...(ledger.hiddenSuggestions ?? []).filter(item => item.field === 'flavor').map(item => item.brand),
  ]);
}

function openSuggestions() {
  if (mode === 'waiting') {
    openConnection();
    return;
  }
  $('#suggestion-status').textContent = '';
  renderSuggestions();
  $('#suggestion-manager').showModal();
}

function completionMessage(operationKind, destination) {
  const messages = {
    purchase: 'Compra guardada', sale: 'Venta guardada',
    'purchase-update': 'Compra modificada', 'sale-update': 'Venta modificada',
    'purchase-delete': 'Compra eliminada', 'sale-delete': 'Venta eliminada',
    'suggestion-hide': 'Sugerencia oculta', 'suggestion-show': 'Sugerencia visible',
    'stock-price': 'Precio guardado', 'buyer-save': 'Acceso de comprador guardado',
    'order-accept': 'Pedido aceptado', 'order-reject': 'Pedido rechazado', 'orders-delete': 'Eliminación aplicada',
  };
  return messages[operationKind] + ' ' + destination + '.';
}

function orderEditor(type, item) {
  if (!canChange()) return;
  orderEditing = { type, item };
  const name = type === 'price' ? 'Editar precio de venta' : type === 'buyer' ? (item ? 'Editar acceso' : 'Agregar comprador')
    : type === 'delete' ? 'Eliminar pedidos' : type === 'accept' ? 'Aceptar pedido' : 'Rechazar pedido';
  $('#order-editor-title').textContent = name;
  $('#order-editor-error').textContent = '';
  const form = $('#order-editor-form');
  const content = $('#order-editor-body');
  const button = $('#order-editor-submit');
  const destructive = type === 'reject' || type === 'delete';
  button.textContent = type === 'delete' ? 'Confirmar eliminación' : type === 'accept' ? 'Aceptar pedido'
    : type === 'reject' ? 'Rechazar pedido' : 'Guardar';
  button.classList.toggle('danger', destructive);
  button.classList.toggle('primary', !destructive);

  if (type === 'price') {
    content.innerHTML = `<strong>${escape(item.brand + ' · ' + flavorOf(item))}</strong>
      ${input('Precio de venta (USD)', 'unitUsd', usdInput + ' required')}
      <p class="field-note" id="price-preview"></p>`;
    form.elements.unitUsd.value = item.unitUsd ? item.unitUsd / 100 : '';
    const preview = () => { $('#price-preview').textContent = '≈ ' + money(cents(form.elements.unitUsd.value) * usdRate) + ' a $42 por USD'; };
    form.elements.unitUsd.addEventListener('input', preview);
    preview();
  } else if (type === 'buyer') {
    content.innerHTML = `<p>Compartí el usuario y la contraseña con tu comprador.</p>
      ${input('Usuario', 'username', 'required minlength="3" maxlength="40" autocapitalize="none" autocomplete="off" placeholder="comprador123"')}
      ${input('Nombre o empresa (opcional)', 'name', 'maxlength="100"')}
      ${input('Descuento (%)', 'discount', 'type="number" min="0" max="100" step="0.01" inputmode="decimal" value="0"')}
      ${input(item ? 'Nueva contraseña (opcional)' : 'Contraseña', 'password',
    'type="password" minlength="3" maxlength="96" autocomplete="new-password"' + (item ? '' : ' required'))}`;
    if (item) {
      form.elements.username.value = item.username;
      form.elements.username.readOnly = true;
      form.elements.name.value = item.name;
      form.elements.discount.value = (item.discountBps ?? 0) / 100;
    }
  } else if (type === 'delete') {
    const count = item.length;
    content.innerHTML = '<strong>' + (count === 1 ? '1 pedido seleccionado' : integer(count) + ' pedidos seleccionados') + '</strong>'
      + '<p>Los pedidos se eliminarán del historial.</p>'
      + (item.some(order => order.status === 'accepted')
        ? '<p>Se eliminarán las ventas vinculadas. Sus unidades volverán al stock y se actualizarán los ingresos.</p>' : '');
  } else {
    content.innerHTML = `<strong>${escape(item.customer)} · ${usd(orderTotal(item))}</strong>
      <p>${type === 'accept' ? 'Se registrará una venta y se descontarán las unidades.' : 'El pedido quedará rechazado y el stock seguirá disponible.'}</p>
      ${type === 'accept' ? input('Método de pago', 'payment', 'required maxlength="100" list="order-payments" value="Por definir"')
      + '<datalist id="order-payments">' + suggestionOptions(ledger, 'payment')
        .map(option => '<option value="' + escape(option.value) + '"></option>').join('') + '</datalist>' : ''}`;
  }
  $('#order-editor').showModal();
}

function submitChange(mutation) {
  if (mode === 'local') ledger = localLedger();
  else ledger = previewRemote();
  const next = applyOperation(ledger, mutation);
  if (mode === 'local') {
    set('local', JSON.stringify(next));
    ledger = next;
    render();
    toast(completionMessage(mutation.kind, 'en este navegador'));
  } else {
    const queued = pendingChanges(remote.repo);
    const queuedAt = Math.max(Date.now(), ...queued.map(item => (item.entry.queuedAt ?? 0) + 1));
    set(pendingPrefix(remote.repo) + mutation.id, JSON.stringify({ operation: mutation, runId: null, queuedAt }));
    ledger = next;
    render();
    toast(completionMessage(mutation.kind, 'en Vapi') + ' Guardado pendiente.');
    void syncPending();
  }
}

function previewRemote() {
  let preview = remoteLedger;
  for (const { entry } of pendingChanges(remote.repo)) {
    try {
      preview = applyOperation(preview, entry.operation);
    } catch {
      // Dependent changes are checked again against GitHub in queue order.
    }
  }
  return preview;
}

function renderRemote() {
  ledger = previewRemote();
  render();
}

async function drainChanges(connection) {
  remoteLedger = await connection.read();
  while (remote === connection) {
    const first = pendingChanges(connection.repo)[0];
    if (!first) return false;
    const { key, entry } = first;
    const mutation = entry.operation;
    if (!hasOperation(remoteLedger, mutation.id)) {
      if (!entry.runId) {
        try {
          applyOperation(remoteLedger, mutation);
        } catch (error) {
          remove(key);
          renderRemote();
          toast(error.message + ' Se revirtió ese cambio.');
          continue;
        }
        entry.runId = await connection.dispatch(mutation);
        if (get(key)) set(key, JSON.stringify(entry));
        renderConnection();
      }
      const outcome = await connection.confirm(mutation.id, entry.runId);
      if (outcome.ledger) remoteLedger = outcome.ledger;
      if (outcome.result === 'pending') {
        syncMessage = 'GitHub sigue procesando el guardado.';
        return true;
      }
      if (outcome.result === 'failed') {
        remove(key);
        renderRemote();
        toast('GitHub rechazó un cambio. Se revirtió ese cambio y se continuó con la cola.');
        continue;
      }
    }
    remove(key);
    renderRemote();
    toast(completionMessage(mutation.kind, 'en GitHub'));
  }
  return false;
}

async function syncPending() {
  if (syncing || !remote || !pendingChanges(remote.repo).length) return;
  const connection = remote;
  clearTimeout(syncTimer);
  syncing = true;
  syncMessage = '';
  renderConnection();
  let retry = false;
  try {
    retry = navigator.locks
      ? await navigator.locks.request(pendingPrefix(connection.repo), { ifAvailable: true },
        lock => lock ? drainChanges(connection) : true)
      : await drainChanges(connection);
  } catch (error) {
    syncMessage = error.message;
    retry = true;
  } finally {
    syncing = false;
    if (remote === connection) {
      renderRemote();
      if (retry && pendingChanges(connection.repo).length) syncTimer = setTimeout(() => {
        if (remote === connection) void syncPending();
      }, 9000);
    }
  }
}

function openConnection() {
  const form = $('#connection-form');
  const showLock = sharedKey && mode === 'github';
  form.elements.repo.value = remote?.repo || preferredRepo;
  form.elements.token.value = '';
  form.elements.pin.value = '';
  form.elements.pin.disabled = !sharedKey || showLock;
  $('#github-fields').hidden = $('#github-fields').disabled = sharedKey;
  $('#pin-field').hidden = !sharedKey || showLock;
  $('#lock').hidden = !showLock;
  $('#lock').disabled = syncing;
  $('#connect-submit').hidden = showLock;
  $('#connect-submit').textContent = sharedKey ? 'Desbloquear' : 'Conectar';
  $('#connection-active').hidden = !showLock;
  $('#settings-title').textContent = showLock ? 'Vapi desbloqueado' : sharedKey ? 'Desbloquear Vapi' : 'Conexión con GitHub';
  $('#connection-error').textContent = '';
  $('#disconnect').hidden = mode === 'local';
  $('#disconnect').disabled = syncing;
  $('#settings').showModal();
  if (sharedKey && !showLock) form.elements.pin.focus();
}

$('#connection-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (syncing || (sharedKey && mode === 'github')) return;
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  button.disabled = $('#disconnect').disabled = true;
  $('#connection-error').textContent = '';
  try {
    const connection = sharedKey ? connectRelay(form.elements.pin.value)
      : await connectGitHub(form.elements.repo.value, form.elements.token.value.trim());
    const data = await connection.read();
    set('repo', connection.repo);
    preferredRepo = connection.repo;
    remote = connection;
    remoteLedger = data;
    mode = 'github';
    form.elements.token.value = '';
    form.elements.pin.value = '';
    $('#settings').close();
    renderRemote();
    if (pendingChanges(remote.repo).length) void syncPending();
    else toast('Registros de GitHub cargados.');
  } catch (error) {
    $('#connection-error').textContent = error.message;
  } finally {
    button.disabled = $('#disconnect').disabled = false;
  }
});

$('#lock').addEventListener('click', () => {
  if (syncing) return;
  clearTimeout(syncTimer);
  remote = undefined;
  remoteLedger = undefined;
  ledger = empty();
  mode = 'waiting';
  $('#settings').close();
  render();
});

$('#disconnect').addEventListener('click', () => {
  if (syncing) return;
  clearTimeout(syncTimer);
  remote = undefined;
  remoteLedger = undefined;
  ledger = localLedger();
  mode = 'local';
  $('#settings').close();
  render();
});

$('#record-form').addEventListener('submit', event => {
  event.preventDefault();
  $('#record-error').textContent = '';
  try {
    submitChange(operationOf());
    $('#editor').close();
    location.hash = kind === 'purchase' ? 'compras' : 'ventas';
  } catch (error) {
    $('#record-error').textContent = error.message;
  }
});

$('#delete-form').addEventListener('submit', event => {
  event.preventDefault();
  $('#delete-error').textContent = '';
  try {
    submitChange(deletion);
    $('#delete-record').close();
  } catch (error) {
    $('#delete-error').textContent = error.message;
  }
});

$('#suggestion-kind').replaceChildren(...Object.entries(suggestionLabels).map(([value, label]) => new Option(label, value)));
$('#suggestion-kind').addEventListener('change', renderSuggestions);
$('#suggestion-brand').addEventListener('change', renderSuggestions);
$('#manage-suggestions').addEventListener('click', openSuggestions);
$('#suggestion-items').addEventListener('click', event => {
  const button = event.target.closest('[data-suggestion]');
  if (!button || !canChange()) return;
  const field = $('#suggestion-kind').value;
  const brand = field === 'flavor' ? $('#suggestion-brand').value : '';
  try {
    submitChange(operation('suggestion-' + button.dataset.suggestion, { field, brand, value: button.dataset.value }));
  } catch (error) {
    toast(error.message);
  }
});

$('#add-buyer').addEventListener('click', () => orderEditor('buyer'));
$('#order-filter').addEventListener('change', () => {
  selectedOrders.clear();
  renderOrders();
});
$('#order-list').addEventListener('change', event => {
  const control = event.target.closest('[data-select-order]');
  if (!control) return;
  if (control.checked) {
    if (selectedOrders.size >= 50) {
      control.checked = false;
      toast('Podés seleccionar hasta 50 pedidos por vez.');
      return;
    }
    selectedOrders.add(control.dataset.selectOrder);
  } else selectedOrders.delete(control.dataset.selectOrder);
  renderOrderSelection();
});
$('#delete-orders').addEventListener('click', () => {
  const orders = (ledger.orders ?? []).filter(order => selectedOrders.has(order.id));
  if (orders.length) orderEditor('delete', orders);
});
$('#refresh-orders').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    if (mode === 'waiting') openConnection();
    else if (remote) {
      if (await refreshRemote()) toast('Pedidos actualizados.');
    } else {
      ledger = localLedger();
      render();
    }
  } finally {
    button.disabled = false;
  }
});
$('#order-editor-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = $('#order-editor-submit');
  if (button.disabled) return;
  button.disabled = true;
  $('#order-editor-error').textContent = '';
  const current = orderEditing;
  try {
    const { type, item } = current;
    let mutation;
    if (type === 'buyer') {
      const username = usernameOf(form.elements.username.value);
      const name = form.elements.name.value;
      const password = form.elements.password.value;
      const discountBps = cents(form.elements.discount.value);
      const salt = password ? randomSalt() : undefined;
      const passwordHash = password ? await buyerHash(password, salt) : undefined;
      mutation = operation('buyer-save', {
        username, name, discountBps, salt, passwordHash, update: Boolean(item),
      });
    } else if (type === 'price') {
      mutation = operation('stock-price', { brand: item.brand, flavor: item.flavor, unitUsd: cents(form.elements.unitUsd.value) });
    } else if (type === 'delete') {
      mutation = operation('orders-delete', {
        orders: item.map(({ id, status, saleId }) => ({ id, status, saleId })),
      });
    } else {
      mutation = operation('order-' + type, {
        orderId: item.id, date: today(), payment: form.elements.payment?.value,
      });
    }
    if ($('#order-editor').open && orderEditing === current) {
      submitChange(mutation);
      $('#order-editor').close();
    }
  } catch (error) {
    $('#order-editor-error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$('#editor-body').addEventListener('input', updateTotals);
$('#editor-body').addEventListener('change', updateTotals);
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.start) startEditor(button.dataset.start);
  if (button.dataset.add) addRow(button.dataset.add);
  if (button.dataset.price) {
    const item = pricedStock(ledger).find(entry => entry.key === button.dataset.price);
    if (item) orderEditor('price', item);
  }
  if (button.dataset.buyer) {
    const buyer = ledger.buyers?.find(item => item.username === button.dataset.buyer);
    if (buyer) orderEditor('buyer', buyer);
  }
  if (button.dataset.orderAction) {
    const order = ledger.orders?.find(item => item.id === button.dataset.id);
    if (order) orderEditor(button.dataset.orderAction, order);
  }
  if (button.dataset.edit || button.dataset.delete) {
    const type = button.dataset.edit || button.dataset.delete;
    const record = recordFor(type, button.dataset.id);
    if (record && button.dataset.edit) startEditor(type, record);
    if (record && button.dataset.delete) promptDelete(type, record);
  }
  if (button.matches('[data-connect], #connection')) openConnection();
  if (button.matches('#retry')) void syncPending();
  if (button.matches('.close')) button.closest('dialog').close();
});
$('#new-purchase').addEventListener('click', () => startEditor('purchase'));
$('#new-sale').addEventListener('click', () => startEditor('sale'));
$('#stock-search').addEventListener('input', renderStock);
$('#stock-filter').addEventListener('change', renderStock);
for (const selector of ['#report-period', '#report-month', '#report-year']) {
  $(selector).addEventListener('change', renderReport);
}
$('#report-month').value = today().slice(0, 7);
window.addEventListener('hashchange', navigate);
window.addEventListener('storage', event => {
  if (mode === 'local' && event.key === 'vapi:local') {
    ledger = localLedger();
    render();
  }
  if (remote && event.key?.startsWith('vapi:' + pendingPrefix(remote.repo))) {
    if (event.newValue) {
      renderRemote();
      void syncPending();
    } else {
      renderConnection();
      if (!syncing) void refreshRemote({ duringDialog: true });
    }
  }
});
async function refreshRemote({ duringDialog = false } = {}) {
  if (document.hidden || !remote || syncing || (!duringDialog && document.querySelector('dialog[open]'))) return false;
  const connection = remote;
  const previous = remoteLedger;
  try {
    const data = await connection.read();
    if (remote === connection && !syncing && remoteLedger === previous) {
      remoteLedger = data;
      renderRemote();
      return true;
    }
  } catch (error) {
    toast(error.message);
  }
  return false;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  void checkVersion();
  if (remote && pendingChanges(remote.repo).length) void syncPending();
  else void refreshRemote();
});
window.addEventListener('online', () => { void syncPending(); });
window.addEventListener('pageshow', event => { if (event.persisted) void checkVersion(); });
navigate();
render();
