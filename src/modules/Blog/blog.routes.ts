import { Router } from 'express';
import auth from '../../middlewares/auth';
import { BlogController } from './blog.controller';
import { upload } from '../../utils/sendImageToCloudinary';

const router = Router();

// ---- fixed GET routes first (before /get-blog/:slug)
router.get('/get-all-blogs/admin', auth('SALESMAN', 'ADMIN', 'SUPER_ADMIN'), BlogController.getAllBlogsAdmin);
router.get('/admin/:id', auth('SALESMAN', 'ADMIN', 'SUPER_ADMIN'), BlogController.getBlogAdmin);
router.get('/get-all-blogs', BlogController.getAllBlogs);
router.get('/slugs', BlogController.getSlugs);
router.get('/for-product/:slug', BlogController.forProduct);

// ---- changes (staff)
router.post('/create-blog', auth('SALESMAN', 'ADMIN', 'SUPER_ADMIN'), upload.single('image'), BlogController.createBlog);
router.patch('/update-blog/:id', auth('SALESMAN', 'ADMIN', 'SUPER_ADMIN'), upload.single('image'), BlogController.updateBlog);
router.delete('/delete-blog/:id', auth('ADMIN', 'SUPER_ADMIN'), BlogController.deleteBlog);
// the AI drafts a Bangla version for staff to read; nothing is saved by this route
router.post('/admin/:id/bangla-draft', auth('ADMIN', 'SUPER_ADMIN'), BlogController.draftBangla);

// ---- parameterised public route last (?preview=<token> shows an unpublished post)
router.get('/get-blog/:slug', BlogController.getBlog);

export const BlogRoutes = router;
