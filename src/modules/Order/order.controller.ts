import httpStatus from 'http-status';
import crypto from "crypto";
import AppError from '../../errors/AppError';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { OrderServices } from './order.service';
import { ORDER_ERROR_MESSAGES } from './order.constant';
import { requireUser } from '../../utils/requestUser';
import type { DashboardType } from './order.interface';

// Create Order (Customer OR Guest)
// Create Order (Customer OR Guest)
const createOrder = catchAsync(async (req, res) => {
  const payToken = crypto.randomBytes(24).toString("hex");
  const userId = req.user?.id || null; // Optional Auth user
  const {
    cartItemIds,
    items, // 👈 1. ADD THIS LINE
    amount,
    isPaid,
    method,
    saleType,
    shippingCost,
    additionalNotes,
    shippingAddress,
    billingAddress,
    orderSource,
    customerInfo,
    coupon,
    discountAmount,
  } = req.body;

  // Validation
  if (!cartItemIds || !Array.isArray(cartItemIds) || cartItemIds.length === 0) {
    throw new AppError(httpStatus.BAD_REQUEST, ORDER_ERROR_MESSAGES.EMPTY_ORDER);
  }
  if (!amount || amount <= 0) {
    throw new AppError(httpStatus.BAD_REQUEST, ORDER_ERROR_MESSAGES.TOTAL_AMOUNT_INVALID);
  }

  // ✅ Build payload
  const payload = {
    customerId: userId,
    payToken,
    amount,
    isPaid: isPaid || false,
    method,
    orderSource: orderSource || 'WEBSITE',
    cartItemIds,
    items: items || [], // 👈 2. ADD THIS LINE
    customerInfo: customerInfo || null,
    saleType,
    shippingCost,
    additionalNotes,
    shippingAddress,
    billingAddress,
    coupon: coupon || null,
    discountAmount: Number(discountAmount || 0),
  };

  // ✅ Create order through service
  const result = await OrderServices.createOrderWithCartItems(payload);

  sendResponse(res, {
    statusCode: httpStatus.CREATED,
    success: true,
    message: 'Order created successfully',
    data: result,
  });
});

// Get All Orders (Admin)
const getAllOrders = catchAsync(async (req, res) => {
  const user = req.user;
  const result = await OrderServices.getAllOrders(req.query, user);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Orders retrieved successfully',
    meta: result.meta,
    summary: result.summary,
    counts: result.counts,
    data: result.data,
  });
});

// Get Order By ID (Admin)
const getOrderById = catchAsync(async (req, res) => {
  const user = req.user;
  const { id } = req.params;
  const result = await OrderServices.getOrderById(id, user);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Order retrieved successfully',
    data: result,
  });
});

// Get User Orders (Admin view)
const getUserOrders = catchAsync(async (req, res) => {
  const result = await OrderServices.getUserOrders(req.params.id, req.query);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Orders fetched successfully',
    data: result,
  });
});

// Update Order Status (Admin)
const updateOrderStatus = catchAsync(async (req, res) => {
  const result = await OrderServices.updateOrderStatus(req.params.id, req.body);

  if (!result) throw new AppError(httpStatus.BAD_REQUEST, ORDER_ERROR_MESSAGES.STATUS_UPDATE_FAILED);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Order status updated successfully',
    data: result,
  });
});

// Update Payment Status (Admin)
const updatePaymentStatus = catchAsync(async (req, res) => {
  const { id } = req.params;
  const { isPaid } = req.body;

  const result = await OrderServices.updatePaymentStatus(id, { isPaid });

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Payment status updated successfully',
    data: result,
  });
});

const updateOrder = catchAsync(async (req, res) => {
  const { id } = req.params;

  // all editable fields come from body
  const result = await OrderServices.updateOrder(id, req.body, req.user);

  if (!result) throw new AppError(httpStatus.BAD_REQUEST, 'Order update failed');

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Order updated successfully',
    data: result,
  });
});

// Get Logged-in User Orders
const getMyOrders = catchAsync(async (req, res) => {
  const userId = requireUser(req).id;
  const result = await OrderServices.getMyOrders(userId, req.query);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Orders fetched successfully',
    data: result,
  });
});

// Get Logged-in User Single Order
const getMyOrderByID = catchAsync(async (req, res) => {
  const userId = requireUser(req).id;
  const result = await OrderServices.getMyOrder(userId, req.params.id);

  if (!result) throw new AppError(httpStatus.NOT_FOUND, ORDER_ERROR_MESSAGES.NOT_FOUND);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Order fetched successfully',
    data: result,
  });
});

// Get All Customers (Admin)
const getAllCustomers = catchAsync(async (req, res) => {
  const result = await OrderServices.getAllCustomers(req.query);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Customers fetched successfully',
    data: result,
  });
});

// ?type=all|website|manual (anything else = all)
const dashType = (v: unknown): DashboardType => (v === "website" || v === "manual" ? v : "all");

export const getDashboardMetrics = catchAsync(async (req, res) => {
  const type = dashType(req.query.type);
  const data = await OrderServices.getDashboardMetrics(type);

  sendResponse(res, { statusCode: 200, success: true, message: "OK", data });
});

export const getWeeklySalesOverview = catchAsync(async (req, res) => {
  const type = dashType(req.query.type);
  const data = await OrderServices.getWeeklySalesOverview(type);

  sendResponse(res, { statusCode: 200, success: true, message: "OK", data });
});

export const getMonthlySalesOverview = catchAsync(async (req, res) => {
  const type = dashType(req.query.type);
  const year = req.query.year ? Number(req.query.year) : undefined;
  const month = req.query.month ? Number(req.query.month) : undefined;

  const data = await OrderServices.getMonthlySalesOverview(type, year, month);

  sendResponse(res, { statusCode: 200, success: true, message: "OK", data });
});

const trackOrders = catchAsync(async (req, res) => {
  const { query } = req.params;
  const bodyPhone: unknown = (req.body as { phone?: unknown } | undefined)?.phone;
  const phone = typeof bodyPhone === "string" ? bodyPhone : undefined;
  const result = await OrderServices.trackOrders(query, phone);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Orders fetched successfully",
    data: result,
  });
});

const deleteOrder = catchAsync(async (req, res) => {
  const { id } = req.params;
  const result = await OrderServices.deleteOrder(id);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Order deleted successfully',
    data: result,
  });
});

export const OrderController = {
  createOrder,
  getAllOrders,
  getOrderById,
  getUserOrders,
  updateOrderStatus,
  updatePaymentStatus,
  updateOrder,
  getMyOrders,
  getMyOrderByID,
  getAllCustomers,
  getDashboardMetrics,
  getWeeklySalesOverview,
  getMonthlySalesOverview,
  trackOrders,
  deleteOrder,
};
