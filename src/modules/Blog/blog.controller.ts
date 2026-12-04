import { Request, Response } from 'express';
import httpStatus from 'http-status';
import { z } from 'zod';
import AppError from '../../errors/AppError';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { requireUser } from '../../utils/requestUser';
import { BlogServices } from './blog.service';
import { BLOG_LIMITS, blogInput, blogUpdateInput } from './blog.pure';

/** A file uploaded the old way (multer) becomes the cover address. */
const uploadedImage = (req: Request): string | undefined =>
  req.file?.filename ? `${process.env.BACKEND_LIVE_URL}/Uploads/${req.file.filename}` : undefined;

const createBlog = catchAsync(async (req: Request, res: Response) => {
  const user = requireUser(req);
  const parsed = blogInput.safeParse({ ...req.body, imageUrl: uploadedImage(req) ?? req.body?.imageUrl });
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, `The article could not be saved: ${parsed.error.issues[0]?.path.join('.') || 'check the fields'}.`);
  const result = await BlogServices.createBlog(parsed.data, user);
  sendResponse(res, { statusCode: 201, success: true, message: 'Blog Created Successfully', data: result });
});

const updateBlog = catchAsync(async (req: Request, res: Response) => {
  const user = requireUser(req);
  const image = uploadedImage(req);
  const parsed = blogUpdateInput.safeParse(image ? { ...req.body, imageUrl: image } : req.body);
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, `The article could not be saved: ${parsed.error.issues[0]?.path.join('.') || 'check the fields'}.`);
  const result = await BlogServices.updateBlog(String(req.params.id), parsed.data, user);
  sendResponse(res, { statusCode: 200, success: true, message: 'Blog Updated Successfully', data: result });
});

const getAllBlogs = catchAsync(async (req: Request, res: Response) => {
  const result = await BlogServices.getAllBlogs(req.query);
  sendResponse(res, { statusCode: 200, success: true, message: 'Blogs Fetched Successfully', data: result });
});

const getSlugs = catchAsync(async (_req: Request, res: Response) => {
  const result = await BlogServices.getSlugs();
  sendResponse(res, { statusCode: 200, success: true, message: 'Blog addresses', data: result });
});

const forProduct = catchAsync(async (req: Request, res: Response) => {
  const result = await BlogServices.forProduct(String(req.params.slug).toLowerCase());
  sendResponse(res, { statusCode: 200, success: true, message: 'Articles for this product', data: result });
});

const getAllBlogsAdmin = catchAsync(async (req: Request, res: Response) => {
  const result = await BlogServices.getAllBlogsAdmin(req.query);
  sendResponse(res, { statusCode: 200, success: true, message: 'Admin Blogs Fetched Successfully', data: result });
});

const getBlogAdmin = catchAsync(async (req: Request, res: Response) => {
  const result = await BlogServices.getBlogAdmin(String(req.params.id));
  sendResponse(res, { statusCode: 200, success: true, message: 'Blog Fetched Successfully', data: result });
});

const getBlog = catchAsync(async (req: Request, res: Response) => {
  const result = await BlogServices.getBlog(String(req.params.slug), req.query.preview);
  if (!result) throw new AppError(404, 'Blog not found');
  // a preview of an unpublished post must never be kept by a cache
  if (result.preview) res.setHeader('Cache-Control', 'private, no-store');
  sendResponse(res, { statusCode: 200, success: true, message: 'Blog Fetched Successfully', data: result });
});

const deleteBlog = catchAsync(async (req: Request, res: Response) => {
  const result = await BlogServices.deleteBlog(String(req.params.id));
  sendResponse(res, { statusCode: 200, success: true, message: 'Blog Deleted Successfully', data: result });
});

const draftInput = z.object({ note: z.string().max(BLOG_LIMITS.note).optional() });

const draftBangla = catchAsync(async (req: Request, res: Response) => {
  const user = requireUser(req);
  const parsed = draftInput.safeParse(req.body ?? {});
  if (!parsed.success) throw new AppError(httpStatus.BAD_REQUEST, 'The note is too long.');
  const result = await BlogServices.draftBangla(String(req.params.id), parsed.data.note, user);
  sendResponse(res, { statusCode: 200, success: true, message: 'Bangla draft ready for review', data: result });
});

export const BlogController = {
  createBlog,
  getAllBlogs,
  getAllBlogsAdmin,
  getBlog,
  getBlogAdmin,
  getSlugs,
  forProduct,
  updateBlog,
  deleteBlog,
  draftBangla,
};
