import { Request, Response } from 'express';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { SaleServices } from './sales.service';
import { requireUser } from '../../utils/requestUser';
import { findExchangeable } from './exchange.service';

// Create a manual sale
const createSale = catchAsync(async (req: Request, res: Response) => {
  const payload = req.body;
  const userId = requireUser(req).id; // SALESMAN or ADMIN creating the sale
  const result = await SaleServices.createSale(payload, userId);

  sendResponse(res, {
    statusCode: result ? 200 : 400,
    success: !!result,
    message: result ? 'Sale added successfully' : 'Sale creation failed',
    data: result ?? null,
  });
});

// Get all sales (admin)
const getAllSales = catchAsync(async (req: Request, res: Response) => {
  const result = await SaleServices.getAllSales(req.query, req.user);
  sendResponse(res, {
    statusCode: result ? 200 : 400,
    success: true,
    message: 'All sales retrieved successfully',
    meta: result.meta,
    summary: result.summary,
    counts: result.counts,
    data: result.data,
  });
});

// Get sales for current salesman
const getMySales = catchAsync(async (req: Request, res: Response) => {
  const userId = requireUser(req).id;
  const result = await SaleServices.getMySales(userId, req.query);

  sendResponse(res, {
    statusCode: result ? 200 : 400,
    success: !!result,
    message: result ? 'Sales fetched successfully' : 'Failed to fetch sales',
    data: result ?? [],
  });
});

// Get Order By ID (Admin)

const getSaleById = catchAsync(async (req: Request, res: Response) => {
  const result = await SaleServices.getSaleById(req.params.id, req.user);
  sendResponse(res, {
    statusCode: result ? 200 : 400,
    success: !!result,
    message: result ? 'Sale retrieved successfully' : 'Failed to retrieve sale',
    data: result ?? null,
  });
});

// Get sales by customer phone or name
const getSalesByCustomer = catchAsync(async (req: Request, res: Response) => {
  const { phone } = req.params;
  const result = await SaleServices.getSalesByCustomer(phone, req.query);

  sendResponse(res, {
    statusCode: result ? 200 : 400,
    success: !!result,
    message: result ? 'Customer sales fetched successfully' : 'No sales found for this customer',
    data: result ?? [],
  });
});

// Earlier delivered items this customer could bring back in an exchange
const getExchangeable = catchAsync(async (req: Request, res: Response) => {
  const data = await findExchangeable(String(req.params.phone || ''));
  sendResponse(res, { statusCode: 200, success: true, message: 'Exchangeable items', data });
});

// Update sale status
const updateSaleStatus = catchAsync(async (req: Request, res: Response) => {
  const saleId = req.params.id;
  const payload = req.body; // e.g., { status: "DELIVERED" }
  const result = await SaleServices.updateSaleStatus(saleId, payload, req.user);

  sendResponse(res, {
    statusCode: result ? 200 : 400,
    success: !!result,
    message: result ? 'Sale status updated successfully' : 'Failed to update sale status',
    data: result ?? null,
  });
});

const updateSale = catchAsync(async (req: Request, res: Response) => {
  const result = await SaleServices.updateSale(req.params.id, req.body, req.user);
  sendResponse(res, {
    statusCode: result ? 200 : 400,
    success: !!result,
    message: result ? 'Sale updated successfully' : 'Failed to update sale',
    data: result ?? null,
  });
});

// Delete sale controller
const deleteSale = catchAsync(async (req: Request, res: Response) => {
  const result = await SaleServices.deleteSale(req.params.id);
  sendResponse(res, {
    statusCode: result ? 200 : 400,
    success: !!result,
    message: result ? 'Sale deleted successfully' : 'Failed to delete sale',
    data: result ?? null,
  });
});

// Sales analytics for admin
const getSalesAnalytics = catchAsync(async (req: Request, res: Response) => {
  const result = await SaleServices.getSalesAnalytics(req.query);

  sendResponse(res, {
    statusCode: result ? 200 : 400,
    success: !!result,
    message: result ? 'Sales analytics fetched successfully' : 'Failed to fetch analytics',
    data: result ?? {},
  });
});

export const SalesController = {
  createSale,
  getAllSales,
  getMySales,
  getSaleById,
  getSalesByCustomer,
  getExchangeable,
  updateSaleStatus,
  updateSale,
  deleteSale,
  getSalesAnalytics,
};
