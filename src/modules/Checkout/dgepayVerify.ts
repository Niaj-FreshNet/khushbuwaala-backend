// Confirming DGePay payments. One function decides, whoever asks: the customer coming back from
// the payment page, the shop pressing "Check payment" in the admin, or the check that runs every
// few minutes for payments whose customer never came back (closed the tab, lost the connection).
//
// The answer always comes from DGePay's own status check, never from what the browser brought
// back, so a forged callback cannot mark anything paid.
import type { Prisma } from '@prisma/client';
import { prisma } from '../../../prisma/client';
import { dgepayGateway } from './checkout.service';
import { classifyDgepayStatus, orderAfterPayment, type DgepayOutcome } from './dgepayStatus';
import { DiscountServices } from '../Discount/discount.service';
import { sendOrderConfirmationEmail, sendOrderNotificationToAdmin } from '../../helpers/emailSender/emails';
import { sendMetaCapiPurchase } from '../Order/order.service';
import { snapshotOrderCosts } from '../Finance/finance.service';
import { asAddress } from '../../types/records';
import { errorMessage } from '../../utils/errorInfo';

export type VerifyResult = {
  outcome: DgepayOutcome | 'not_found' | 'error';
  paymentId?: string;
  orderId?: string | null;
  invoice?: string | null;
  /** The order was already marked paid before this check (often by hand). */
  alreadyPaid?: boolean;
  detail?: string;
};

/** After a confirmed payment: emails, the Meta purchase event and the cost snapshot (as before). */
const afterConfirmed = (orderId: string) => {
  void (async () => {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: { select: { id: true, name: true, email: true, phone: true } },
        orderItems: { include: { product: true, variant: true } },
      },
    });
    if (!order) return;
    const ship = asAddress(order.shipping);
    const bill = asAddress(order.billing);
    const customerEmail = ship.email || bill.email || order.customer?.email || order.email;
    const customerPhone = ship.phone || bill.phone || order.customer?.phone || order.phone;

    if (customerEmail && !customerEmail.includes('@khushbuwaala.local')) {
      sendOrderConfirmationEmail(customerEmail, order).catch((e) => console.error('[dgepay] confirmation email:', errorMessage(e)));
    }
    const adminEmail = process.env.ADMIN_EMAIL || 'khushbuwaala@gmail.com';
    sendOrderNotificationToAdmin(adminEmail, {
      ...order,
      email: customerEmail || 'N/A',
      address: ship.address || order.address,
      district: ship.district || '',
      phone: customerPhone || 'N/A',
      date: new Date().toLocaleDateString('en-GB'),
      note: order.additionalNotes,
      cartItems: (order.orderItems || []).map((oi) => ({
        productName: oi.product?.name || 'Product',
        productImageUrls: oi.product?.primaryImage ? [oi.product.primaryImage] : [],
        size: oi.variant?.size ? `${oi.variant.size} ${oi.variant.unit || ''}`.trim() : 'Standard',
        quantity: oi.quantity,
        price: Number(oi.price || 0),
      })),
    }).catch((e) => console.error('[dgepay] admin email:', errorMessage(e)));

    sendMetaCapiPurchase(order, customerEmail ?? undefined, customerPhone ?? undefined).catch((e) =>
      console.error('[dgepay] Meta purchase event:', errorMessage(e))
    );
    snapshotOrderCosts(order.id).catch((e) => console.error('[dgepay] cost snapshot:', errorMessage(e)));
  })().catch((e) => console.error('[dgepay] after-payment tasks:', errorMessage(e)));
};

/** Ask DGePay about one payment and record the answer. Safe to call any number of times. */
export async function verifyDgepayPayment(paymentId: string, trigger: string): Promise<VerifyResult> {
  const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!payment || payment.provider !== 'DGEPAY') return { outcome: 'not_found' };
  const order = payment.orderId
    ? await prisma.order.findUnique({ where: { id: payment.orderId }, select: { id: true, invoice: true, isPaid: true, status: true, coupon: true } })
    : null;
  const base = { paymentId: payment.id, orderId: payment.orderId, invoice: order?.invoice ?? null };

  if (payment.status === 'COMPLETED') return { ...base, outcome: 'paid', alreadyPaid: true };

  let reply;
  try {
    reply = await dgepayGateway.checkTransactionStatus(payment.gatewayPaymentId || payment.id);
  } catch (err) {
    // Could not ask: nothing changes (the customer may well have paid).
    await prisma.payment
      .update({ where: { id: payment.id }, data: { gatewayStatus: 'VERIFY_ERROR', gatewayResponse: { error: errorMessage(err), trigger } } })
      .catch(() => {});
    console.error(`[dgepay] ${trigger}: could not check payment ${payment.id}:`, errorMessage(err));
    return { ...base, outcome: 'error', detail: errorMessage(err) };
  }

  const { outcome, words, amount } = classifyDgepayStatus(reply, payment.amount);
  console.log(`[dgepay] ${trigger}: payment ${payment.id} (order ${order?.invoice ?? '?'}) -> ${outcome} [${words.join('/') || 'no status'}${Number.isFinite(amount) ? ', ' + amount : ''}]`);
  const response = reply as Prisma.InputJsonValue;

  if (outcome === 'paid') {
    // Only the first caller that moves the payment to COMPLETED goes on (callback and timer can meet).
    const claimed = await prisma.payment.updateMany({
      where: { id: payment.id, status: { not: 'COMPLETED' } },
      data: {
        status: 'COMPLETED',
        gatewayStatus: 'COMPLETED',
        gatewayTrxId: String((reply?.data && typeof reply.data === 'object' ? reply.data.bank_txn_id || reply.data.dgepay_txn_id : reply?.bank_txn_id) || payment.gatewayPaymentId || ''),
        gatewayResponse: response,
      },
    });
    if (!claimed.count || !order) return { ...base, outcome: 'paid', alreadyPaid: true };

    const change = orderAfterPayment(order);
    if (!change) return { ...base, outcome: 'paid', alreadyPaid: true };

    await prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: order.id }, data: change });
      if (order.coupon) await DiscountServices.consumeDiscountUsageByCode(tx, order.coupon, order.id);
    });
    if (String(order.status).toUpperCase() === 'CANCELED') {
      console.warn(`[dgepay] order ${order.invoice} was CANCELLED but has now been paid online - needs a person`);
    }
    afterConfirmed(order.id);
    return { ...base, outcome: 'paid', alreadyPaid: false };
  }

  if (outcome === 'failed') {
    // The order is kept open: the customer can pay again or the shop can switch it to cash on
    // delivery. (It used to be cancelled at once, without returning its stock.)
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED', gatewayStatus: words[0] || 'FAILED', gatewayResponse: response } });
    return { ...base, outcome: 'failed' };
  }

  await prisma.payment.update({ where: { id: payment.id }, data: { gatewayStatus: 'PENDING_REVIEW', gatewayResponse: response } });
  return { ...base, outcome: 'unclear' };
}

/** The newest DGePay attempt for an order (the one a customer would have used). */
export async function latestDgepayPaymentFor(orderId: string) {
  return prisma.payment.findFirst({ where: { orderId, provider: 'DGEPAY' }, orderBy: { createdAt: 'desc' } });
}

// ── Check that runs by itself ──────────────────────────────────────────────────────────────
// Payments started in the last two days whose order is still unpaid are checked every 10 minutes
// (from 5 minutes after they started), so a payment is confirmed even if the customer never came
// back to the shop.
const RECHECK_EVERY_MS = 10 * 60 * 1000;
const WINDOW_MS = 48 * 60 * 60 * 1000;
const GRACE_MS = 5 * 60 * 1000;

let checking = false;
export async function recheckOpenDgepayPayments(trigger = 'timer') {
  if (checking) return;
  checking = true;
  try {
    const now = Date.now();
    const open = await prisma.payment.findMany({
      where: {
        provider: 'DGEPAY',
        status: 'INITIATED',
        createdAt: { gte: new Date(now - WINDOW_MS), lte: new Date(now - GRACE_MS) },
      },
      select: { id: true, orderId: true },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    for (const p of open) {
      if (!p.orderId) continue;
      const order = await prisma.order.findUnique({ where: { id: p.orderId }, select: { isPaid: true } });
      if (!order) continue;
      await verifyDgepayPayment(p.id, trigger);
    }
  } catch (err) {
    console.error('[dgepay] recheck failed:', errorMessage(err));
  } finally {
    checking = false;
  }
}

export const startDgepayRecheckSchedule = () => {
  if (process.env.NODE_ENV !== 'production' || process.env.DGEPAY_RECHECK === 'off' || !process.env.DGEPAY_BASE_URL) return;
  setTimeout(() => void recheckOpenDgepayPayments('startup'), 2 * 60 * 1000);
  setInterval(() => void recheckOpenDgepayPayments('timer'), RECHECK_EVERY_MS).unref();
  console.log('[dgepay] open payments re-checked every 10 minutes');
};
