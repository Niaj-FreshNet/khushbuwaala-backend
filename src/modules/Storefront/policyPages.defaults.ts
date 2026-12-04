// The shop's policy pages as they were written in the storefront code before the owner could edit
// them in the admin panel (2026-12-05). Used to seed the database, as the "built-in text" the admin
// can load again, and when nothing is saved. The storefront keeps the same text in
// src/lib/policyPages.ts as its fallback when the API cannot be reached: change both together.
// English only: the Bangla pages show this English text until a Bangla version is saved.

export const POLICY_SLUGS = ['shipping-policy', 'exchange-policy', 'refund-policy', 'privacy-policy', 'terms-conditions'] as const;
export type PolicySlug = (typeof POLICY_SLUGS)[number];
export const isPolicySlug = (v: unknown): v is PolicySlug => typeof v === 'string' && (POLICY_SLUGS as readonly string[]).includes(v);

export type PolicyContent = {
  /** the big heading on the page */
  title: string;
  /** the browser tab / Google title (the shop adds " | Khushbuwaala") */
  seoTitle: string;
  /** the Google description, about 150 characters */
  seoDescription: string;
  /** a small label under the heading, e.g. "7-Day Window" (optional) */
  badge: string;
  /** "Last updated" date shown under the heading, YYYY-MM-DD (optional) */
  lastUpdated: string;
  /** page text (see policyText.ts) */
  body: string;
};

const CONTACT = `**Phone:** [+8801777152588](tel:+8801777152588)
**Email:** [khushbuwaala@gmail.com](mailto:khushbuwaala@gmail.com)`;

export const POLICY_DEFAULTS: Record<PolicySlug, PolicyContent> = {
  'shipping-policy': {
    title: 'Shipping Policy',
    seoTitle: 'Shipping Policy',
    seoDescription:
      'Delivery across Bangladesh from Khushbuwaala: ৳60 inside Dhaka, ৳120 outside Dhaka, free on orders of ৳1,000 or more. Cash on delivery available.',
    badge: '',
    lastUpdated: '',
    body: `We deliver across Bangladesh. One delivery address per order. You can pay cash on delivery or online.

## Delivery charge and time

| Inside Dhaka | ৳60 | Within 1 day |
| Outside Dhaka | ৳120 | 1–2 days |

> Free delivery on orders of ৳1,000 or more, anywhere in Bangladesh.

~ The charge is shown at checkout before you place the order. Delivery times are counted from when the order is confirmed and can be longer during public holidays or bad weather.

## Outside Bangladesh

The cost depends on weight and destination. Please contact us for a quote before ordering.

## Tracking your order

Use [Track Order](/track-order) with your order ID or phone number, or call us.

## If the delivery is late

Contact us and we will check with the courier and get back to you.

## If you are not home

Anyone at the address can receive the parcel. For cash on delivery, the amount is paid to the delivery person.

---

## Contact us

${CONTACT}`,
  },

  'exchange-policy': {
    title: 'Return & Exchange Policy',
    seoTitle: 'Return & Exchange Policy',
    seoDescription: 'Apply for return or exchange within 7 days of receiving your product. View eligibility rules and contact details.',
    badge: '7-Day Window',
    lastUpdated: '',
    body: `You may apply for exchange or return within **7 days** of receiving the product.

!> RETURN AND EXCHANGE ARE NOT AVAILABLE DURING DISCOUNT CAMPAIGNS UNLESS STATED.

## Eligibility for Return or Exchange

Due to the nature of perfumes and attars, we follow strict hygiene and quality standards.

- Product must be **unused** (testing allowed)
- You must notify us within **48 hours** of receiving the product
- Requests made after this time may not be accepted
- Original packaging, tags, barcode, and receipt **required**
- Product must be received first — **no instant exchange/refund** with delivery agent

---

## Contact Us

${CONTACT}`,
  },

  'refund-policy': {
    title: 'Refund & Exchange Policy',
    seoTitle: 'Refund & Exchange Policy',
    seoDescription:
      "Read Khushbuwaala's Return, Refund & Exchange Policy including eligibility, non-returnable items, and return process.",
    badge: '',
    lastUpdated: '',
    body: `At **Khushbuwaala**, customer satisfaction is our top priority. If you face any issue with your order, we are here to help. Please read our Return & Exchange Policy carefully before making a purchase.

## Exchange & Return Window

You may apply for exchange or return within **7 days** of receiving the product.

!> RETURN AND EXCHANGE ARE NOT AVAILABLE DURING DISCOUNT CAMPAIGNS UNLESS STATED.

## Eligibility for Return or Exchange

Due to the nature of perfumes and attars, we follow strict hygiene and quality standards.

- Product must be **unused** (testing allowed)
- You must notify us within **48 hours** of receiving the product
- Requests made after this time may not be accepted
- Original packaging, tags, barcode, and receipt required
- Product must be received first — **no instant exchange/refund** with delivery agent

## Lost Receipt / Packaging?

We may verify your order via your registered phone number. Inner packaging is mandatory for any return or exchange request.

## Non-Returnable Items

The following items are non-returnable and non-refundable:

- Opened or used perfumes / attars
- Sample items
- Discounted or clearance items
- Gift items (unless damaged or incorrect)

## Return Process

To request a return or exchange:

- Contact us via WhatsApp, phone, or email
- Share your order number
- Provide clear photos or video showing the issue
- Wait for our confirmation before sending the product back

!! Unauthorized returns will not be accepted.

---

## Contact Us

**Phone / WhatsApp:** [+8801777152588](tel:+8801777152588)
**Email:** [khushbuwaala@gmail.com](mailto:khushbuwaala@gmail.com)

~ **Khushbuwaala**
~ Authentic scents. Honest service. Customer-first experience.`,
  },

  'privacy-policy': {
    title: 'Privacy Policy',
    seoTitle: 'Privacy Policy',
    seoDescription:
      'Learn how Khushbuwaala collects, uses, stores, and protects your personal information when you visit or purchase from khushbuwaala.com.',
    badge: '',
    lastUpdated: '2025-11-02',
    body: `At **Khushbuwaala**, we respect your privacy and are committed to protecting your personal information. This Privacy Policy explains how we collect, use, store, and safeguard your data when you visit or make a purchase from **khushbuwaala.com**.

By using our website, you agree to the practices described in this policy.

## 1. Information We Collect

When you visit or interact with our website, we may collect the following information:

### a) Personal Information

- Name
- Phone number
- Email address
- Shipping and billing address
- Order and payment details (payment methods are handled securely by third-party gateways)

### b) Technical Information

- IP address
- Browser type and device information
- Pages visited and interaction data
- Cookies and similar tracking technologies

## 2. How We Use Your Information

We use your information to:

- Process and deliver your orders
- Communicate order updates and customer support
- Improve our website, products, and services
- Prevent fraud and unauthorized transactions
- Send promotional offers or updates (only if you choose to receive them)

We do **not** sell or rent your personal information to third parties.

## 3. Cookies & Tracking Technologies

Khushbuwaala uses cookies to:

- Enhance user experience
- Remember preferences
- Analyze website traffic and performance

You can disable cookies through your browser settings, but some website features may not function properly.

## 4. Payment Security

All payments are processed through secure third-party payment gateways. Khushbuwaala does not store your card or payment details on its servers.

We take reasonable technical and organizational measures to protect your information.

## 5. Sharing of Information

We may share your information only with:

- Delivery partners for order fulfillment
- Payment gateways for transaction processing
- Legal authorities if required by law

All third parties are required to keep your information confidential.

## 6. Data Protection & Security

We implement appropriate security measures to protect your personal data from:

- Unauthorized access
- Disclosure
- Alteration
- Destruction

However, no online platform is 100% secure, and we cannot guarantee absolute security.

## 7. Your Rights

You have the right to:

- Access your personal data
- Request correction or deletion
- Opt out of promotional communications

To exercise these rights, please contact us using the details below.

## 8. Third-Party Links

Our website may contain links to third-party websites. We are not responsible for the privacy practices or content of those sites.

## 9. Changes to This Privacy Policy

Khushbuwaala reserves the right to update this Privacy Policy at any time. Any changes will be posted on this page with an updated revision date.

We encourage you to review this policy periodically.

---

## 10. Contact Us

If you have any questions or concerns about this Privacy Policy, please contact us:
**Email:** [khushbuwaala@gmail.com](mailto:khushbuwaala@gmail.com)
**Phone:** [01777152588](tel:+8801777152588)
**Address:** Shop No. G/138, Eastern Banabithi Shopping Complex, South Banasree, Dhaka, Bangladesh

~ **Khushbuwaala**
~ Your trust matters. Your privacy matters.`,
  },

  'terms-conditions': {
    title: 'Terms & Conditions — Khushbuwaala',
    seoTitle: 'Terms & Conditions',
    seoDescription: 'Read Khushbuwaala Terms & Conditions covering orders, payments, shipping, returns, privacy, liability, and more.',
    badge: '',
    lastUpdated: '2025-11-02',
    body: `Welcome to **Khushbuwaala**. By accessing or using our website **khushbuwaala.com**, you agree to be bound by the following Terms & Conditions. Please read them carefully before using our services.

If you do not agree with any part of these terms, please discontinue use of the website.

## 1. About Us

Khushbuwaala is a fragrance brand based in Bangladesh, offering attars, perfume oils, perfumes, and related products through online and physical stores.

These Terms apply to all users, customers, and visitors of the website.

## 2. Product Information

- All product descriptions, images, and prices are provided for informational purposes.
- Actual product color, packaging, or appearance may vary slightly.
- Fragrance longevity and performance may differ depending on skin type, environment, and usage.

## 3. Pricing & Availability

- All prices are listed in Bangladeshi Taka (BDT).
- Prices and product availability may change without prior notice.
- We reserve the right to limit quantities or cancel orders at our discretion.

## 4. Orders & Payments

- Orders can be placed online through our website.
- We offer Cash on Delivery (COD) and prepaid online payment options.
- Orders are considered confirmed only after verification by our team.
- Providing incorrect or misleading order information may result in order cancellation.

## 5. Shipping & Delivery

- Delivery timelines and charges are outlined in our Shipping Policy.
- Customers must provide accurate delivery details.
- Khushbuwaala is not responsible for delays caused by courier services or unforeseen circumstances.

## 6. Returns, Refunds & Exchanges

- Returns and exchanges are governed by our Return & Exchange Policy.
- Due to hygiene and safety reasons, opened or used perfumes and attars are non-returnable.
- Refunds (if applicable) are processed according to our stated policy.

## 7. Order Cancellation

- Orders may be cancelled before dispatch only.
- Once dispatched, cancellation is not possible.
- Repeated refusal of COD orders may lead to restriction or suspension of future COD services.

## 8. User Responsibilities

By using this website, you agree that you will not:

- Misuse or attempt to harm the website or its services.
- Copy, reproduce, or distribute website content without permission.
- Provide false, incomplete, or misleading information.
- Attempt unauthorized access to our systems.

## 9. Intellectual Property

All content on this website, including logos, text, images, graphics, and branding, is the property of Khushbuwaala. Unauthorized use, reproduction, or distribution is strictly prohibited.

## 10. Privacy & Data Protection

Your personal information is handled according to our Privacy Policy. We take reasonable measures to protect customer data but cannot guarantee absolute security.

## 11. Health & Safety Disclaimer

- Fragrance products may cause skin sensitivity or allergic reactions in rare cases.
- Customers are advised to perform a patch test before full use.
- Khushbuwaala shall not be held liable for adverse reactions caused by product use.

## 12. Limitation of Liability

Khushbuwaala shall not be liable for:

- Indirect, incidental, or consequential damages.
- Delivery delays beyond our control.
- Customer dissatisfaction due to personal fragrance preference.

## 13. Third-Party Services

We may use third-party services such as payment gateways and courier partners. Khushbuwaala is not responsible for issues caused by these third parties.

## 14. Governing Law

These Terms & Conditions are governed by the laws of Bangladesh. Any disputes shall fall under the jurisdiction of Bangladeshi courts.

## 15. Changes to Terms

We reserve the right to update or modify these Terms & Conditions at any time. Continued use of the website constitutes acceptance of any changes.

---

## 16. Contact Information

For any questions regarding these Terms & Conditions:
**Email:** [khushbuwaala@gmail.com](mailto:khushbuwaala@gmail.com)
**Phone / WhatsApp:** [+8801777152588](tel:+8801777152588)
**Location:** Shop No. G/138 Eastern Banabithi Shopping Complex, South Banasree, Dhaka, Bangladesh

~ **Khushbuwaala**
~ Authentic scents. Honest terms. Trusted experience.`,
  },
};
