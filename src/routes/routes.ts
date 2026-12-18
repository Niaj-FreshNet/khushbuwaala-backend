import { ConsultantRoutes } from '../modules/Consultant/consultant.routes';
import { HomeVisitRoutes } from '../modules/HomeVisit/homeVisit.routes';
import express from 'express';
import { AuthRoutes } from '../modules/Auth/auth.routes';
import { CategoryRoutes } from '../modules/Category/category.routes';
import { BlogRoutes } from '../modules/Blog/blog.routes';
import { ContactRoutes } from '../modules/contact/contact.routes';
import { MaterialRoutes } from '../modules/Material/material.routes';
import { ProductRoutes } from '../modules/Product/product.routes';
import { ProductBanglaRoutes } from '../modules/Product/product.bangla';
import { UserRoutes } from '../modules/User/user.routes';
import { PaymentRoutes } from '../modules/Payment/payment.routes';
import { OrderRoutes } from '../modules/Order/order.routes';
import { ReviewRoutes } from '../modules/Review/review.routes';
import { OverviewRoutes } from '../modules/overview/overview.routes';
import { SalesRoutes } from '../modules/Sales/sales.routes';
import { ExpenseRoutes } from '../modules/Expense/expense.route';
import { CartItemRoutes } from '../modules/Cart/cart.routes';
import { FragranceRoutes } from '../modules/Fragrance/fragrance.routes';
import { DiscountRoutes } from '../modules/Discount/discount.routes';
import { CheckoutRoutes } from '../modules/Checkout/checkout.routes';
import { SteadfastRoutes } from '../modules/Steadfast/steadfast.routes';
import { FinanceRoutes } from '../modules/Finance/finance.routes';
import { InvestorRoutes } from '../modules/Investor/investor.routes';
import { DiscoveryRoutes } from '../modules/Discovery/discovery.routes';
import { WishlistRoutes } from '../modules/Wishlist/wishlist.routes';
import { CustomerRoutes } from '../modules/Customer/customer.routes';
import { StorefrontRoutes } from '../modules/Storefront/storefront.routes';
import { AiRoutes } from '../modules/Ai/ai.routes';
import { ScentReviewRoutes } from '../modules/ScentReview/scentReview.routes';
import { ProductStudioRoutes } from '../modules/ProductStudio/productStudio.routes';
import { MessagingRoutes } from '../modules/Messaging/messaging.routes';

const router = express.Router();

const moduleRoutes = [
  {
    path: '/auth',
    route: AuthRoutes,
  },
  {
    path: '/category',
    route: CategoryRoutes,
  },
  {
    path: '/materials',
    route: MaterialRoutes,
  },
  {
    path: '/fragrances',
    route: FragranceRoutes,
  },
  {
    // Bangla text of a product (save, AI draft); before the product routes so '/bangla/...' is never read as a product id
    path: '/products',
    route: ProductBanglaRoutes,
  },
  {
    path: '/products',
    route: ProductRoutes,
  },
  {
    path: '/blog',
    route: BlogRoutes,
  },
  {
    path: '/contact',
    route: ContactRoutes,
  },
  {
    path: '/user',
    route: UserRoutes,
  },
  {
    path: '/payment',
    route: PaymentRoutes,
  },
  {
    path: '/cart',
    route: CartItemRoutes,
  },
  {
    path: '/order',
    route: OrderRoutes,
  },
  {
    path: '/review',
    route: ReviewRoutes,
  },
  {
    path: '/overview',
    route: OverviewRoutes,
  },

  {
    path: '/sales',
    route: SalesRoutes,
  },
  {
    path: '/expenses',
    route: ExpenseRoutes,
  },
  {
    path: '/discount',
    route: DiscountRoutes,
  },
  {
    path: '/checkout',
    route: CheckoutRoutes,
  },
  {
    path: '/steadfast',
    route: SteadfastRoutes,
  },
  {
    path: '/finance',
    route: FinanceRoutes,
  },
  {
    path: '/investor',
    route: InvestorRoutes,
  },
  {
    path: '/discover',
    route: DiscoveryRoutes,
  },
  {
    path: '/wishlist',
    route: WishlistRoutes,
  },
  {
    path: '/customers',
    route: CustomerRoutes,
  },
  {
    path: '/storefront',
    route: StorefrontRoutes,
  },
  {
    path: '/ai',
    route: AiRoutes,
  },
  {
    path: '/messages',
    route: MessagingRoutes,
  },
  {
    path: '/scent-reviews',
    route: ScentReviewRoutes,
  },
  {
    path: '/product-studio',
    route: ProductStudioRoutes,
  },
  {
    path: '/consultant',
    route: ConsultantRoutes,
  },
  {
    path: '/home-visits',
    route: HomeVisitRoutes,
  },
];
moduleRoutes.forEach((route) => router.use(route.path, route.route));

export default router;
