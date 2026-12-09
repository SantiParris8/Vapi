export const empty = () => ({ version: 1, purchases: [], sales: [] });

export const nameKey = value => value.trim().normalize('NFD')
  .replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es');

export const stockKey = (brand, flavor) => JSON.stringify([nameKey(brand), nameKey(flavor)]);
export const usdRate = 42;
export const usernameOf = value => String(value ?? '').trim().toLowerCase();

const sum = (items, get) => items.reduce((total, item) => total + get(item), 0);
export const purchaseTotal = purchase => purchase.quantity * purchase.unitCost + purchase.shipping
  + sum(purchase.costs, item => item.amount);
export const saleTotal = sale => sum(sale.items, item => item.quantity * item.unitPrice);
export const orderTotal = order => sum(order.items, item => item.quantity * item.unitUsd);

export function costOfSales(ledger) {
  const lots = new Map();
  for (const purchase of ledger.purchases) {
    const total = purchaseTotal(purchase);
    const base = Math.floor(total / purchase.quantity);
    // Allocate the leftover cents once across the units of this purchase.
    let extra = total % purchase.quantity;
    for (const item of purchase.items) {
      const key = stockKey(purchase.brand, item.flavor);
      const queue = lots.get(key) ?? { items: [], next: 0 };
      const extraUnits = Math.min(extra, item.quantity);
      queue.items.push({ base, remaining: item.quantity, extraUnits });
      lots.set(key, queue);
      extra -= extraUnits;
    }
  }

  const costs = new Map();
  // The ledger appends purchases and sales in registration order. Each sale
  // consumes the oldest available purchase for its exact stock variant.
  for (const sale of ledger.sales) {
    let cost = 0;
    let complete = true;
    for (const item of sale.items) {
      const queue = lots.get(stockKey(item.brand, item.flavor));
      let remaining = item.quantity;
      while (remaining > 0 && queue && queue.next < queue.items.length) {
        const lot = queue.items[queue.next];
        const used = Math.min(remaining, lot.remaining);
        const extraUsed = Math.min(used, lot.extraUnits);
        cost += used * lot.base + extraUsed;
        remaining -= used;
        lot.remaining -= used;
        lot.extraUnits -= extraUsed;
        if (lot.remaining === 0) queue.next++;
      }
      if (remaining > 0) complete = false;
    }
    costs.set(sale.id, complete ? cost : null);
  }
  return costs;
}

export function uniqueNames(values) {
  const labels = new Map();
  for (const value of values.filter(Boolean)) {
    const key = nameKey(value);
    if (!labels.has(key)) labels.set(key, value);
  }
  return [...labels.values()].sort((a, b) => a.localeCompare(b, 'es'));
}

export const suggestionLabels = {
  brand: 'Marcas',
  flavor: 'Sabores',
  supplier: 'Proveedores',
  customer: 'Clientes',
  seller: 'Vendedores',
  payment: 'Métodos de pago',
  cost: 'Conceptos de costo',
};

function suggestionKey({ field, brand = '', value }) {
  return JSON.stringify([field, field === 'flavor' ? nameKey(brand) : '', nameKey(value)]);
}

export function suggestionOptions(ledger, field, brand = '', includeHidden = false) {
  const candidates = {
    brand: () => ledger.purchases.map(item => item.brand),
    flavor: () => ledger.purchases.filter(item => nameKey(item.brand) === nameKey(brand))
      .flatMap(item => item.items.map(line => line.flavor)),
    supplier: () => ledger.purchases.map(item => item.supplier),
    customer: () => ledger.sales.map(item => item.customer),
    seller: () => ledger.sales.map(item => item.seller),
    payment: () => ['Efectivo', 'Transferencia', 'Tarjeta', ...ledger.sales.map(item => item.payment)],
    cost: () => ledger.purchases.flatMap(item => item.costs.map(cost => cost.name)),
  };
  const hidden = (ledger.hiddenSuggestions ?? [])
    .filter(item => item.field === field && (field !== 'flavor' || nameKey(item.brand) === nameKey(brand)));
  const hiddenKeys = new Set(hidden.map(item => nameKey(item.value)));
  const known = candidates[field]();
  return uniqueNames(includeHidden ? [...known, ...hidden.map(item => item.value)] : known)
    .map(value => ({ value, hidden: hiddenKeys.has(nameKey(value)) }))
    .filter(item => includeHidden || !item.hidden);
}

export function stockOf(ledger) {
  const stock = new Map();
  for (const purchase of ledger.purchases) {
    for (const item of purchase.items) {
      const key = stockKey(purchase.brand, item.flavor);
      const current = stock.get(key) ?? { key, brand: purchase.brand, flavor: item.flavor, quantity: 0 };
      current.quantity += item.quantity;
      stock.set(key, current);
    }
  }
  for (const sale of ledger.sales) {
    for (const item of sale.items) {
      const key = stockKey(item.brand, item.flavor);
      const current = stock.get(key) ?? { key, brand: item.brand, flavor: item.flavor, quantity: 0 };
      current.quantity -= item.quantity;
      stock.set(key, current);
    }
  }
  return [...stock.values()].sort((a, b) =>
    a.brand.localeCompare(b.brand, 'es') || a.flavor.localeCompare(b.flavor, 'es'));
}

export function pricedStock(ledger) {
  const estimates = new Map();
  for (const purchase of ledger.purchases) {
    const estimate = Math.round(2 * purchaseTotal(purchase) / purchase.quantity / usdRate);
    for (const { flavor } of purchase.items) estimates.set(stockKey(purchase.brand, flavor), estimate);
  }
  return stockOf(ledger).map(item => {
    const configured = ledger.salePrices?.[item.key];
    return { ...item, unitUsd: configured ?? estimates.get(item.key) ?? 0, estimated: configured == null };
  });
}

export function buyerStock(ledger, buyer) {
  const discount = buyer.discountBps ?? 0;
  return pricedStock(ledger).filter(item => item.quantity > 0 && item.unitUsd > 0)
    .map(({ key, brand, flavor, quantity, unitUsd }) => ({
      key, brand, flavor, quantity, listUnitUsd: unitUsd,
      unitUsd: Math.round(unitUsd * (10000 - discount) / 10000),
    }));
}

export const hasOperation = (ledger, id) =>
  ledger.appliedOperations?.includes(id)
  || ledger.orders?.some(record => record.id === id)
  || ledger.purchases.some(record => record.id === id) || ledger.sales.some(record => record.id === id);

export function readLedger(value) {
  if (value?.version !== 1 || !Array.isArray(value.purchases) || !Array.isArray(value.sales)) {
    throw new Error('El archivo de registros de Vapi tiene un formato inválido.');
  }
  return value;
}

function label(value, description, required = true) {
  const result = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if ((required && !result) || result.length > 100) throw new Error(description + ' inválido.');
  return result;
}

function integer(value, description, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(description + ' inválido.');
  return value;
}

function dateOf(value) {
  const date = new Date(value + 'T00:00:00Z');
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
    || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('Ingresá una fecha válida.');
  }
  return value;
}

const quantityOf = value => integer(value, 'Cantidad', 1, 100000);
const centsOf = value => integer(value, 'Importe', 0, 100000000);
const usdPriceOf = value => integer(value, 'Precio de venta', 1, Math.floor(100000000 / usdRate));
const listOf = (value, min) => {
  if (!Array.isArray(value) || value.length < min || value.length > 50) {
    throw new Error('Ingresá entre ' + min + ' y 50 filas.');
  }
  return value;
};

function purchaseOf(record) {
  const quantity = quantityOf(record.quantity);
  const items = listOf(record.items, 0).map(item => ({
    flavor: label(item.flavor, 'Sabor'),
    quantity: quantityOf(item.quantity),
  }));
  const remainder = quantity - sum(items, item => item.quantity);
  if (remainder < 0) throw new Error('La cantidad de sabores supera el total de la compra.');
  if (remainder > 0) items.push({ flavor: '', quantity: remainder });
  return {
    brand: label(record.brand, 'Marca'),
    supplier: label(record.supplier, 'Proveedor', false),
    quantity,
    unitCost: centsOf(record.unitCost),
    shipping: centsOf(record.shipping),
    costs: listOf(record.costs, 0).map(cost => ({
      name: label(cost.name, 'Concepto'), amount: centsOf(cost.amount),
    })),
    items,
  };
}

function saleOf(ledger, record) {
  const available = new Map(stockOf(ledger).map(item => [item.key, item]));
  const items = listOf(record.items, 1).map(item => {
    const brand = label(item.brand, 'Marca');
    const flavor = label(item.flavor, 'Sabor', false);
    const quantity = quantityOf(item.quantity);
    const entry = available.get(stockKey(brand, flavor));
    if (!entry || entry.quantity < quantity) {
      throw new Error('Stock insuficiente para ' + brand + ' · ' + (flavor || 'Sin sabor') + '.');
    }
    entry.quantity -= quantity;
    return { brand: entry.brand, flavor: entry.flavor, quantity, unitPrice: centsOf(item.unitPrice) };
  });
  return {
    customer: label(record.customer, 'Cliente'),
    seller: label(record.seller, 'Vendedor', false),
    payment: label(record.payment, 'Método de pago'),
    items,
  };
}

export function applyOperation(ledger, operation) {
  const { id, kind, record } = operation;
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || !record || typeof record !== 'object') {
    throw new Error('Registro inválido.');
  }
  if (hasOperation(ledger, id)) return ledger;
  switch (kind) {
    case 'purchase':
      return addPurchase(ledger, id, record);
    case 'sale':
      return { ...ledger, sales: [...ledger.sales, { id, date: dateOf(record.date), ...saleOf(ledger, record) }] };
    case 'purchase-update':
    case 'purchase-delete':
    case 'sale-update':
    case 'sale-delete':
      return changeRecord(ledger, operation);
    case 'suggestion-hide':
    case 'suggestion-show':
      return changeSuggestion(ledger, operation);
    case 'stock-price':
      return changePrice(ledger, operation);
    case 'buyer-save':
      return saveBuyer(ledger, operation);
    case 'order-submit':
      return submitOrder(ledger, operation);
    case 'order-accept':
    case 'order-reject':
      return decideOrder(ledger, operation);
    case 'orders-delete':
      return deleteOrders(ledger, operation);
    default:
      throw new Error('Tipo de registro inválido.');
  }
}

function remember(ledger, id, updates) {
  return { ...ledger, ...updates, appliedOperations: [...(ledger.appliedOperations ?? []), id] };
}

function addPurchase(ledger, id, record) {
  const purchase = { id, date: dateOf(record.date), ...purchaseOf(record) };
  const next = { ...ledger, purchases: [...ledger.purchases, purchase] };
  if (record.unitUsd != null) {
    const price = usdPriceOf(record.unitUsd);
    const salePrices = Object.fromEntries(purchase.items.map(item => [stockKey(purchase.brand, item.flavor), price]));
    next.salePrices = { ...ledger.salePrices, ...salePrices };
  }
  return next;
}

function changePrice(ledger, { id, record }) {
  const key = stockKey(label(record.brand, 'Marca'), label(record.flavor, 'Sabor', false));
  if (!stockOf(ledger).some(item => item.key === key)) throw new Error('No encontré ese producto en el stock.');
  const price = usdPriceOf(record.unitUsd);
  return remember(ledger, id, { salePrices: { ...ledger.salePrices, [key]: price } });
}

function saveBuyer(ledger, { id, record }) {
  const username = usernameOf(record.username);
  if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username)) throw new Error('Ingresá un usuario válido de 3 a 40 caracteres.');
  const buyers = ledger.buyers ?? [];
  const existing = buyers.find(buyer => buyer.username === username);
  if (Boolean(existing) !== Boolean(record.update)) {
    throw new Error(existing ? 'Ese usuario ya existe.' : 'No encontré ese usuario.');
  }
  const replacingPassword = record.salt != null || record.passwordHash != null;
  const salt = replacingPassword ? record.salt : existing?.salt;
  const passwordHash = replacingPassword ? record.passwordHash : existing?.passwordHash;
  if (!/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{64}$/.test(passwordHash)) {
    throw new Error('La contraseña del comprador es inválida.');
  }
  const buyer = {
    username, name: label(record.name, 'Nombre', false) || username,
    salt, passwordHash,
    discountBps: integer(record.discountBps ?? existing?.discountBps ?? 0, 'Descuento', 0, 10000),
  };
  return remember(ledger, id, { buyers: existing ? buyers.map(item => item.username === username ? buyer : item) : [...buyers, buyer] });
}

function submitOrder(ledger, { id, record }) {
  const buyer = ledger.buyers?.find(item => item.username === record.buyer);
  if (!buyer) throw new Error('No encontré ese comprador.');
  const available = new Map(buyerStock(ledger, buyer).map(item => [item.key, item]));
  const items = listOf(record.items, 1).map(item => {
    const brand = label(item.brand, 'Marca');
    const flavor = label(item.flavor, 'Sabor', false);
    const quantity = quantityOf(item.quantity);
    const product = available.get(stockKey(brand, flavor));
    if (!product || product.quantity < quantity) {
      throw new Error('Stock insuficiente para ' + brand + ' · ' + (flavor || 'Sin sabor') + '.');
    }
    if (product.unitUsd !== item.unitUsd) {
      throw new Error('Cambió el precio de ' + product.brand + ' · ' + (product.flavor || 'Sin sabor') + '. Actualizá el catálogo.');
    }
    product.quantity -= quantity;
    return { brand: product.brand, flavor: product.flavor, quantity, unitUsd: product.unitUsd, listUnitUsd: product.listUnitUsd };
  });
  const order = {
    id, buyer: buyer.username, customer: buyer.name, date: dateOf(record.date), status: 'pending',
    discountBps: buyer.discountBps ?? 0, items,
  };
  return { ...ledger, orders: [...(ledger.orders ?? []), order] };
}

function decideOrder(ledger, { id, kind, record }) {
  const order = ledger.orders?.find(item => item.id === record.orderId);
  if (!order || order.status !== 'pending') throw new Error('El pedido ya no está pendiente.');
  const accepted = kind === 'order-accept';
  const orders = ledger.orders.map(item => item.id === order.id
    ? { ...item, status: accepted ? 'accepted' : 'rejected', ...(accepted && { saleId: id }) }
    : item);
  if (!accepted) return remember(ledger, id, { orders });
  const sale = saleOf(ledger, {
    customer: order.customer, seller: '',
    payment: record.payment, items: order.items.map(item => ({ ...item, unitPrice: item.unitUsd * usdRate })),
  });
  return { ...ledger, orders, sales: [...ledger.sales, { id, date: dateOf(record.date), orderId: order.id, ...sale }] };
}

function deleteOrders(ledger, { id, record }) {
  const orders = ledger.orders ?? [];
  const current = new Map(orders.map(order => [order.id, order]));
  const removed = new Set();
  for (const target of listOf(record.orders, 1)) {
    const order = current.get(target.id);
    if (!order) continue;
    if (order.status !== target.status || order.saleId !== target.saleId) {
      throw new Error('Uno de los pedidos cambió. Volvé a seleccionarlo antes de eliminarlo.');
    }
    removed.add(order.id);
  }
  const linkedIds = new Set(orders.filter(order => removed.has(order.id)).map(order => order.saleId).filter(Boolean));
  const deletedSales = ledger.sales.filter(sale => linkedIds.has(sale.id) && removed.has(sale.orderId));
  const deletedSaleIds = new Set(deletedSales.map(sale => sale.id));
  return {
    ...ledger,
    orders: orders.filter(order => !removed.has(order.id)),
    sales: ledger.sales.filter(sale => !deletedSaleIds.has(sale.id)),
    appliedOperations: [...(ledger.appliedOperations ?? []), id, ...removed, ...deletedSaleIds],
  };
}

function changeRecord(ledger, { id, kind, record, targetId, expectedRevision }) {
  const purchase = kind.startsWith('purchase-');
  const deleting = kind.endsWith('-delete');
  const collection = purchase ? 'purchases' : 'sales';
  const current = ledger[collection].find(item => item.id === targetId);
  if (!current || (current.revision ?? 0) !== expectedRevision) {
    throw new Error('El registro cambió desde que lo abriste. Volvé a abrirlo para continuar.');
  }
  const remaining = ledger[collection].filter(item => item.id !== targetId);
  const remainingLedger = { ...ledger, [collection]: remaining };
  let updated = remainingLedger;
  if (!deleting) {
    const replacement = {
      id: targetId, revision: expectedRevision + 1, date: dateOf(record.date),
      ...(current.orderId && { orderId: current.orderId }),
      ...(purchase ? purchaseOf(record) : saleOf(remainingLedger, record)),
    };
    updated = { ...ledger, [collection]: ledger[collection].map(item => item.id === targetId ? replacement : item) };
  }
  if (purchase) {
    const missing = stockOf(updated).find(item => item.quantity < 0);
    if (missing) {
      throw new Error('La compra dejaría sin stock a ventas registradas de ' + missing.brand
        + ' · ' + (missing.flavor || 'Sin sabor') + '.');
    }
  }
  if (deleting && current.orderId) {
    updated.orders = (ledger.orders ?? []).map(order => {
      if (order.saleId !== targetId) return order;
      const { saleId, ...pending } = order;
      return { ...pending, status: 'pending' };
    });
  }
  const receipts = deleting ? [id, targetId] : [id];
  return { ...updated, appliedOperations: [...(ledger.appliedOperations ?? []), ...receipts] };
}

function changeSuggestion(ledger, { id, kind, record }) {
  const { field } = record;
  if (!Object.hasOwn(suggestionLabels, field)) throw new Error('Lista de sugerencias inválida.');
  const entry = {
    field, value: label(record.value, 'Opción'),
    brand: field === 'flavor' ? label(record.brand, 'Marca') : '',
  };
  const key = suggestionKey(entry);
  const hiddenSuggestions = (ledger.hiddenSuggestions ?? []).filter(item => suggestionKey(item) !== key);
  if (kind === 'suggestion-hide') hiddenSuggestions.push(entry);
  return { ...ledger, hiddenSuggestions, appliedOperations: [...(ledger.appliedOperations ?? []), id] };
}
