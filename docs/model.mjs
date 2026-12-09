export const empty = () => ({ version: 1, purchases: [], sales: [] });

export const nameKey = value => value.trim().normalize('NFD')
  .replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es');

export const stockKey = (brand, flavor) => JSON.stringify([nameKey(brand), nameKey(flavor)]);

const sum = (items, get) => items.reduce((total, item) => total + get(item), 0);
export const purchaseTotal = purchase => purchase.quantity * purchase.unitCost + purchase.shipping
  + sum(purchase.costs, item => item.amount);
export const saleTotal = sale => sum(sale.items, item => item.quantity * item.unitPrice);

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
      const current = stock.get(stockKey(item.brand, item.flavor));
      if (current) current.quantity -= item.quantity;
    }
  }
  return [...stock.values()].sort((a, b) =>
    a.brand.localeCompare(b.brand, 'es') || a.flavor.localeCompare(b.flavor, 'es'));
}

export const hasOperation = (ledger, id) =>
  ledger.purchases.some(record => record.id === id) || ledger.sales.some(record => record.id === id);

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
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || !record) {
    throw new Error('Registro inválido.');
  }
  if (hasOperation(ledger, id)) return ledger;
  const fields = { id, date: dateOf(record.date) };
  switch (kind) {
    case 'purchase':
      return { ...ledger, purchases: [...ledger.purchases, { ...fields, ...purchaseOf(record) }] };
    case 'sale':
      return { ...ledger, sales: [...ledger.sales, { ...fields, ...saleOf(ledger, record) }] };
    default:
      throw new Error('Tipo de registro inválido.');
  }
}
