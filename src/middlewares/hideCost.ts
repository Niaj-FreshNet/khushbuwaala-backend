import { NextFunction, Request, Response } from 'express';

/**
 * Cost prices are for the Super Admin only.
 *
 * Many reads include the whole product variant (`variant: true`), which carries `costPrice`, and a
 * sale with an exchange keeps the old sale's `unitCost` on the order. Instead of trimming every
 * query (and every future one), each JSON reply is cleaned here on its way out.
 */
const COST_KEYS = new Set(['costPrice', 'unitCost']);

export const withoutCost = (body: unknown): unknown => {
  const text = JSON.stringify(body, (key, value: unknown) => (COST_KEYS.has(key) ? undefined : value));
  return text === undefined ? body : JSON.parse(text);
};

const hideCost = (req: Request, res: Response, next: NextFunction) => {
  const send = res.json.bind(res);
  // req.user is read when the reply is sent: the route's auth() has set it by then
  res.json = (body?: unknown) => send(req.user?.role === 'SUPER_ADMIN' ? body : withoutCost(body));
  next();
};

export default hideCost;
