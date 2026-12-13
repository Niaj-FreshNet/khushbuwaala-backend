/**
 * Cost prices reach only the Super Admin. The real app (routes, auth, controllers) runs here; only the
 * services and the few Prisma calls used are replaced, so no database is touched.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import jwt from 'jsonwebtoken';

process.env.JWT_ACCESS_TOKEN = 'test-secret';
process.env.DATABASE_URL = 'mongodb://127.0.0.1:1/none';
process.env.DGEPAY_BASE_URL = 'http://127.0.0.1:1'; // the payment module refuses to load without it

const app = (require('../src/app') as typeof import('../src/app')).default;
const { prisma } = require('../prisma/client') as typeof import('../prisma/client');
const { OrderServices } = require('../src/modules/Order/order.service') as typeof import('../src/modules/Order/order.service');
const { CartItemServices } = require('../src/modules/Cart/cart.services') as typeof import('../src/modules/Cart/cart.services');
const { SaleServices } = require('../src/modules/Sales/sales.service') as typeof import('../src/modules/Sales/sales.service');
const { ProductServices } = require('../src/modules/Product/product.service') as typeof import('../src/modules/Product/product.service');

type Role = 'USER' | 'SALESMAN' | 'ADMIN' | 'SUPER_ADMIN';
const ID = 'a'.repeat(24);
const userIds: Record<Role, string> = { USER: '1'.repeat(24), SALESMAN: '2'.repeat(24), ADMIN: '3'.repeat(24), SUPER_ADMIN: '4'.repeat(24) };

const variant = { id: ID, size: 6, unit: 'ML', price: 500, costPrice: 111 };
const line = { id: ID, quantity: 1, price: 500, variant };
const row = {
  id: ID,
  invoice: '100001',
  customerId: userIds.USER,
  orderTime: new Date('2026-01-01T00:00:00Z'),
  orderItems: [line],
  variants: [variant],
  variant,
  // a sale with an exchange keeps the old sale's frozen cost on the order
  exchange: { items: [{ name: 'Old bottle', unitCredit: 400, unitCost: 99 }] },
};
/** Fits every service reply: the row itself, and a list of rows with meta and summary */
const reply = { ...row, meta: {}, summary: {}, data: [row] };

const model = (name: string, methods: Record<string, unknown>) =>
  Object.defineProperty(prisma, name, { value: methods, configurable: true });
const stub = (service: object, names: string[]) => {
  for (const name of names) Object.assign(service, { [name]: async () => reply });
};

let server: Server;
let base = '';

const call = async (method: string, path: string, role: Role | null, body?: unknown) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(role ? { Authorization: `Bearer ${jwt.sign({ userId: userIds[role] }, 'test-secret')}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, text: await res.text() };
};

before(async () => {
  model('user', {
    findUnique: async ({ where }: { where: { id: string } }) => {
      const role = (Object.keys(userIds) as Role[]).find((r) => userIds[r] === where.id);
      return role ? { id: where.id, name: role, email: `${role}@example.test`, role, imageUrl: null, isVerified: true } : null;
    },
  });
  await new Promise<void>((done) => {
    server = app.listen(0, '127.0.0.1', done);
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

const assertHidden = (text: string, label: string) => {
  assert.doesNotMatch(text, /costPrice|unitCost/, `${label} shows a cost`);
  assert.match(text, /"price":500/, `${label} lost the rest of the reply`);
};

// The two replies seen leaking on a local backend, through the real services
test('add to cart (real service): a visitor gets the line without the cost price', async () => {
  model('productVariant', { findUnique: async () => variant });
  model('cartItem', { create: async () => line });
  const r = await call('POST', '/cart/add-to-cart', null, { productId: ID, variantId: ID, quantity: 1 });
  assert.equal(r.status, 201);
  assertHidden(r.text, 'add-to-cart');
});

test('order by id (real service): a visitor gets no cost price and no exchange unit cost', async () => {
  model('order', { findFirst: async () => row });
  const r = await call('GET', `/order/get-order-by-id/${ID}`, null);
  assert.equal(r.status, 200);
  assertHidden(r.text, 'get-order-by-id');
  assert.match(r.text, /"unitCredit":400/);
});

const staff: Role[] = ['SALESMAN', 'ADMIN'];
const signedIn: Role[] = ['USER', 'SALESMAN', 'ADMIN'];
const everyone: (Role | null)[] = [null, ...signedIn];

/** [method, path, who may call it besides the Super Admin, body] */
const routes: [string, string, (Role | null)[], unknown?][] = [
  ['POST', '/order/create-order', everyone, { cartItemIds: [ID], amount: 500 }],
  ['GET', `/order/get-order-by-id/${ID}`, everyone],
  ['GET', '/order/track/100001', everyone],
  ['GET', `/order/my-orders/${ID}`, ['USER']],
  ['GET', '/order/my-orders', signedIn],
  ['GET', '/order/get-all-orders', ['ADMIN']],
  ['GET', `/order/get-user-orders/${ID}`, ['ADMIN']],
  ['PATCH', `/order/update-order/${ID}`, ['ADMIN'], { isPaid: true }],
  ['PATCH', `/order/update-order-status/${ID}`, ['ADMIN'], { status: 'PENDING' }],
  ['GET', '/order/dashboard/weekly-sales', ['ADMIN']],
  ['GET', '/order/dashboard/monthly-sales', ['ADMIN']],
  ['POST', '/cart/add-to-cart', everyone, { productId: ID, quantity: 1 }],
  ['GET', '/cart', everyone],
  ['PATCH', `/cart/${ID}`, everyone, { quantity: 2 }],
  ['POST', '/sales/create-sale', staff, {}],
  ['GET', '/sales/get-all-sales', ['ADMIN']],
  ['GET', '/sales/my-sales', staff],
  ['GET', `/sales/get-sale-by-id/${ID}`, staff],
  ['GET', '/sales/get-sales-by-customer/01700000000', staff],
  ['PATCH', `/sales/update-sale/${ID}`, staff, {}],
  ['PATCH', `/sales/update-sale-status/${ID}`, staff, { status: 'PENDING' }],
  ['GET', `/products/get-product/${ID}`, everyone],
  ['GET', `/products/get-product-variants/${ID}`, everyone],
  ['GET', '/products/get-all-products', everyone],
  ['GET', '/products/get-all-products/admin', ['ADMIN']],
];

const PUBLIC = ['/order/track/100001', `/products/get-product-variants/${ID}`, '/products/get-all-products'];

test('every order, cart, sale and product reply: cost only for the Super Admin', async () => {
  stub(OrderServices, [
    'createOrderWithCartItems', 'getOrderById', 'trackOrders', 'getMyOrder', 'getMyOrders', 'getAllOrders', 'getUserOrders',
    'updateOrder', 'updateOrderStatus', 'getWeeklySalesOverview', 'getMonthlySalesOverview',
  ]);
  stub(CartItemServices, ['addToCart', 'getUserCart', 'updateCartItem']);
  stub(SaleServices, ['createSale', 'getAllSales', 'getMySales', 'getSaleById', 'getSalesByCustomer', 'updateSale', 'updateSaleStatus']);
  stub(ProductServices, ['getProduct', 'getProductVariants', 'getAllProducts', 'getAllProductsAdmin']);

  for (const [method, path, roles, body] of routes) {
    for (const role of roles) {
      const label = `${method} ${path} as ${role ?? 'visitor'}`;
      const r = await call(method, path, role, body);
      assert.ok(r.status < 300, `${label}: HTTP ${r.status} ${r.text}`);
      assertHidden(r.text, label);
    }
    const sa = await call(method, path, 'SUPER_ADMIN', body);
    // my-orders/:id is for customers only
    if (path.startsWith('/order/my-orders/')) assert.equal(sa.status, 403);
    // no login on these routes, so no reply from them carries cost, whoever asks
    else if (PUBLIC.includes(path)) assertHidden(sa.text, `${method} ${path} as Super Admin`);
    else {
      assert.match(sa.text, /"costPrice":111/, `${method} ${path}: the Super Admin lost the cost price`);
      assert.match(sa.text, /"unitCost":99/, `${method} ${path}: the Super Admin lost the unit cost`);
    }
  }
});

test('a bad token on an open route is treated as a visitor', async () => {
  const res = await fetch(`${base}/products/get-product/${ID}`, { headers: { Authorization: 'Bearer not-a-token' } });
  assert.equal(res.status, 200);
  assertHidden(await res.text(), 'bad token');
});
