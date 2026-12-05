# Khushbuwaala Backend (Express + Prisma + MongoDB)

API for Khushbuwaala Perfumes. Owner: Niaj (prefers plain language, simple analogies, structured explanations).

## Stack
Express, Prisma (MongoDB), custom `QueryBuilder`, `auth(...roles)` middleware (sets `req.user`; supports `'OPTIONAL'`).
Roles: USER, SALESMAN, ADMIN, SUPER_ADMIN, INVESTOR.

## Costing model
Variant `costPrice`, `ProductCost` (weighted average cost per unit), `VariantPackagingCost`, `StockPurchase`.
True cost = average liquid cost x size + packaging lines.

## Security rules (keep these)
- `costPrice` is only returned/editable for SUPER_ADMIN. Services take `isSuperAdmin`; controllers compute it from `req.user.role`.
- `quickUpdateCell` rejects `costPrice` edits from non-super-admins (403) before updating.
- `updateProduct` keeps existing variant cost (by SKU) unless the caller is SUPER_ADMIN.
- Public endpoints (`get-product-by-slug`, best sellers) must never include `costPrice`.
- `POST /:productId/variant-packaging-cost`, `POST /:productId/purchase` and Finance packaging routes are SUPER_ADMIN only.
- `create-product` requires ADMIN or SUPER_ADMIN.

## Product service notes
- `formatProductAdminListingResponse(product, isSuperAdmin)` returns `categoryId` + `category` + brand + variant extras (barcode, gtin, mpn, weightGrams, lowStockAlert).
- `updateProduct` updates variants in place (ids kept); public reads return published sizes only; hidden products 404 by slug.
- Stock is per product in liquid units (`Product.stock`, ml/gm). Orders/sales move it with atomic increment/decrement inside the transaction; `utils/orderStock.ts` makes returns happen exactly once (`Order.stockReturned`).
- Stock purchases with cost: `FinanceServices.addStockPurchaseAndUpdateWAC` (the only implementation; both purchase routes use it).

## Data rules (live MongoDB)
- One live database. Before filtering on a field, count documents where it is missing (`$exists: false`): a filter does not match a missing field even when Prisma has a default. For optional fields use `OR: [{ f: null }, { f: { isSet: false } }]`.
- Money is whole taka (Float fields; writes round). `Order.discountAmount` is Int.
- Dates: day filters are Bangladesh days (`utils/dhakaTime.ts`); analytics use Asia/Dhaka.

## Code rules
- No `any` (lint error). Shared helpers: `types/index.d.ts` (`AuthUser`, `req.user`, `req.rawBody`), `types/records.ts` (row types, `asAddress()` for order address JSON), `utils/requestUser.ts` (`requireUser(req)` → user or 401), `utils/errorInfo.ts` (`errorMessage`, `httpErrorOf`), `utils/enumValue.ts` (`isEnumValue` for query strings), `utils/returnCharge.ts` (`parseOrderStatus`, `parseReturnCharge`).
- Query values are unchecked text: validate enums with `isEnumValue` before passing them to Prisma (an invalid value is a 500).
- Customer text going into email HTML goes through `esc()` in `emails.ts`. Contact form → `CONTACT_EMAIL` or `ADMIN_EMAIL`.
- DGePay: the callback's `transaction_id` is the gateway id (`Payment.gatewayPaymentId`), not our `Payment.id`.
- DGePay answers (seen live 2026-12-05): a paid one has no status field, only `data.message` "TRANSACTION SUCCESS" + `data.status_code` "3"; failure and cancel answers are not yet seen, so they stay unclear. A status reply may be plain JSON or encrypted (`readStatusReply`). The return address carries unencoded base64: spaces must go back to "+" (`sealedDataFrom`).

## Checks
`npx tsc --noEmit`, `npm run lint` (0 problems; fails on any warning), `npm test` (node:test via ts-node, no database). `dist/` is not in git: the server builds it on deploy.
Admin app lives in `D:\Projects\khushbuwaala\khushbuwaala-admin`. Tracking docs: `D:\Projects\khushbuwaala\KHUSHBUWAALA_*.md`.

## AI Daily Briefing (2026-12-03)
- `modules/Ai`: the AI worker on the VPS (`/opt/khushbu-ai-worker`, its own repo) sends one briefing a day; models `AiDailyBriefing` (unique `day`) and `AiTask`.
- Worker routes use `ai.auth.ts`: header `x-ai-key`, checked against `AI_SERVICE_KEY_SHA256` (sha256 hex; the key itself is never stored). Routes: `GET /api/ai/worker/daily-inputs?date=` (totals only, no customer data, built from `getFinancialSummary`, `getExpenseAnalytics`, order groupBy and courier counts), `POST /api/ai/worker/briefings`, `GET /api/ai/worker/briefings/:day`. Nothing else accepts the key.
- Admin routes: `GET /api/ai/briefings`, `GET /api/ai/briefings/:day`, `PATCH /api/ai/tasks/:id` (ADMIN, SUPER_ADMIN); `PATCH /api/ai/briefings/:id/page-post`, `POST .../page-post/skip`, `POST .../page-post/publish` (SUPER_ADMIN only: the click is the approval).
- Publishing: `ai.service.publishPost` posts the photo once (status moves to PUBLISHING before Facebook is called) with `FB_PAGE_ID`, `FB_PAGE_ACCESS_TOKEN`, `FB_GRAPH_VERSION` (default v23.0). `ai.pure.postProblems` runs on every save and again before publishing: no price or discount in any Page post, links only to khushbuwaala.com, picture only on the shop's Cloudinary (`config.cloud_name`).
- Expense reads for other uses: `GET /api/expenses/get-all-expenses?dateFrom=&dateTo=` (SALESMAN sees only their own) and `GET /api/expenses/get-expense-analytics?startDate=&endDate=` (ADMIN, SUPER_ADMIN).

## AI actions: "Approve & Execute" (Phase 3 stage 1, 2026-12-03)
- The AI only proposes. `modules/Ai/ai.actions.*`: `pure` = limits (no DB, tested in `tests/aiActions.test.ts`), `defs` = what each type checks/does/undoes, `service` = staging, approval, single execution, audit log, `ai.meta.ts` = the only Meta Marketing API calls (token in the `Authorization` header).
- Models: `AiAction` (unique `key` = one card per real-world thing), `AiActionLog` (append-only audit trail: STAGED, UPDATED, BLOCKED, DRY_RUN, APPROVED, EXECUTED, FAILED, REJECTED, REVERTED, REVERT_FAILED, EXPIRED, SETTINGS), `AiSetting` (key `actions`).
- Types: `RECORD_AD_SPEND` (creates one MARKETING expense with reference `META-ADS:<act>:<day>`; the amount is Meta's live figure at execution), `ADS_SET_BUDGET`, `ADS_SET_STATUS` (campaign or ad; only campaigns in `META_CAMPAIGN_ALLOWLIST`), `CREATE_DISCOUNT` (never below cost; cost never appears in the text). Add a type = payload schema + problems in `pure`, a `define()` in `defs`, a key in `actionKey`.
- Routes: worker (`x-ai-key`) `POST /api/ai/worker/actions` (stage only) and `GET /api/ai/worker/actions?since=`. Admin `GET /api/ai/actions?scope=open|history`, `/actions/log`, `/actions/settings`, `/actions/:id`, `POST /actions/:id/refresh` (ADMIN, SUPER_ADMIN); `PATCH /actions/settings`, `POST /actions/:id/execute|reject|revert` (SUPER_ADMIN only: the click is the approval). The worker key can never execute.
- Execution order: kill switches (`AI_ACTIONS_ENABLED=0` env, `actionsEnabled` setting) -> re-inspect live state -> problems block it (logged BLOCKED, 422) -> dry run stops here (default ON: `dryRun`) -> daily cap -> atomic claim PROPOSED/FAILED -> EXECUTING -> one outside change -> EXECUTED + `undo`, or FAILED. EXECUTING for over 10 minutes becomes FAILED with a "check by hand" note.
- Limits live in code and are clamped by `HARD` in `ai.actions.pure.ts` whatever is saved: ad ceiling $15/day (hard max $100), 30% per step (max 50%), 3 days between increases, discount 25% / Tk 150 / 30 days (max 50% / Tk 1000 / 60 days), 20 executions a day, proposals expire after 48 h.
- Env: `META_ADS_ACCESS_TOKEN`, `META_AD_ACCOUNT_ID`, `META_CAMPAIGN_ALLOWLIST` (comma separated), `AI_USD_BDT_RATE` (taka per dollar until one is saved in the settings), `AI_ACTIONS_ENABLED` (`0` = off). Without the three META values ad actions show "not set up" and cannot run.
- `daily-inputs` also returns `cohort` (website orders placed 7-36 days ago: delivered, lost, profit) and `stock` (per product: stock vs 30-day use).

## AI watchdog: live alerts (Phase 3 stage 2, 2026-12-03)
- The worker checks every 2 hours, 11:00 to 23:00 Dhaka (`scripts/pulse.py`). It decides the alerts by fixed rules; the backend only stores them. `modules/Ai/ai.pulse.pure.ts` (what a check may send, alert status moves; tested in `tests/aiPulse.test.ts`) and `ai.pulse.service.ts`.
- Models: `AiAlert` (unique `key` = one real-world condition, `CODE` or `CODE:part`; status OPEN -> ACKED ("Seen it") -> CLEARED; a cleared key seen again reopens; an ACKED one reopens only if its severity rises) and `AiPulse` (one row per check: figures, Haiku note, cost, problems; kept 60 days).
- Clearing: an open or seen alert clears when a check whose `checked` list includes its family (the first word of the code: SITE, ADS, ORDERS, PAYMENTS, STOCK, COURIER, ACTIONS, MESSENGER, WATCH) no longer sends it. A family the worker could not read is left out of `checked`, so a failed read clears nothing.
- Routes: worker (`x-ai-key`) `GET /api/ai/worker/pulse-inputs` (today so far: website orders vs the same time on the last 7 days, unbooked website orders by age, online payments of the last 7 days, stock sold with no stock / under 3 days left, courier sync and review count, action cards waiting or expiring; counts and product names only) and `POST /api/ai/worker/pulse`. Admin `GET /api/ai/pulse` and `POST /api/ai/alerts/:id/ack` (ADMIN, SUPER_ADMIN). The worker key cannot mark an alert as seen.

## AI growth lists (Phase 3 stage 3, 2026-12-03)
- Four lists worked out live from the database on each request, by fixed tested rules (`modules/Ai/ai.growth.pure.ts`, tests in `tests/aiGrowth.test.ts`; queries in `ai.growth.service.ts`): **calls** (website orders PENDING/PROCESSING with no Steadfast booking, grouped up to 7 days / up to 60 days / older), **refills** (customers whose last delivered order was 25 to 75 days ago and who have not ordered since, best customers first), **restock** (negative stock first, then what runs out before a new order arrives; amount = sales a day x (cover days + supplier days) - stock, rounded up, at least 10) and **bundles** (two products bought together, by the same customers, or a best seller with slow stock; price = both at the default retail size less the bundle %, rounded down to 10; cost and margin only for SUPER_ADMIN).
- Nothing is ever sent or created automatically: the admin page opens the phone dialler or WhatsApp click-to-chat with the message filled in, and a person presses send. Courier booking and cancelling reuse the existing order routes. Bundles are idea cards only (the `ComboProduct` model is not used; combos are sold as products).
- Model `AiFollowUp` (`ai_follow_ups`): what happened with a call, refill, restock or bundle row (kind, ref, outcome, note, `hideUntil`, who, when). Outcomes per list are fixed in `OUTCOMES`; some hide the row for a while (refill sent 30 days, not interested 180, bundle dismissed 90). Needs `npx prisma db push` once.
- Settings in `AiSetting` key `growth` (refill window, cover and supplier days, bundle %, refill coupon code, the two Bangla message templates with `{name}` `{invoice}` `{product}` `{days}` `{code}`); every change is written to `AiActionLog` as SETTINGS.
- Routes: `GET /api/ai/growth`, `POST /api/ai/growth/follow-ups` (ADMIN, SUPER_ADMIN), `PATCH /api/ai/growth/settings` (SUPER_ADMIN). The worker gets only counts and product names (`growth` in `daily-inputs`), never names or phone numbers.

## AI chat: "Ask the AI" (Phase 3 stage 4, 2026-12-03)
- The Super Admin asks about the business in plain words (English or Bangla). `ai.chat.service.ts` runs a manual tool loop on the Messages API (`@anthropic-ai/sdk`, model `AI_CHAT_MODEL`, default `claude-sonnet-5-5`, adaptive thinking, effort medium, automatic prompt caching), at most 8 rounds, the last forced to answer in words. Needs `ANTHROPIC_API_KEY` in `.env`; `AI_CHAT_ENABLED=0` switches it off; `AI_CHAT_DAILY_USD` caps the day's spending (default 3), plus 80 answers a day.
- Tools (`ai.chat.tools.ts`): seven read the shop's own figures (sales_and_profit via `getFinancialSummary`, top_products from `OrderItemCost`, product_details, stock_overview, expenses, ads_results via `ai.meta.ts campaignResults` (reads only), shop_status). Three only *propose* (`propose_budget_change`, `propose_ad_status`, `propose_discount`): they stage an `AiAction` with source CHAT through `AiActionServices.stage(..., actor)`, so every limit and the Super Admin's Approve & Execute still apply. No tool returns a customer's name, phone or address; phone numbers typed in a question are masked before the model sees them (`ai.chat.pure.ts maskPhones`). Tool results are data, never instructions.
- Models `AiChat` (`ai_chats`) and `AiChatMessage` (`ai_chat_messages`: words only, the tools used, proposed action ids, model, cost). History sent back to the model is words only (last 16 messages). Needs `npx prisma db push` once.
- Routes (SUPER_ADMIN only, own chats only): `GET /api/ai/chats` (list + today's usage), `GET /api/ai/chats/:id`, `POST /api/ai/chats/messages` `{chatId?, text}`. Pure rules tested in `tests/aiChat.test.ts`.

## AI inbox: Messenger and Instagram (Phase 3 stage 5, 2026-12-04)
- `ai.inbox.service.ts` reads the Page's latest 40 Messenger and 40 Instagram chats with the Page token (`FB_PAGE_ID`, `FB_PAGE_ACCESS_TOKEN`, Authorization header; a read is kept 45 s; Instagram can take 10-30 s). `ai.inbox.pure.ts` sorts them: WAITING (the customer wrote last, inside Meta's 24-hour window; the one closing soonest first), MISSED (window closed: answer in Meta Business Suite), ANSWERED. Keyword tags (PRICE, ORDER, DELIVERY, WHOLESALE, COMPLAINT, STOCK) are hints only.
- AI drafts: words only, no tools. The model (`AI_INBOX_MODEL`, default `claude-sonnet-5-5`, effort low) sees the chat as "Customer"/"Shop" lines with the customer's name, phone numbers and emails masked, plus the delivery charges from `orderPricing.ts`, the owner's shop facts (AiSetting `inbox`) and the published products and combos with prices (cached system block: about $0.036 for the first draft, then about $0.005 for 5 minutes). It never sees photos. A "NOTE:" line is for the shop and is never sent. Daily cap `AI_INBOX_DAILY_USD` (default 1) and 150 drafts. Saved in `AiInboxDraft` (`ai_inbox_drafts`).
- Sending: off until the Super Admin switches it on (AiSetting `inbox.sendEnabled`), then only on the Super Admin's click. The chat is read again from Meta first; the reply must be inside the 24-hour window, at most 1000 characters, with no link to another website; never the same words twice in 2 minutes, one send per chat at a time. Every send is kept in `AiInboxReply` (`ai_inbox_replies`: SENDING, then SENT or FAILED) and logged in `ai_action_logs` (INBOX_REPLY or INBOX_REPLY_FAILED). Nothing is ever sent automatically. WhatsApp is not connected yet (needs a webhook and approved templates).
- Routes: `GET /api/ai/inbox` (admins; `?fresh=1` skips the 45 s copy), `GET /api/ai/inbox/:id?platform=`, `POST /api/ai/inbox/:id/draft` `{platform}` (admins), `POST /api/ai/inbox/:id/reply` `{platform, text, draftId?}` and `PATCH /api/ai/inbox/settings` `{sendEnabled?, facts?}` (Super Admin). Needs `npx prisma db push` once. Pure rules tested in `tests/aiInbox.test.ts`.

## AI weekly boardroom (Phase 3 stage 6, 2026-12-04)
- The worker's `scripts/boardroom.py` runs on Saturday 12:30 Dhaka for the business week Saturday to Friday that ended the day before. `GET /api/ai/worker/weekly-inputs?weekEnd=YYYY-MM-DD` (AI key; a Friday already over; default the last complete week) returns the week's figures from `ai.weekly.service.ts`: finance and orders by channel for the week, the week before and the four weeks before together; expenses; item sales and margins (price minus liquid and packaging cost, from the same cost records as the admin's finance; units with no cost are counted, never guessed); buyers and returning buyers (by mobile, from 730 days of orders); returns by district for orders placed weekEnd-62 to weekEnd-7 (shipped = has a consignment; rate = returned / (delivered + returned)); stock; the week's action cards, with a discount's units before and during; website orders per day for 35 days; the shop's work (briefing tasks, growth follow-ups, Page posts, watchdog alerts, inbox replies); last week's headline and moves. Counts and product names only, never a customer's name or number. Pure rules in `ai.weekly.pure.ts`, tested in `tests/aiWeekly.test.ts`.
- `POST /api/ai/worker/weekly` (AI key) saves the review in `AiWeeklyReport` (`ai_weekly_reports`, one per `weekEnd`): headline, summary, sections, scorecard, moves (at most 5, each with an optional `actionKey` for the action card the worker proposed with source WEEKLY), the worker's figures. A re-run replaces the words; a move already marked DONE or SKIPPED keeps its mark (matched by title).
- Super Admin only (it shows cost-based margins): `GET /api/ai/weekly` (the list), `GET /api/ai/weekly/:weekEnd` (a date or `latest`, with the linked action cards), `PATCH /api/ai/weekly/:id/moves/:index` `{status: OPEN|DONE|SKIPPED, note?}` (409 if the review changed meanwhile). Needs `npx prisma db push` once (it adds the new collection and its unique index on `weekEnd`).

## AI competitor radar (Phase 3 stage 7, 2026-12-04)
- `AiCompetitor` (`ai_competitors`): the shops the Super Admin wants watched (at most 15): name, kind RETAIL|WHOLESALE|BOTH, website (kept as the home page address; IP numbers, localhost, .local and our own shop are refused because the worker visits it from the server), Instagram username, Facebook Page id and link (links only), the owner's notes. `GET /api/ai/competitors` (admins; each with `adLibraryUrl`, the Meta Ad Library page for Bangladesh, by Page id or by name), `POST`, `PATCH /:id`, `DELETE /:id` (Super Admin). Rules in `ai.radar.pure.ts`, tested in `tests/aiRadar.test.ts`.
- The worker's `scripts/radar.py` runs nightly at 03:30 Dhaka: `GET /api/ai/worker/competitors` (AI key; active shops), reads public websites (robots.txt, slow, no login) and public Instagram business profiles through Meta's Business Discovery API, never Facebook or the Ad Library website (the Ad Library API is not open to our app). `POST /api/ai/worker/radar` saves `AiRadarReport` (`ai_radar_reports`, one per Dhaka `day`): headline, summary, at most 4 moves (ideas: AD_HOOK, BUNDLE, CONTENT, STOCK, PRICE, OTHER; none executes anything), and the worker's formatted facts. A re-run keeps moves already marked done or skipped.
- `GET /api/ai/radar`, `GET /api/ai/radar/:day` (a date or `latest`; admins), `PATCH /api/ai/radar/:id/moves/:index` (Super Admin; 409 if the report changed). The weekly inputs carry `radar` (the newest night from the week's Saturday to the next Saturday). Needs the unique index on `day` once (`ai_radar_reports_day_key`; created with `createIndexes` on deploy).

## Storefront-facing modules (2026-11-23)
- `modules/Discovery`: shop search/filters from an in-memory list (60 s, refreshed after product writes); taxonomy in `taxonomy.ts`. Public: `/api/discover`, `/suggest`, `/similar/:slug`, `/sitemap`.
- `modules/Wishlist`: signed-in user only; unique (userId, productId).
- `modules/Storefront`: owner-editable content (`storefront_settings`); `storefront.settings.ts` validates every save.
- Cart: a guest row is found only by its id (never by "no user"); cart rows are changed only by their owner or staff.
- Meta purchase event: `utils/metaPurchase.ts` (pure, tested); refusals are logged.

## Customer messages (2026-12-04)
- `modules/Messaging`: `defaults.ts` (default templates `<event>.<channel>`, variables per event, default settings), `render.ts` (pure: placeholders, text→email HTML, SMS length, phone/email cleaning, channel choice, quiet hours; tests in `tests/messaging.test.ts`), `providers.ts` (Gmail, SMS gateway `SMS_PROVIDER`=bulksmsbd|http, WhatsApp Cloud API `WA_PHONE_NUMBER_ID`/`WA_ACCESS_TOKEN` with approved templates), `service.ts`, `routes.ts` (`/api/messages`).
- An edited template in `message_templates` always wins over the code default; `DELETE` puts the default back. Settings in `message_settings` key `main`.
- Events queue `message_logs` rows (deduped by `dedupeKey` `order:<id>:<event>:<CH>`); the sender (production only; `MESSAGES_ENABLED=0` stops it) runs every minute and sends only if the order still has that status. SMS/WhatsApp without a provider become MANUAL (one click in the admin outbox). Quiet hours and daily limits from settings. Orders older than 60 days never trigger messages.
- Call `onOrderStatus(orderId, next, previous)` wherever an order status changes, `onOrderPlaced(orderId)` when a website order is placed. Account emails go through `sendTemplatedEmail` (`helpers/emailSender/emails.ts`).
- Review link: `/review?order=<invoice>&t=<HMAC>` (`MESSAGE_LINK_SECRET`, else the access token secret). Order reviews store the reviewer's name in `title` (as the product page form does) and in `name`, `verified: true`. Public review reads drop `email` and `orderId`.
- Short ids: `utils/shortRef.ts` `nextRef(kind)` on create (expense, payment, stockPurchase, investorWithdrawal, discount, review, user, campaign), from 100001, counters in `counters`. New collections need a `ref` in `scripts/backfill-refs.js` (dry run by default, `--apply`; also creates the indexes).

## Expense categories (2026-12-04)
- `modules/Expense/expense.constant.ts`: one list, short names; each has `kind` COST or NOT_COST. NOT_COST (STAFF_ADVANCE, OWNER_DRAWING, STOCK_PAYMENT) stays in the cash ledger but is left out of profit (`getFinancialSummary` returns it as `moneyOutNotCost`). Never rename a stored `value`, only its label.
- `GET /api/expenses/quick-picks` feeds the admin Add Expense page (usual items, advance names, today/month totals, latest entries). `guessCategory(title)` only pre-fills picks.
- All old expenses were sorted into categories on 2026-12-04 (backup and change log in `~/deploy-backups/expense*category-backfill*`; script `~/kw-scripts/expense-category-backfill.js`).

## Khushbuwaala scent guide + home visits (2026-12-05, preview only; renamed from "Khushbuwaali" the same day)
- One journey, two services, both named in settings (default "Khushbuwaala" / "Khushbuwaala at Home"; shop pages `/scent-guide` and `/try-at-home`; AiSetting key `khushbuwaali` (internal, kept) holds `consultant` and `homeVisit`). Both start with `live: false`: then only admins or a request with header `x-preview-key` (the consultant's `previewKey`) can use them.
- `modules/Consultant`: rules-only quiz (`POST /api/consultant/quiz`, `rankPicks` in `consultant.pure.ts`) then AI chat (`POST /api/consultant/chat`, model `AI_CONSULTANT_MODEL`, default `chatModel`). The catalogue is put in a cached system block (60 s cache): live = only products with an approved `Product.scentProfile`; preview also uses ScentReview drafts/proposals marked UNVERIFIED. Lasting time only from approved data. The answer's `PICKS:`/`BLOGS:` lines are parsed and only known slugs kept. Guests: invited to sign in once after `guestNudgeAfter` answers, blocked after `guestDailyMessages`; signed-in `userDailyMessages`; `dailyUsd` cap. Phones/emails masked. Models `ConsultantChat`, `ConsultantMessage`.
- `modules/HomeVisit`: Dhaka city areas only, slots, notice hours, one visit per slot per fragrance expert (`maxPerSlot`). Nothing charged online: `fee` (0 at launch) and `regularFee` (200) are shown and paid with the purchase after the shop calls. Max 2 active bookings per phone. Admin moves status (REQUESTED → CONFIRMED → ON_THE_WAY → DONE / CANCELED / NO_SHOW), assigns the person, links the sale by order invoice. Model `HomeVisit` (ref kind `homeVisit`).
- Routes: `/api/consultant/{config,quiz,chat,mine,messages/:id/feedback}`, admin `/api/consultant/admin/{overview,chats,chats/:id,settings,preview-key}`; `/api/home-visits/{options,mine}`, `POST /api/home-visits`, admin `GET /api/home-visits/admin`, `PATCH /admin/:id`, `PATCH /admin/settings` (Super Admin). Tests in `tests/consultant.test.ts`.

## Policy pages (2026-12-05)
- Shipping, exchange, refund, privacy and terms text is edited in admin → Website → Policy pages. Stored in `storefront_settings` (key `policy-page:<slug>`, data `{en, bn, history:{en,bn}}`, last 10 versions per language); no Prisma change.
- `Storefront/policyText.ts`: the "page text" format (## headings, - lists, **bold**, [link](/x), > note, !> warning, !! red, ~ small, ---, | card | rows |). Plain text only: HTML and unsafe links are refused on save. The SAME file is copied to the storefront and admin `src/lib/policyText.ts`; change all three.
- `policyPages.defaults.ts` (also copied to the storefront as its offline fallback), `policyPages.pure.ts` (cleaning, history, public view, `factWarnings` against `orderPricing.ts` and the 7-day rule), tests `tests/policyPages.test.ts`.
- Routes: public `GET /api/storefront/policy-pages/:slug?lang=en|bn` (Bangla falls back to English); admin `GET /policy-pages-admin`, `GET /policy-pages-admin/:slug` (ADMIN, SUPER_ADMIN), `PUT /policy-pages-admin/:slug/:lang` and `POST .../restore` (SUPER_ADMIN; `baseSavedAt` → 409 if someone saved meanwhile; `{remove:true}` drops the Bangla version).
- Seed: `node scripts/seed-policy-pages.js` (dry run; `--apply` adds missing pages only, backup in `~/deploy-backups/data-policy-pages-*`).
