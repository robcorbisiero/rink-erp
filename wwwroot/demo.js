// Browser-only portfolio demo. The SQL Server implementation is exercised separately in CI.
export function createDemo(storage) {
  const key = 'rink-erp-demo-v1';
  const blank = () => ({
    inventory: [
      { Sku: 'SKATE-01', Name: 'Senior hockey skate', OnHand: 0, InventoryValue: 0 },
      { Sku: 'STICK-01', Name: 'Composite hockey stick', OnHand: 0, InventoryValue: 0 }
    ], orders: [], ledger: []
  });
  const read = () => JSON.parse(storage.getItem(key) ?? 'null') ?? blank();
  const write = state => storage.setItem(key, JSON.stringify(state));
  const fail = message => { throw new Error(message); };
  return {
    reset: () => storage.removeItem(key),
    async request(path, options) {
      const state = read();
      if (!options) {
        if (path === '/api/trial-balance') {
          const accounts = new Map();
          for (const line of state.ledger) {
            for (const [account, side] of [[line.Debit, 'Debit'], [line.Credit, 'Credit']]) {
              const total = accounts.get(account) ?? { Account: account, Debit: 0, Credit: 0 };
              total[side] += line.Amount;
              accounts.set(account, total);
            }
          }
          return [...accounts.values()].sort((a, b) => a.Account.localeCompare(b.Account))
            .map(x => ({ ...x, Debit: x.Debit / 100, Credit: x.Credit / 100, Net: (x.Debit - x.Credit) / 100 }));
        }
        if (path === '/api/inventory') return state.inventory.map(x => ({ ...x, InventoryValue: x.InventoryValue / 100 }));
        if (path === '/api/orders') return state.orders.toReversed().map(({ Id, Kind, Sku, Partner, Quantity, UnitPrice, State }) =>
          ({ Id, Kind, Sku, Partner, Quantity, UnitPrice: UnitPrice / 100, State }));
        if (path === '/api/ledger') return state.ledger.toReversed().map(x => ({ ...x, Amount: x.Amount / 100 }));
      }
      if (path === '/api/orders' && options?.method === 'POST') {
        const { externalId, kind, sku, partner, quantity, unitPrice } = JSON.parse(options.body);
        const cents = Math.round(unitPrice * 100);
        if (!externalId || !['purchase', 'sale'].includes(kind) || !state.inventory.some(x => x.Sku === sku) ||
            typeof partner !== 'string' || !partner.trim() || partner.length > 100 ||
            !Number.isInteger(quantity) || quantity < 1 || quantity > 1000000 ||
            !Number.isSafeInteger(cents) || cents < 1 || cents > 1000000000 || cents / 100 !== unitPrice)
          fail('Enter a valid product, partner, quantity and price.');
        const fields = { Kind: kind, Sku: sku, Partner: partner.trim(), Quantity: quantity, UnitPrice: cents };
        const existing = state.orders.find(x => x.externalId === externalId);
        if (existing) {
          if (Object.entries(fields).some(([key, value]) => existing[key] !== value))
            fail('Request ID already belongs to a different order.');
          return { id: existing.Id };
        }
        const Id = state.orders.length + 1;
        state.orders.push({ Id, ...fields, externalId, State: 'open' });
        write(state);
        return { id: Id };
      }
      const id = path.match(/^\/api\/orders\/(\d+)\/post$/)?.[1];
      if (id && options?.method === 'POST') {
        const order = state.orders.find(x => x.Id === Number(id));
        if (!order) fail('Order does not exist.');
        if (order.State === 'posted') return null;
        const stock = state.inventory.find(x => x.Sku === order.Sku);
        const total = order.Quantity * order.UnitPrice;
        const entry = (Debit, Credit, Amount) => state.ledger.push({ OrderId: order.Id, Debit, Credit, Amount });
        if (order.Kind === 'purchase') {
          if (!Number.isSafeInteger(stock.InventoryValue + total)) fail('Inventory value exceeds the demo limit.');
          stock.OnHand += order.Quantity;
          stock.InventoryValue += total;
          entry('Inventory', 'Accounts payable', total);
        } else {
          if (stock.OnHand < order.Quantity) fail('Insufficient inventory.');
          const numerator = BigInt(stock.InventoryValue) * BigInt(order.Quantity);
          const denominator = BigInt(stock.OnHand);
          const cost = Number((2n * numerator + denominator) / (2n * denominator));
          stock.OnHand -= order.Quantity;
          stock.InventoryValue -= cost;
          entry('Accounts receivable', 'Sales revenue', total);
          if (cost) entry('Cost of goods sold', 'Inventory', cost);
        }
        order.State = 'posted';
        write(state);
        return null;
      }
      return fail('Unknown demo operation.');
    }
  };
}
