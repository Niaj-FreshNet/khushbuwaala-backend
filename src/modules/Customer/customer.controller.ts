import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { CustomerServices } from './customer.service';

const ok = <T>(message: string, data: T) => ({ statusCode: httpStatus.OK, success: true, message, data });

const list = catchAsync(async (req, res) => {
  const { data, ...rest } = await CustomerServices.listCustomers(req.query);
  res.status(httpStatus.OK).json({ success: true, message: 'Customers', ...rest, data });
});
const getOne = catchAsync(async (req, res) => sendResponse(res, ok('Customer', await CustomerServices.getCustomer(String(req.params.id)))));
const update = catchAsync(async (req, res) => sendResponse(res, ok('Customer saved', await CustomerServices.updateCustomer(String(req.params.id), req.body ?? {}))));
const addNote = catchAsync(async (req, res) => sendResponse(res, ok('Note added', await CustomerServices.addNote(String(req.params.id), req.body ?? {}, req.user))));
const deleteNote = catchAsync(async (req, res) => sendResponse(res, ok('Note removed', await CustomerServices.deleteNote(String(req.params.noteId), req.user))));
const addFollowUp = catchAsync(async (req, res) => sendResponse(res, ok('Follow-up added', await CustomerServices.addFollowUp(String(req.params.id), req.body ?? {}, req.user))));
const updateFollowUp = catchAsync(async (req, res) => sendResponse(res, ok('Follow-up saved', await CustomerServices.updateFollowUp(String(req.params.followUpId), req.body ?? {}, req.user))));
const followUps = catchAsync(async (req, res) => sendResponse(res, ok('Follow-ups', await CustomerServices.listFollowUps(String(req.query.scope ?? 'due')))));
const setOffers = catchAsync(async (req, res) => sendResponse(res, ok('Saved', await CustomerServices.setOffers(String(req.params.id), req.body?.allow === true))));
const merge = catchAsync(async (req, res) => sendResponse(res, ok('Customers merged', await CustomerServices.mergeCustomers(String(req.params.id), String(req.body?.fromId ?? '')))));
const lookup = catchAsync(async (req, res) => sendResponse(res, ok('Customer', await CustomerServices.lookupByPhone(String(req.params.phone)))));

export const CustomerController = { list, getOne, update, addNote, deleteNote, addFollowUp, updateFollowUp, followUps, setOffers, merge, lookup };
