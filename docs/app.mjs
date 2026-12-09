import {
  applyOperation, costOfSales, empty, hasOperation, nameKey, purchaseTotal, readLedger, saleTotal, stockOf, uniqueNames,
} from './model.mjs';
import { connectGitHub } from './github.mjs';
import { connectRelay } from './relay.mjs';

const $ = selector => document.querySelector(selector);
const views = { stock: 'Stock', compras: 'Compras', ventas: 'Ventas', ingresos: 'Ingresos' };
const get = key => localStorage.getItem('vapi:' + key);
const set = (key, value) => localStorage.setItem('vapi:' + key, value);
const remove = key => localStorage.removeItem('vapi:' + key);
const localLedger = () => get('local') ? readLedger(JSON.parse(get('local'))) : empty();
const pendingPrefix = repo => 'pending:' + repo.toLowerCase() + ':';
const pendingKey = repo => Object.keys(localStorage)
  .find(key => key.startsWith('vapi:' + pendingPrefix(repo)))?.slice(5);
const servedOnPages = location.hostname.endsWith('.github.io');
const sharedKey = location.hostname === 'santiparris8.github.io' && /^\/vapi(?:\/|$)/i.test(location.pathname);
const defaultRepo = servedOnPages
  ? location.hostname.split('.')[0] + '/' + (location.pathname.split('/')[1] || 'Vapi') + '-datos' : '';
let preferredRepo = get('repo') || defaultRepo;
let mode = preferredRepo ? 'waiting' : 'local';
let ledger = mode === 'local' ? localLedger() : empty();
let remote;
let syncing = false;
let kind;
let toastTimer;

const escape = value => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const currency = new Intl.NumberFormat('es-UY', { style: 'currency', currency: 'UYU' });
const monthFormat = new Intl.DateTimeFormat('es-UY', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const money = cents => currency.format(cents / 100);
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

function renderStock() {
  const stock = stockOf(ledger);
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
  else content = table(['Marca', 'Sabor', '#Unidades', 'Estado'], results.map(item => [
    '<strong>' + escape(item.brand) + '</strong>', escape(flavorOf(item)), integer(item.quantity),
    item.quantity ? '<span class="tag">Disponible</span>' : '<span class="tag out">Agotado</span>',
  ]));
  $('#stock-table').innerHTML = content;
}

function renderHistory() {
  const purchaseRows = inDateOrder(ledger.purchases).map(record => [
    displayDate(record.date),
    '<strong>' + escape(record.brand) + '</strong>' + (record.supplier ? detail(record.supplier) : ''),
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
    '<strong>' + escape(record.customer) + '</strong>' + (record.seller ? detail('Vendedor: ' + record.seller) : ''),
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
  const pending = remote && pendingKey(remote.repo);
  banner.hidden = !pending;
  if (pending) banner.innerHTML = syncing ? '<span>GitHub está procesando el registro…</span>' :
    '<span>Hay un registro pendiente de confirmación.</span><button type="button" class="button secondary" id="retry">Confirmar guardado</button>';
}

function render() {
  renderStock();
  renderHistory();
  renderReport();
  renderConnection();
}

function navigate() {
  const selected = location.hash.slice(1);
  const view = Object.hasOwn(views, selected) ? selected : 'stock';
  for (const id of Object.keys(views)) {
    $('#view-' + id).hidden = id !== view;
    $('nav [data-view="' + id + '"]').setAttribute('aria-current', id === view ? 'page' : 'false');
  }
  $('#breadcrumb').textContent = views[view];
}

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
const calendar = () => input('Fecha', 'date', 'type="date" required value="' + today() + '"');
const section = (title, add, type, note = '') => `<div class="form-section">
  <div class="section-row"><h2>${title}</h2><button class="button secondary" type="button" data-add="${type}">＋ ${add}</button></div>
  ${note}<div class="dynamic-group" data-group="${type}"></div></div>`;
const purchaseForm = () => `<div class="stack"><div class="form-grid">
  ${calendar()}${input('Cantidad total', 'quantity', quantity)}
  ${suggest('Marca', 'brand', true)}${suggest('Proveedor (opcional)', 'supplier')}
  ${input('Costo unitario ($)', 'unitCost', amount + ' required')}${input('Envío ($)', 'shipping', amount + ' placeholder="0"')}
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
  switch (fieldName) {
    case 'brand': return uniqueNames(ledger.purchases.map(item => item.brand));
    case 'supplier': return uniqueNames(ledger.purchases.map(item => item.supplier));
    case 'flavor': {
      const brand = nameKey(field('brand').value);
      return uniqueNames(ledger.purchases.filter(item => nameKey(item.brand) === brand)
        .flatMap(item => item.items.map(line => line.flavor)));
    }
    case 'cost': return uniqueNames(ledger.purchases.flatMap(item => item.costs.map(cost => cost.name)));
    case 'customer': return uniqueNames(ledger.sales.map(item => item.customer));
    case 'seller': return uniqueNames(ledger.sales.map(item => item.seller));
    case 'payment': return uniqueNames(['Efectivo', 'Transferencia', 'Tarjeta', ...ledger.sales.map(item => item.payment)]);
    default: return [];
  }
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

function addRow(type, focus = true) {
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
      + stockOf(ledger).filter(item => item.quantity > 0).map(item =>
        `<option value="${escape(item.key)}">${escape(item.brand + ' · ' + flavorOf(item))} (${item.quantity})</option>`).join('')
      + '</select></label>' + input('Unidades', 'saleQty', quantity + ' value="1"')
      + input('Precio unit. ($)', 'unitPrice', amount + ' required'),
  };
  row.innerHTML = fields[type]() + removeButton;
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
  const record = kind === 'purchase' ? {
    date, brand: field('brand').value, supplier: field('supplier').value, quantity: Number(field('quantity').value),
    unitCost: cents(field('unitCost').value), shipping: cents(field('shipping').value),
    items: values('flavor').map(row => ({ flavor: rowValue(row, 'flavor'), quantity: Number(rowValue(row, 'flavorQty')) })),
    costs: values('cost').map(row => ({ name: rowValue(row, 'cost'), amount: cents(rowValue(row, 'costAmount')) })),
  } : {
    date, customer: field('customer').value, seller: field('seller').value, payment: field('payment').value,
    items: values('sale').map(row => {
      const product = stockOf(ledger).find(item => item.key === rowValue(row, 'product'));
      if (!product) throw new Error('Elegí un producto que esté en stock.');
      return { brand: product.brand, flavor: product.flavor, quantity: Number(rowValue(row, 'saleQty')),
        unitPrice: cents(rowValue(row, 'unitPrice')) };
    }),
  };
  return { id: crypto.randomUUID(), kind, record };
}

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 6000);
}

function startEditor(type) {
  if (mode === 'waiting') {
    openConnection();
    return;
  }
  if (syncing || (remote && pendingKey(remote.repo))) {
    toast('Confirmá el registro pendiente antes de cargar otro.');
    return;
  }
  if (type === 'sale' && !stockOf(ledger).some(item => item.quantity > 0)) {
    toast('Cargá una compra para tener unidades disponibles.');
    return;
  }
  kind = type;
  $('#editor-title').textContent = type === 'purchase' ? 'Registrar compra' : 'Registrar venta';
  $('#record-error').textContent = '';
  $('#editor-body').innerHTML = type === 'purchase' ? purchaseForm() : saleForm();
  bindSuggestions($('#editor-body'));
  if (type === 'sale') addRow('sale', false);
  updateTotals();
  $('#editor').showModal();
}

async function syncPending() {
  if (syncing || !remote) return;
  const key = pendingKey(remote.repo);
  if (!key) return;
  const pending = JSON.parse(get(key) || 'null');
  if (!pending) return;
  syncing = true;
  renderConnection();
  try {
    ledger = await remote.read();
    if (!hasOperation(ledger, pending.operation.id)) {
      if (!pending.runId) {
        pending.runId = await remote.dispatch(pending.operation);
        set(key, JSON.stringify(pending));
      }
      const outcome = await remote.confirm(pending.operation.id, pending.runId);
      if (outcome.ledger) ledger = outcome.ledger;
      if (outcome.result === 'failed') {
        remove(key);
        toast('GitHub rechazó el registro. Revisá el stock o la ejecución en Actions.');
        return;
      }
      if (outcome.result === 'pending') {
        toast('GitHub sigue procesando el registro. Podés volver a confirmar en unos segundos.');
        return;
      }
    }
    remove(key);
    toast(pending.operation.kind === 'purchase' ? 'Compra guardada en GitHub.' : 'Venta guardada en GitHub.');
  } catch (error) {
    toast(error.message + ' El registro sigue pendiente.');
  } finally {
    syncing = false;
    render();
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
    ledger = data;
    mode = 'github';
    form.elements.token.value = '';
    form.elements.pin.value = '';
    $('#settings').close();
    render();
    if (pendingKey(remote.repo)) void syncPending();
    else toast('Registros de GitHub cargados.');
  } catch (error) {
    $('#connection-error').textContent = error.message;
  } finally {
    button.disabled = $('#disconnect').disabled = false;
  }
});

$('#lock').addEventListener('click', () => {
  if (syncing) return;
  remote = undefined;
  ledger = empty();
  mode = 'waiting';
  $('#settings').close();
  render();
});

$('#disconnect').addEventListener('click', () => {
  remote = undefined;
  ledger = localLedger();
  mode = 'local';
  $('#settings').close();
  render();
});

$('#record-form').addEventListener('submit', event => {
  event.preventDefault();
  $('#record-error').textContent = '';
  try {
    const operation = operationOf();
    if (mode === 'local') ledger = localLedger();
    const next = applyOperation(ledger, operation);
    if (mode === 'local') {
      set('local', JSON.stringify(next));
      ledger = next;
      render();
      toast(kind === 'purchase' ? 'Compra guardada en este navegador.' : 'Venta guardada en este navegador.');
    } else {
      set(pendingPrefix(remote.repo) + operation.id, JSON.stringify({ operation, runId: null }));
      void syncPending();
    }
    $('#editor').close();
    location.hash = kind === 'purchase' ? 'compras' : 'ventas';
  } catch (error) {
    $('#record-error').textContent = error.message;
  }
});

$('#editor-body').addEventListener('input', updateTotals);
$('#editor-body').addEventListener('change', updateTotals);
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.start) startEditor(button.dataset.start);
  if (button.dataset.add) addRow(button.dataset.add);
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
});
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !remote || syncing || $('#editor').open) return;
  const connection = remote;
  try {
    const data = await connection.read();
    if (remote === connection && !syncing) {
      ledger = data;
      render();
    }
  } catch (error) {
    toast(error.message);
  }
});
navigate();
render();
