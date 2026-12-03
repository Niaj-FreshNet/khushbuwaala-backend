import { Request, Response } from "express";
import catchAsync from "../../utils/catchAsync";
import AppError from "../../errors/AppError";
import httpStatus from "http-status";
import { prisma } from "../../../prisma/client";
import { dgepayGateway, innerReply, type DgepayReply } from "./checkout.service";
import { txnIdFrom } from "./dgepayStatus";
import { latestDgepayPaymentFor, verifyDgepayPayment } from "./dgepayVerify";
import { makeInvoice } from "./checkout.utils";
import { errorMessage, httpErrorOf } from '../../utils/errorInfo';
import { asAddress } from '../../types/records';
import type { Prisma } from '@prisma/client';
import { nextRef } from '../../utils/shortRef';

export const CheckoutController = {
  // ==========================================
  // DGePay Gateway Methods
  // ==========================================

  // POST /api/checkout/dgepay/create
  createDgepay: catchAsync(async (req: Request, res: Response) => {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      throw new AppError(httpStatus.BAD_REQUEST, "Invalid request body");
    }

    const { orderId, payToken } = req.body as { orderId?: string; payToken?: string };

    if (!orderId || typeof orderId !== "string") {
      throw new AppError(httpStatus.BAD_REQUEST, "orderId is required");
    }
    if (!payToken || typeof payToken !== "string") {
      throw new AppError(httpStatus.BAD_REQUEST, "payToken is required");
    }

    const order = await prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new AppError(httpStatus.NOT_FOUND, "Order not found");
    if (order.isPaid) throw new AppError(httpStatus.BAD_REQUEST, "Order already paid");

    if (!order.payToken || order.payToken !== payToken) {
      throw new AppError(httpStatus.UNAUTHORIZED, "Invalid payment token");
    }

    const callbackBase = process.env.DGEPAY_CALLBACK_BASE_URL;
    if (!callbackBase) {
      throw new AppError(httpStatus.INTERNAL_SERVER_ERROR, "DGEPAY_CALLBACK_BASE_URL missing");
    }

    // The return address stays exactly as registered with DGePay (it may be checked on their
    // side). The callback also accepts /callback/<our payment id> for a later switch.
    const redirect_url = `${callbackBase}/api/checkout/dgepay/callback`;
    const invoiceSafe = String(order.invoice || makeInvoice()).replace(/[^0-9a-zA-Z_-]/g, "").slice(0, 50);
    const amount = Number(order.amount);

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AppError(httpStatus.BAD_REQUEST, "Invalid order amount");
    }

    const rawPhone =
      asAddress(order.shipping).phone ||
      asAddress(order.billing).phone ||
      order.phone ||
      "01700000000";

    const cleanPhone = rawPhone.replace(/\D/g, "").slice(-11);

    // Numeric transaction ID
    const numericTxnId = `${Date.now()}${Math.floor(10000 + Math.random() * 90000)}`;

    const payment = await prisma.payment.create({
      data: {
        ref: await nextRef('payment'),
        orderId: order.id,
        amount: amount,
        provider: "DGEPAY",
        status: "INITIATED",
        gatewayInvoice: invoiceSafe,
        gatewayPaymentId: numericTxnId,
        gatewayStatus: "Initiated",
      },
    });

    try {
      const response = await dgepayGateway.initiatePayment({
        amount,
        redirect_url,
        unique_txn_id: numericTxnId,
        note: `Order Payment ${invoiceSafe}`,
        payee_information: {
          dial_code: "+88",
          phone_number: cleanPhone,
        },
        meta_data: {
          custom_field_1: String(order.id),
          custom_field_2: invoiceSafe,
          custom_field_3: String(payment.id),
        },
      });

      // ✅ Extracts webview_url from response.data.webview_url
      const inner = innerReply(response);
      const paymentUrl =
        inner?.webview_url ||
        response?.webview_url ||
        inner?.payment_url ||
        inner?.redirect_url ||
        response?.payment_url ||
        response?.redirect_url ||
        response?.url;

      if (!paymentUrl) {
        await prisma.payment.update({
          where: { id: payment.id },
          data: { status: "FAILED", gatewayResponse: response as Prisma.InputJsonValue },
        });

        const errorMsg =
          (Array.isArray(response?.error) ? response.error.join(", ") : null) ||
          response?.message ||
          inner?.message ||
          "DGePay payment initialization failed";

        throw new AppError(httpStatus.BAD_REQUEST, errorMsg);
      }

      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          gatewayResponse: response as Prisma.InputJsonValue,
        },
      });

      return res.status(200).json({
        success: true,
        paymentUrl,
        transactionId: numericTxnId,
      });
    } catch (err) {
      console.error("❌ DGePay Exception:", httpErrorOf(err).data || errorMessage(err));

      await prisma.payment.update({
        where: { id: payment.id },
        data: { status: "FAILED", gatewayResponse: httpErrorOf(err).data || errorMessage(err) },
      });

      throw new AppError(
        httpStatus.BAD_REQUEST,
        httpErrorOf(err).message || errorMessage(err) || "DGePay initialization error"
      );
    }
  }),

  // POST & GET /api/checkout/dgepay/callback[/:pid]
  // Where DGePay sends the customer back. Our own payment id is in the address we gave DGePay
  // (since 2026-12-03), so the payment is found whatever DGePay adds; the gateway's transaction
  // id (in the query, the body or its encrypted "data") is used for older payments. Whether the
  // payment went through is then asked from DGePay itself (verifyDgepayPayment).
  callbackDgepay: catchAsync(async (req: Request, res: Response) => {
    const site = process.env.CLIENT_URL || "https://khushbuwaala.com";
    const successUrl = process.env.DGEPAY_SUCCESS_REDIRECT || `${site}/thank-you`;
    const failUrl = process.env.DGEPAY_FAIL_REDIRECT || `${site}/error`;

    let decrypted: DgepayReply | undefined;
    const encrypted =
      (typeof req.body === "string" && req.body.length > 20 && req.body) ||
      (typeof req.query?.data === "string" && req.query.data.length > 20 && req.query.data) ||
      (req.body && typeof req.body === "object" && typeof (req.body as { data?: unknown }).data === "string" && String((req.body as { data: string }).data).length > 20 && (req.body as { data: string }).data) ||
      "";
    if (encrypted) {
      try { decrypted = dgepayGateway.decryptPayload(encrypted); } catch { /* not encrypted */ }
    }

    const pid = typeof req.params?.pid === "string" && /^[a-f0-9]{24}$/i.test(req.params.pid) ? req.params.pid : null;
    const txnId = txnIdFrom(req.query, req.body, decrypted);
    // What arrived, without values: so the shape DGePay uses can be seen in the logs.
    console.log(`[dgepay] callback ${req.method}: pid ${pid ? "yes" : "no"}, txn ${txnId ? "yes" : "no"}, query keys [${Object.keys(req.query || {}).join(",")}], body ${typeof req.body === "string" ? "text" : "keys [" + Object.keys(req.body || {}).join(",") + "]"}`);

    let payment = pid ? await prisma.payment.findUnique({ where: { id: pid } }) : null;
    if (!payment && txnId) {
      payment = await prisma.payment.findFirst({
        where: { provider: "DGEPAY", OR: [{ gatewayPaymentId: txnId }, ...(/^[a-f0-9]{24}$/i.test(txnId) ? [{ id: txnId }] : [])] },
      });
    }
    if (!payment) {
      return res.redirect(`${failUrl}?message=${pid || txnId ? "payment_not_found" : "missing_txn_id"}`);
    }

    const result = await verifyDgepayPayment(payment.id, "callback");
    const orderParam = payment.orderId ? `order=${payment.orderId}` : "";
    if (result.outcome === "paid") return res.redirect(`${successUrl}?${orderParam}&paid=1`);
    const message = result.outcome === "failed" ? "payment_failed" : result.outcome === "error" ? "verification_error" : "payment_pending";
    return res.redirect(`${failUrl}?message=${message}${orderParam ? "&" + orderParam : ""}`);
  }),

  // GET /api/checkout/dgepay/order-status/:orderId  (public)
  // For the thank-you and payment pages: is this order paid? Only what the customer already
  // knows: invoice number, amount, paid or not. The order id is long and unguessable.
  orderPaymentStatus: catchAsync(async (req: Request, res: Response) => {
    const id = String(req.params.orderId || "");
    if (!/^[a-f0-9]{24}$/i.test(id)) throw new AppError(httpStatus.NOT_FOUND, "Order not found");
    const order = await prisma.order.findUnique({ where: { id }, select: { id: true, invoice: true, amount: true, isPaid: true, method: true, status: true } });
    if (!order) throw new AppError(httpStatus.NOT_FOUND, "Order not found");
    const last = await latestDgepayPaymentFor(order.id);
    res.set("Cache-Control", "no-store");
    return res.status(200).json({
      success: true,
      data: {
        orderId: order.id,
        invoice: order.invoice,
        amount: order.amount,
        isPaid: order.isPaid,
        onlinePayment: !!last,
        // "checking" while DGePay has not given a final answer
        paymentState: order.isPaid ? "paid" : !last ? "none" : last.status === "FAILED" ? "failed" : "checking",
        canceled: String(order.status).toUpperCase() === "CANCELED",
      },
    });
  }),

  // POST /api/checkout/dgepay/verify/:orderId  (admin)
  // "Check payment" in the admin: asks DGePay now about the order's newest online payment.
  verifyOrderPayment: catchAsync(async (req: Request, res: Response) => {
    const id = String(req.params.orderId || "");
    if (!/^[a-f0-9]{24}$/i.test(id)) throw new AppError(httpStatus.NOT_FOUND, "Order not found");
    const last = await latestDgepayPaymentFor(id);
    if (!last) throw new AppError(httpStatus.NOT_FOUND, "This order has no online payment attempt.");
    const result = await verifyDgepayPayment(last.id, "admin");
    return res.status(200).json({ success: true, message: "Checked with DGePay", data: result });
  }),
};