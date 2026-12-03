// Account and shop emails. Their words and look are edited in the admin (Messages → Templates);
// the defaults are in modules/Messaging/messaging.defaults.ts. Order messages to customers go
// through the message queue instead (MessagingServices / onOrderPlaced / onOrderStatus).
import { sendAdminNewOrder, sendTemplatedEmail } from '../../modules/Messaging/messaging.service';
import { firstName } from '../../modules/Messaging/messaging.render';
import { errorMessage } from '../../utils/errorInfo';

const niceRole = (role: string) => role.toLowerCase().split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
const shopInbox = () => process.env.CONTACT_EMAIL || process.env.ADMIN_EMAIL || 'khushbuwaala@gmail.com';

export const sendVerificationEmail = (to: string, token: string) =>
  sendTemplatedEmail('account_verify.email', to, { verification_code: token });

export const sendWelcomeEmail = (to: string, name: string) =>
  sendTemplatedEmail('account_welcome.email', to, { customer_name: name, first_name: firstName(name) });

export const sendPasswordResetEmail = (to: string, resetURL: string) =>
  sendTemplatedEmail('password_reset.email', to, { reset_link: resetURL });

export const sendPasswordResetSuccessEmail = (to: string) => sendTemplatedEmail('password_reset_done.email', to, {});

export const sendPasswordChangeNotificationEmail = async (to: string, name?: string) => {
  if (!to) return;
  // non-blocking: a mail failure must not roll back the password change
  try {
    return await sendTemplatedEmail('password_changed.email', to, { customer_name: name || 'there' });
  } catch (error) {
    console.error('Failed to send password change alert email:', errorMessage(error));
  }
};

export const sendFeedbackEmail = (name: string, email: string, subject: string, message: string) =>
  sendTemplatedEmail('contact_form.email', shopInbox(), { customer_name: name, customer_email: email, subject, message });

/** Kept for the old call sites: the customer's order email now goes through the queue. */
export const sendOrderConfirmationEmail = async (_to: string, order: { id?: string }) => {
  if (!order?.id) return;
  const { onOrderPlaced } = await import('../../modules/Messaging/messaging.service');
  onOrderPlaced(order.id);
};

export const sendOrderNotificationToAdmin = (to: string, order: { invoice?: string | null }) =>
  order?.invoice ? sendAdminNewOrder(String(order.invoice), to) : Promise.resolve(null);

export const sendRoleApprovalEmail = async (to: string, name: string, role: string) => {
  try {
    return await sendTemplatedEmail('role_approved.email', to, { customer_name: name, role: niceRole(role), admin_link: 'https://admin.khushbuwaala.com' });
  } catch (error) {
    console.error('Failed to send role approval email:', errorMessage(error));
  }
};

export const sendRoleRejectionEmail = async (to: string, name: string, role: string) => {
  try {
    return await sendTemplatedEmail('role_rejected.email', to, { customer_name: name, role: niceRole(role) });
  } catch (error) {
    console.error('Failed to send role rejection email:', errorMessage(error));
  }
};
