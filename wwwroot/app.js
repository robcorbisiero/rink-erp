import { createDemo } from './demo.js';

const configuration = await fetch('./runtime.json').then(r => r.ok ? r.json() : { demo: false });
const demo = configuration.demo ? createDemo(localStorage) : null;
if (demo) {
  document.querySelector('#demo').hidden = false;
  document.querySelector('#reset').onclick = () => { demo.reset(); refresh().catch(report); };
}
const form = document.querySelector('#order');
const status = document.querySelector('#status');
const money = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
const report = error => { status.textContent = error.message; };

async function request(path, options) {
  if (demo) return demo.request(path, options);
  const response = await fetch(path, options);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error ?? `Request failed (${response.status}).`);
  }
  return response.status === 204 ? null : response.json();
}

function table(id, rows, columns, postable = false) {
  const element = document.getElementById(id);
  const header = document.createElement('thead').insertRow();
  for (const [label] of columns) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = label;
    header.append(th);
  }
  if (postable) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = 'Action';
    header.append(th);
  }
  const body = document.createElement('tbody');
  for (const item of rows) {
    const row = body.insertRow();
    for (const [, field, currency] of columns) {
      row.insertCell().textContent = currency ? money.format(item[field]) : item[field];
    }
    if (postable) {
      const cell = row.insertCell();
      if (item.State !== 'open') continue;
      const button = document.createElement('button');
      button.textContent = item.Kind === 'purchase' ? 'Receive' : 'Ship';
      button.onclick = async () => {
        button.disabled = true;
        status.textContent = '';
        try {
          await request(`/api/orders/${item.Id}/post`, { method: 'POST' });
          await refresh();
        } catch (error) { report(error); button.disabled = false; }
      };
      cell.append(button);
    }
  }
  element.replaceChildren(header.parentNode, body);
}

async function refresh() {
  const [inventory, orders, balance, journal] = await Promise.all(
    ['inventory', 'orders', 'trial-balance', 'ledger'].map(path => request('/api/' + path))
  );
  const previous = form.elements.sku.value;
  form.elements.sku.replaceChildren(...inventory.map(x => new Option(x.Name, x.Sku)));
  if (inventory.some(x => x.Sku === previous)) form.elements.sku.value = previous;
  table('inventory', inventory, [['SKU', 'Sku'], ['Product', 'Name'], ['Units', 'OnHand'], ['Value', 'InventoryValue', true]]);
  table('orders', orders, [['Order', 'Id'], ['Type', 'Kind'], ['SKU', 'Sku'], ['Partner', 'Partner'],
    ['Units', 'Quantity'], ['Price', 'UnitPrice', true], ['Status', 'State']], true);
  table('balance', balance, [['Account', 'Account'], ['Debits', 'Debit', true], ['Credits', 'Credit', true], ['Net', 'Net', true]]);
  table('ledger', journal, [['Order', 'OrderId'], ['Debit account', 'Debit'], ['Credit account', 'Credit'], ['Amount', 'Amount', true]]);
}

let pending;
form.onsubmit = async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  status.textContent = '';
  const values = Object.fromEntries(new FormData(form));
  const order = { ...values, quantity: Number(values.quantity), unitPrice: Number(values.unitPrice) };
  const signature = JSON.stringify(order);
  if (pending?.signature !== signature) pending = { signature, id: crypto.randomUUID() };
  try {
    await request('/api/orders', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...order, externalId: pending.id })
    });
    pending = undefined;
    await refresh();
  } catch (error) { report(error); }
  finally { button.disabled = false; }
};
refresh().catch(report);
