// The starting text of every customer and shop message. These are only the defaults: the owner
// edits each one in the admin (Messages → Templates), the edited copy is kept in
// `message_templates` and always wins. "Reset to default" brings back the text here.
//
// Variables are written {like_this}. Which ones a template can use is listed in VARIABLES.
// Email bodies are plain text with light formatting (see messaging.render.ts):
//   a blank line starts a new paragraph, **bold**, lines starting "- " become a list,
//   and a line with only {items_table} / {order_summary} / {coupon_box} becomes that block.

export type Channel = 'EMAIL' | 'SMS' | 'WHATSAPP';
export const CHANNELS: Channel[] = ['EMAIL', 'SMS', 'WHATSAPP'];

export type TemplateGroup = 'ORDER' | 'PROMOTION' | 'ACCOUNT' | 'SHOP';

export type TemplateDef = {
  key: string; // `${event}.${channel.toLowerCase()}`
  event: string;
  channel: Channel;
  group: TemplateGroup;
  name: string;
  when: string; // when it is used, in plain words
  subject?: string;
  preheader?: string;
  heading?: string;
  body: string;
  buttonText?: string;
  buttonUrl?: string;
  footer?: string;
  /** customer messages that are not about an order they placed (promotions) get an unsubscribe line */
  marketing?: boolean;
  /** sent to the shop, not to a customer */
  internal?: boolean;
};

const ORDER_VARS = [
  'customer_name', 'first_name', 'invoice', 'order_total', 'order_date', 'items', 'item_count', 'payment_method', 'payment_status',
  'shipping_address', 'phone', 'tracking_code', 'tracking_link', 'track_order_link', 'courier', 'review_link',
  'facebook_review_link', 'google_review_link',
];
const SHOP_VARS = ['shop_name', 'shop_phone', 'shop_whatsapp', 'shop_email', 'website', 'facebook_page', 'instagram'];

/** Which {variables} each event can use (shown in the editor as tap-to-insert chips). */
export const VARIABLES: Record<string, string[]> = {
  order_placed: [...ORDER_VARS, ...SHOP_VARS, 'items_table', 'order_summary'],
  order_confirm_request: [...ORDER_VARS, ...SHOP_VARS],
  order_confirmed: [...ORDER_VARS, ...SHOP_VARS],
  order_shipped: [...ORDER_VARS, ...SHOP_VARS, 'items_table'],
  order_delivered: [...ORDER_VARS, ...SHOP_VARS],
  order_canceled: [...ORDER_VARS, ...SHOP_VARS],
  promotion: ['customer_name', 'first_name', 'coupon_code', 'coupon_box', 'unsubscribe_link', ...SHOP_VARS],
  account_verify: ['customer_name', 'verification_code', ...SHOP_VARS],
  account_welcome: ['customer_name', 'first_name', ...SHOP_VARS],
  password_reset: ['reset_link', ...SHOP_VARS],
  password_reset_done: [...SHOP_VARS],
  password_changed: ['customer_name', ...SHOP_VARS],
  role_approved: ['customer_name', 'role', 'admin_link', ...SHOP_VARS],
  role_rejected: ['customer_name', 'role', ...SHOP_VARS],
  contact_form: ['customer_name', 'customer_email', 'subject', 'message', ...SHOP_VARS],
  admin_new_order: [...ORDER_VARS, 'customer_email', 'note', 'admin_order_link', 'items_table', 'order_summary', ...SHOP_VARS],
};

/** Example values for previews and test messages. */
export const SAMPLE_VALUES: Record<string, string> = {
  customer_name: 'Rahim Uddin',
  first_name: 'Rahim',
  invoice: '482913',
  order_total: '৳1,450',
  order_date: '4 Dec 2026',
  items: 'Kathgolap 12 ml × 1, Oud Al Layl 6 ml × 2',
  item_count: '3',
  payment_method: 'Cash on delivery',
  payment_status: 'Due',
  shipping_address: 'House 12, Road 5, Dhanmondi, Dhaka',
  phone: '01700000000',
  tracking_code: 'SF4K9X2M1',
  tracking_link: 'https://steadfast.com.bd/t/SF4K9X2M1',
  track_order_link: 'https://khushbuwaala.com/track-order?query=482913',
  courier: 'Steadfast',
  review_link: 'https://khushbuwaala.com/review?order=482913',
  facebook_review_link: 'https://www.facebook.com/khushbuwaala/reviews',
  google_review_link: '',
  coupon_code: 'EID15',
  verification_code: '482913',
  reset_link: 'https://khushbuwaala.com/reset-password?token=example',
  role: 'Salesman',
  admin_link: 'https://admin.khushbuwaala.com',
  customer_email: 'rahim@example.com',
  subject: 'Question about an attar',
  message: 'Do you have Kathgolap in 25 ml?',
  note: 'Please deliver on Saturday',
  admin_order_link: 'https://admin.khushbuwaala.com/orders?q=482913',
};

const T = (d: Omit<TemplateDef, 'key'>): TemplateDef => ({ ...d, key: `${d.event}.${d.channel.toLowerCase()}` });

export const DEFAULT_TEMPLATES: TemplateDef[] = [
  // ── Orders ────────────────────────────────────────────────────────────────────────────────
  T({
    event: 'order_placed', channel: 'EMAIL', group: 'ORDER', name: 'Order received',
    when: 'Right after a website order is placed (or paid online).',
    subject: 'Order confirmed - #{invoice}',
    preheader: 'Thank you for your order. Here are the details.',
    heading: 'Thank you for your order, {first_name}',
    body: 'We have received your order **#{invoice}** and our team is preparing it now.\n\n{items_table}\n\n{order_summary}\n\nWe will send you the tracking link as soon as the parcel is handed to the courier.',
    buttonText: 'Track your order', buttonUrl: '{track_order_link}',
    footer: 'Questions about your order? Just reply to this email or WhatsApp us at {shop_whatsapp}.',
  }),
  T({
    event: 'order_placed', channel: 'SMS', group: 'ORDER', name: 'Order received',
    when: 'Right after a website order is placed.',
    body: 'Dear {first_name}, your {shop_name} order #{invoice} ({order_total}) is received. Track: {track_order_link}',
  }),
  T({
    event: 'order_placed', channel: 'WHATSAPP', group: 'ORDER', name: 'Order received',
    when: 'Right after a website order is placed.',
    body: 'Assalamu Alaikum {first_name}.\n\nThank you for ordering from {shop_name}! Your order #{invoice} ({order_total}) is received:\n{items}\n\nTrack your order here:\n{track_order_link}',
  }),
  T({
    event: 'order_confirm_request', channel: 'WHATSAPP', group: 'ORDER', name: 'Ask to confirm',
    when: 'Sent by staff from an order (Message button) to confirm a website order.',
    body: "Assalamu Alaikum.\n\nThank you for ordering from {shop_name}! We are reaching out to confirm your order (Order ID: {invoice}), which was placed recently on our website.\n\nPlease reply to confirm. Delivery takes 1-2 days inside Dhaka and 2-3 days outside Dhaka, Insha'Allah.\n\nTrack your order here:\n{track_order_link}",
  }),
  T({
    event: 'order_confirm_request', channel: 'SMS', group: 'ORDER', name: 'Ask to confirm',
    when: 'Sent by staff from an order (Message button).',
    body: 'Dear {first_name}, please reply to confirm your {shop_name} order #{invoice} ({order_total}). Track: {track_order_link}',
  }),
  T({
    event: 'order_confirmed', channel: 'WHATSAPP', group: 'ORDER', name: 'Order confirmed',
    when: 'Sent by staff from an order (Message button) after the customer confirms.',
    body: "Thank you for reaching out to {shop_name}! Your order (Order ID: {invoice}) is now confirmed.\n\nDelivery takes 1-2 days inside Dhaka and 2-3 days outside Dhaka, Insha'Allah.\n\nTrack your order here:\n{track_order_link}",
  }),
  T({
    event: 'order_confirmed', channel: 'SMS', group: 'ORDER', name: 'Order confirmed',
    when: 'Sent by staff from an order (Message button).',
    body: 'Dear {first_name}, your {shop_name} order #{invoice} is confirmed. Delivery: 1-2 days in Dhaka, 2-3 days outside. Track: {track_order_link}',
  }),
  T({
    event: 'order_shipped', channel: 'EMAIL', group: 'ORDER', name: 'Order shipped',
    when: 'Automatically, when an order turns Shipped (booked with the courier).',
    subject: 'Your order #{invoice} is on the way',
    preheader: 'Your parcel has been handed to {courier}.',
    heading: 'Your order is on the way!',
    body: 'Dear {first_name},\n\nGood news: your order **#{invoice}** has been handed to **{courier}** and is on its way to you.\n\n- Tracking code: **{tracking_code}**\n- Amount to pay: **{order_total}** ({payment_status})\n- Delivery to: {shipping_address}\n\nInside Dhaka it usually arrives in 1-2 days, outside Dhaka in 2-3 days. The rider will call you before delivery.\n\n{items_table}',
    buttonText: 'Track your parcel', buttonUrl: '{tracking_link}',
    footer: 'Need to change anything? WhatsApp us at {shop_whatsapp}.',
  }),
  T({
    event: 'order_shipped', channel: 'SMS', group: 'ORDER', name: 'Order shipped',
    when: 'Automatically, when an order turns Shipped.',
    body: 'Dear {first_name}, your {shop_name} order #{invoice} is shipped via {courier}. Pay {order_total} on delivery. Track: {tracking_link}',
  }),
  T({
    event: 'order_shipped', channel: 'WHATSAPP', group: 'ORDER', name: 'Order shipped',
    when: 'Automatically, when an order turns Shipped.',
    body: "Assalamu Alaikum {first_name}.\n\nYour {shop_name} order #{invoice} has been shipped via {courier} and will reach you soon, Insha'Allah.\n\nTracking code: {tracking_code}\nAmount: {order_total} ({payment_status})\n\nTrack your parcel:\n{tracking_link}\n\nThe rider will call you before delivery.",
  }),
  T({
    event: 'order_delivered', channel: 'EMAIL', group: 'ORDER', name: 'Delivered: thank you & review',
    when: 'Automatically, a set time after an order is delivered (Messages → Automations).',
    subject: 'How do you like your fragrance, {first_name}?',
    preheader: 'A minute of your time helps other fragrance lovers.',
    heading: 'Thank you for choosing {shop_name}',
    body: 'Dear {first_name},\n\nWe hope your order **#{invoice}** reached you safely and that you are enjoying it.\n\nYour opinion means a lot to us and helps other customers choose. Could you spare a minute to share your experience?\n\n- Review on our website: {review_link}\n- Review on our Facebook page: {facebook_review_link}\n\nIf anything was not right, just reply to this email and we will make it right.',
    buttonText: 'Write a review', buttonUrl: '{review_link}',
  }),
  T({
    event: 'order_delivered', channel: 'SMS', group: 'ORDER', name: 'Delivered: thank you & review',
    when: 'Automatically, after delivery.',
    body: 'Thank you for shopping at {shop_name}, {first_name}! Please share your experience: {review_link}',
  }),
  T({
    event: 'order_delivered', channel: 'WHATSAPP', group: 'ORDER', name: 'Delivered: thank you & review',
    when: 'Automatically, after delivery.',
    body: 'Assalamu Alaikum {first_name}.\n\nThank you for shopping at {shop_name}! We hope you are enjoying your order #{invoice}.\n\nCould you spare a minute to share your experience? It helps us a lot:\n\nWebsite review: {review_link}\nFacebook review: {facebook_review_link}\n\nIf anything was not right, just reply here.',
  }),
  T({
    event: 'order_canceled', channel: 'EMAIL', group: 'ORDER', name: 'Order cancelled',
    when: 'Automatically, when an order is cancelled (off unless switched on).',
    subject: 'Your order #{invoice} was cancelled',
    heading: 'Your order was cancelled',
    body: 'Dear {first_name},\n\nYour order **#{invoice}** has been cancelled. If you paid online, the money will be returned to the same account.\n\nIf this was a mistake or you would like to order again, just reply to this email or WhatsApp us at {shop_whatsapp}.',
    buttonText: 'Visit the shop', buttonUrl: '{website}',
  }),
  T({
    event: 'order_canceled', channel: 'SMS', group: 'ORDER', name: 'Order cancelled',
    when: 'Automatically, when an order is cancelled (off unless switched on).',
    body: 'Dear {first_name}, your {shop_name} order #{invoice} has been cancelled. Questions? WhatsApp {shop_whatsapp}',
  }),
  T({
    event: 'order_canceled', channel: 'WHATSAPP', group: 'ORDER', name: 'Order cancelled',
    when: 'Automatically, when an order is cancelled (off unless switched on).',
    body: 'Assalamu Alaikum {first_name}. Your {shop_name} order #{invoice} has been cancelled. If this was a mistake or you would like to order again, just reply here.',
  }),

  // ── Promotions (the starting text of a new promotion) ─────────────────────────────────────
  T({
    event: 'promotion', channel: 'EMAIL', group: 'PROMOTION', name: 'Promotion', marketing: true,
    when: 'The starting text when you create an email promotion.',
    subject: 'A special gift for you, {first_name}',
    preheader: 'Use your code before it ends.',
    heading: 'Something special for you',
    body: 'Dear {first_name},\n\nAs one of our valued customers, here is a special offer from {shop_name}.\n\n{coupon_box}\n\nUse the code at checkout on our website.',
    buttonText: 'Shop now', buttonUrl: '{website}',
  }),
  T({
    event: 'promotion', channel: 'SMS', group: 'PROMOTION', name: 'Promotion', marketing: true,
    when: 'The starting text when you create an SMS promotion.',
    body: '{shop_name}: special offer for you! Use code {coupon_code} at {website}',
  }),
  T({
    event: 'promotion', channel: 'WHATSAPP', group: 'PROMOTION', name: 'Promotion', marketing: true,
    when: 'The starting text when you create a WhatsApp promotion.',
    body: 'Assalamu Alaikum {first_name}.\n\nA special offer from {shop_name} for you: use code *{coupon_code}* at checkout.\n\nShop now: {website}',
  }),

  // ── Account emails ────────────────────────────────────────────────────────────────────────
  T({
    event: 'account_verify', channel: 'EMAIL', group: 'ACCOUNT', name: 'Verify your email',
    when: 'When someone creates an account.',
    subject: 'Verify your {shop_name} account',
    heading: 'Verify your account',
    body: 'Welcome to {shop_name}. Please confirm your email address with this code:\n\n**{verification_code}**\n\nThe code expires in 15 minutes. If you did not create an account, you can ignore this email.',
  }),
  T({
    event: 'account_welcome', channel: 'EMAIL', group: 'ACCOUNT', name: 'Welcome',
    when: 'After the email address is verified.',
    subject: 'Welcome to {shop_name}',
    heading: 'Greetings, {first_name}',
    body: 'Welcome to **{shop_name}**. Your email is verified and your account is active.\n\nFrom pure single-origin attars to signature concentrated oils, our fragrances are blended for longevity, depth and character.\n\nMay every fragrance bring a calm, memorable presence.',
    buttonText: 'Explore the collection', buttonUrl: '{website}',
  }),
  T({
    event: 'password_reset', channel: 'EMAIL', group: 'ACCOUNT', name: 'Reset password',
    when: 'When someone asks to reset their password.',
    subject: 'Reset your password',
    heading: 'Password reset request',
    body: 'We received a request to reset your password. Press the button below to choose a new one.\n\nThe link expires in 15 minutes. If you did not ask for this, you can ignore this email.\n\nButton not working? Paste this link into your browser:\n{reset_link}',
    buttonText: 'Reset password', buttonUrl: '{reset_link}',
  }),
  T({
    event: 'password_reset_done', channel: 'EMAIL', group: 'ACCOUNT', name: 'Password was reset',
    when: 'After a password reset is completed.',
    subject: 'Your password was changed',
    heading: 'Password updated',
    body: 'Your {shop_name} password has been changed successfully. You can now log in with it.\n\nIf you did not do this, contact us at once at {shop_phone}.',
  }),
  T({
    event: 'password_changed', channel: 'EMAIL', group: 'ACCOUNT', name: 'Password changed',
    when: 'When a signed-in user changes their password.',
    subject: 'Your password was changed',
    heading: 'Your password was changed',
    body: 'Hello {customer_name},\n\nThe password of your {shop_name} account was just changed.\n\nIf you did not do this, contact us at once at {shop_phone}.',
  }),
  T({
    event: 'role_approved', channel: 'EMAIL', group: 'ACCOUNT', name: 'Staff access approved',
    when: 'When a staff role request is approved.',
    subject: 'Your account is approved',
    heading: 'Account approved',
    body: 'Hello {customer_name},\n\nYour request to join {shop_name} as **{role}** has been approved. You can now sign in to the admin panel.',
    buttonText: 'Open the admin panel', buttonUrl: '{admin_link}',
  }),
  T({
    event: 'role_rejected', channel: 'EMAIL', group: 'ACCOUNT', name: 'Staff access declined',
    when: 'When a staff role request is declined.',
    subject: 'About your account request',
    heading: 'Account update',
    body: 'Hello {customer_name},\n\nThank you for your interest. Your request for the **{role}** role at {shop_name} was not approved at this time.\n\nIf you think this is a mistake, please contact us.',
  }),

  // ── To the shop ───────────────────────────────────────────────────────────────────────────
  T({
    event: 'admin_new_order', channel: 'EMAIL', group: 'SHOP', name: 'New order (to the shop)', internal: true,
    when: 'To the shop email, for every new website order.',
    subject: 'New order #{invoice} - {order_total}',
    heading: 'New order received',
    body: '**#{invoice}** · {order_date}\n\n- Customer: {customer_name}\n- Phone: {phone}\n- Email: {customer_email}\n- Address: {shipping_address}\n- Payment: {payment_method} ({payment_status})\n- Note: {note}\n\n{items_table}\n\n{order_summary}',
    buttonText: 'Open in admin', buttonUrl: '{admin_order_link}',
  }),
  T({
    event: 'contact_form', channel: 'EMAIL', group: 'SHOP', name: 'Contact form (to the shop)', internal: true,
    when: 'To the shop email, when someone sends the website contact form.',
    subject: 'New contact message: {subject}',
    heading: 'Customer inquiry',
    body: '- From: **{customer_name}** ({customer_email})\n- Subject: {subject}\n\n{message}',
  }),
];

export const defaultTemplate = (key: string) => DEFAULT_TEMPLATES.find((t) => t.key === key) || null;

// ── Settings ─────────────────────────────────────────────────────────────────────────────────

export type AutomationEvent = 'order_placed' | 'order_shipped' | 'order_delivered' | 'order_canceled';
export const AUTOMATION_EVENTS: AutomationEvent[] = ['order_placed', 'order_shipped', 'order_delivered', 'order_canceled'];

export type Automation = {
  enabled: boolean;
  channels: Record<Channel, boolean>;
  /** "all": every switched-on channel; "first": only the first one the customer can get, in `order` */
  mode: 'all' | 'first';
  order: Channel[];
  delayMinutes: number;
  /** WEBSITE: website orders only; ALL: also sales entered in the admin that have a phone/email */
  sources: 'WEBSITE' | 'ALL';
};

export type MessagingSettings = {
  brand: {
    shopName: string;
    website: string;
    logoUrl: string;
    primaryColor: string;
    accentColor: string;
    phone: string;
    whatsapp: string;
    email: string;
    address: string;
    facebookPage: string;
    instagram: string;
    senderName: string;
    replyTo: string;
    footerText: string;
  };
  links: { websiteReview: string; facebookReview: string; googleReview: string };
  automations: Record<AutomationEvent, Automation>;
  quietHours: { enabled: boolean; start: string; end: string };
  limits: { emailPerDay: number; smsPerDay: number; whatsappPerDay: number };
};

const auto = (enabled: boolean, ch: Partial<Record<Channel, boolean>>, extra: Partial<Automation> = {}): Automation => ({
  enabled,
  channels: { EMAIL: !!ch.EMAIL, SMS: !!ch.SMS, WHATSAPP: !!ch.WHATSAPP },
  mode: 'all',
  order: ['EMAIL', 'WHATSAPP', 'SMS'],
  delayMinutes: 0,
  sources: 'WEBSITE',
  ...extra,
});

export const DEFAULT_SETTINGS: MessagingSettings = {
  brand: {
    shopName: 'Khushbuwaala',
    website: 'https://khushbuwaala.com',
    logoUrl: '',
    primaryColor: '#1b382b',
    accentColor: '#c9a227',
    phone: '01777-152588',
    whatsapp: '01777-152588',
    email: 'khushbuwaala@gmail.com',
    address: 'Dhaka, Bangladesh',
    facebookPage: 'https://www.facebook.com/khushbuwaala',
    instagram: 'https://www.instagram.com/khushbuwaala_perfumes',
    senderName: 'Khushbuwaala',
    replyTo: 'khushbuwaala@gmail.com',
    footerText: 'Pure attars and perfume oils, blended in Bangladesh.',
  },
  links: {
    websiteReview: '{website}/review?order={invoice}',
    facebookReview: 'https://www.facebook.com/khushbuwaala/reviews',
    googleReview: '',
  },
  automations: {
    // the order confirmation email has always been sent; it stays on
    order_placed: auto(true, { EMAIL: true }),
    order_shipped: auto(true, { EMAIL: true, WHATSAPP: true, SMS: true }, { mode: 'first' }),
    order_delivered: auto(true, { EMAIL: true, WHATSAPP: true, SMS: true }, { mode: 'first', delayMinutes: 24 * 60 }),
    order_canceled: auto(false, { EMAIL: true }),
  },
  quietHours: { enabled: true, start: '22:00', end: '09:00' },
  limits: { emailPerDay: 400, smsPerDay: 300, whatsappPerDay: 250 },
};
