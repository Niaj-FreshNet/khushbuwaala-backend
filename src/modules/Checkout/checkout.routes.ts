import { Router } from "express";
import auth from "../../middlewares/auth";
import { CheckoutController } from "./checkout.controller";

const router = Router();

// DGePay Gateway Routes
router.post("/dgepay/create", auth("OPTIONAL"), CheckoutController.createDgepay);
router.all("/dgepay/callback", CheckoutController.callbackDgepay);
router.all("/dgepay/callback/:pid", CheckoutController.callbackDgepay);
router.get("/dgepay/order-status/:orderId", CheckoutController.orderPaymentStatus);
router.post("/dgepay/verify/:orderId", auth("ADMIN", "SUPER_ADMIN"), CheckoutController.verifyOrderPayment);

export const CheckoutRoutes = router;