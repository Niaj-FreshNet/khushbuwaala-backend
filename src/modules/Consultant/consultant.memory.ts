// What the scent guide remembers about someone who comes back. Only their own things: for an account its
// first name, orders, wishlist and earlier talks; for a guest the earlier talks made on the same device.
// Never a phone number, an address, an email or an amount paid.
import { prisma } from '../../../prisma/client';
import { dhakaYmd } from '../Ai/ai.pure';
import type { Catalogue } from './consultant.catalogue';
import { firstName, sizeText, type Remembered } from './consultant.pure';

const STATUS: Record<string, string> = {
  PENDING: 'received, waiting to be confirmed',
  PROCESSING: 'being prepared',
  SHIPPED: 'with the courier',
  DELIVERED: 'delivered',
  COMPLETED: 'delivered',
  CANCELED: 'cancelled',
  RETURNED: 'returned',
};

/** Chats this person may see and continue: their account's, or (as a guest) this device's that belong to no account. */
export const ownChats = (visitorId: string, userId?: string | null) => (userId ? { OR: [{ userId }, { visitorId, userId: null }] } : { visitorId, userId: null });

/** The last few orders of an account, newest first. */
export const ordersOf = async (userId: string) => {
  const rows = await prisma.order.findMany({
    where: { customerId: userId },
    orderBy: { orderTime: 'desc' },
    take: 6,
    select: { invoice: true, status: true, orderTime: true, orderItems: { select: { size: true, unit: true, product: { select: { name: true, slug: true } } } } },
  });
  return rows.map((o) => ({
    invoice: o.invoice,
    when: dhakaYmd(o.orderTime),
    status: STATUS[o.status] ?? 'received',
    // an old order whose status was never closed is not "on its way"
    open: ['PENDING', 'PROCESSING', 'SHIPPED'].includes(o.status) && Date.now() - o.orderTime.getTime() < 30 * 86_400_000,
    kept: !['CANCELED', 'RETURNED'].includes(o.status),
    items: o.orderItems.filter((i) => i.product).map((i) => ({ name: i.product!.name.trim(), slug: i.product!.slug, size: sizeText(i.size, i.unit) })),
  }));
};

export const remember = async (visitorId: string, userId: string | null, currentChat: string | null, cat: Catalogue): Promise<Remembered> => {
  const [user, orders, saved, chats] = await Promise.all([
    userId ? prisma.user.findUnique({ where: { id: userId }, select: { name: true } }) : null,
    userId ? ordersOf(userId) : [],
    userId ? prisma.wishlist.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 8, select: { productId: true } }) : [],
    prisma.consultantChat.findMany({
      where: { AND: [ownChats(visitorId, userId), ...(currentChat ? [{ id: { not: currentChat } }] : [])] },
      orderBy: { updatedAt: 'desc' },
      take: 3,
      select: { id: true, picks: true, updatedAt: true },
    }),
  ]);
  const said = chats.length
    ? await prisma.consultantMessage.findMany({
        where: { chatId: { in: chats.map((c) => c.id) }, OR: [{ role: 'USER' }, { rating: { not: null } }] },
        orderBy: { at: 'desc' },
        take: 40,
        select: { chatId: true, role: true, text: true, rating: true, picks: true },
      })
    : [];
  const all = [...cat.items, ...cat.gifts];
  const byId = new Map(all.map((p) => [p.id, p.name]));
  const bySlug = new Map(all.map((p) => [p.slug, p.name]));
  const names = (slugs: string[]) => slugs.map((s) => bySlug.get(s)).filter((n): n is string => !!n);
  return {
    name: firstName(user?.name),
    orders: orders.map((o) => ({ invoice: o.invoice, when: o.when, status: o.status, items: o.items.map((i) => `${i.name}${i.size ? ` ${i.size}` : ''}`) })),
    saved: saved.map((w) => byId.get(w.productId)).filter((n): n is string => !!n),
    talks: chats
      .map((c) => {
        const mine = said.filter((m) => m.chatId === c.id);
        return {
          when: dhakaYmd(c.updatedAt),
          asked: mine.filter((m) => m.role === 'USER').slice(0, 5).reverse().map((m) => m.text.replace(/\s+/g, ' ').slice(0, 160)),
          shown: names(c.picks.slice(-5)),
          disliked: names(mine.filter((m) => m.rating === -1).flatMap((m) => m.picks)).slice(0, 4),
        };
      })
      .filter((t) => t.asked.length || t.shown.length),
  };
};
