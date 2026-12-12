# Family Photocopy Shop Web App — Specification & Implementation Plan

> [!NOTE]
> Domain vocabulary is defined in [GLOSSARY.md](file:///C:/Users/Minh/.gemini/antigravity/scratch/photocopy-shop/GLOSSARY.md). Key architectural decisions are recorded in [0001-cloud-hosting-with-ephemeral-files.md](file:///C:/Users/Minh/.gemini/antigravity/scratch/photocopy-shop/docs/adr/0001-cloud-hosting-with-ephemeral-files.md), [0002-direct-object-storage-uploads.md](file:///C:/Users/Minh/.gemini/antigravity/scratch/photocopy-shop/docs/adr/0002-direct-object-storage-uploads.md), and [0003-public-pickup-board-without-accounts-or-sms.md](file:///C:/Users/Minh/.gemini/antigravity/scratch/photocopy-shop/docs/adr/0003-public-pickup-board-without-accounts-or-sms.md).

## 1. Goals & Operational Profile

- **Shop profile**: Single-location family photocopy & digital print shop in Vietnam (Vietnamese UI, VND `đ` pricing).
- **Workload**: ~100 **Orders**/day (~3,000/month), with peak rushes of **~5 concurrent active Customers** uploading files from phones or waiting at the counter while **1–2 family Operators** fulfill work on Windows counter PCs connected to commercial copiers/printers. Extra submissions queue smoothly without slot caps.
- **Core problem solved**: Eliminate chaotic Zalo/USB file handoffs, lost print instructions, manual price math, and "is mine done yet?" counter crowding—while staying available 24/7 for remote pre-orders at ~\$0–\$5/month (`~0–150,000đ`/month).

### Scope Boundaries (v1)

| In Scope (v1) | Out of Scope (v1 — Cleanly Deferred) |
| :--- | :--- |
| Walk-in QR file-drop & remote web pre-orders (zero login) | Customer accounts, passwords, & saved file history (v2) |
| Digital uploaded **Print Jobs** (PDF, Word/Excel, phone images) | Standalone walk-in paper-to-paper copy logging & retail POS |
| Automatic **Estimated Price** + 1-click **Operator Final Price** | Monthly credit tabs (*ghi sổ / công nợ*) & paper/toner inventory |
| Public homepage **Pickup Board** + 4-digit phone detail lookup | Automated SMS / Zalo ZNS alerts (requires OA registration + fees) |
| Threshold-based **Deposit** hold + dynamic **VietQR** generation | Paid third-party bank webhooks (SePay/Casso) |
| Counter **Queue** with sound chimes & multi-image PDF bundling | Local courier delivery management (In-Shop Pickup only) |
| **Counter PIN** + **Owner PIN**, shop hours toggle, daily totals | Direct OS printer-spooler integration (uses Windows copier driver) |

---

## 2. Order Lifecycle & Pickup Code Rules

### State Machine

```mermaid
stateDiagram-v2
    state "Queued (Cho xu ly)" as Queued
    state "Awaiting Deposit (Cho dat coc)" as AwaitingDeposit
    state "Printing (Dang in & gia cong)" as Printing
    state "Ready for Pickup (Da xong - moi nhan)" as Ready
    state "Picked Up (Da giao & thu tien)" as PickedUp
    state "Cancelled (Da huy)" as Cancelled

    [*] --> Queued: Below Deposit threshold
    [*] --> AwaitingDeposit: At or above Deposit threshold

    Queued --> Printing: Operator clicks Start Printing
    Queued --> Cancelled: Customer or Operator cancels

    AwaitingDeposit --> Printing: Deposit confirmed OR Walk-in Operator override
    AwaitingDeposit --> Cancelled: Customer/Operator cancels OR 48h unpaid expiry

    Printing --> Ready: Operator marks finished
    Printing --> Cancelled: Operator cancels (e.g. corrupt file)

    Ready --> PickedUp: Paid (Cash or VietQR) & handed off
    Ready --> Cancelled: Operator closes unclaimed order
```

### Key Lifecycle Rules

1. **Daily-Rotating `Pickup Code`**:
   - Format: `#<DayLetter><2-digit sequence>` (e.g., `#A01`–`#A99` on day 1, `#B01`–`#B99` on day 2, cycling through 12 unambiguous letters `A, B, C, D, E, F, G, H, K, M, N, P` and expanding to 3 digits `#A100+` if orders exceed 99).
   - Sequence resets at `00:00 Asia/Ho_Chi_Minh` (`UTC+7`). Rotating the letter prefix guarantees an uncollected evening `#A12` never collides with next morning's `#B12`.
2. **Walk-in Override on `Awaiting Deposit`**:
   - Any unpaid **Order** with `estimated_price >= deposit_threshold` (default `50,000đ`, configurable by **Owner**) enters `Awaiting Deposit` and displays the shop's dynamic **VietQR** to the **Customer**.
   - It appears immediately in the **Operator Queue** tagged `Chờ đặt cọc`. If the **Customer** is standing physically at the counter, the **Operator** can click **Bắt đầu in ngay** (`Start Printing`) in one click without waiting for a bank transfer.
3. **Cancellation Lock**:
   - A **Customer** can self-cancel from their private order view *only* while status is `Queued` or `Awaiting Deposit`. Once status enters `Printing`, only an **Operator** can cancel.
4. **Weekend-Safe File Cleanup**:
   - Raw files in Cloudflare R2 are **never** deleted based on upload timestamp.
   - Unpaid `Awaiting Deposit` **Orders** auto-transition to `Cancelled` after **48 hours**.
   - Source files and bundled PDFs are purged from R2 **24 hours after** an **Order** reaches `Picked Up` or `Cancelled`, retaining order metadata and VND totals in Postgres.

---

## 3. Customer Experience (Vietnamese UI)

### 3.1 Homepage (`/`) — Upload CTA + Live `Pickup Board`
- **Shop Availability Banner**: Displays regular opening hours plus live status controlled by the **Operator's** 1-click toggle:
  - **Open**: `Đang mở cửa — Nhận in lấy ngay`
  - **After-Hours / Paused**: `Quán đang nghỉ — Nhận đơn in trước cho ca mở cửa tiếp theo` (uploads remain open 24/7).
- **Primary Action**: Prominent **"Gửi file in ngay"** button launching/scrolling directly to the order form (optimized for mobile Safari/Chrome after scanning the counter QR stand).
- **Live `Pickup Board`** (auto-refreshes via SSE / 5-second polling):
  - **Column 1 — Đang xử lý** (`Queued`, `Awaiting Deposit`, `Printing`)
  - **Column 2 — Đã in xong · Mời nhận** (`Ready for Pickup`)
  - **Strict Privacy Masking**: Each entry shows *only* `#A12 · Minh · ***456` (`Pickup Code`, display name truncated to 12 chars, and last 3 digits of phone). File names, page counts, prices, and full phone numbers are never exposed on public endpoints.
  - **Opening Private Details**: Tapping an entry opens `/orders/[id]` immediately on the phone browser that placed it (via a signed HttpOnly order-access cookie), or prompts for the **last 4 digits of the phone number** on any other device.

### 3.2 Order Submission Form
- **Limits**: Up to **10 `Print Jobs`** per **Order**; up to **100 MB** per file.
- **Accepted File Formats**:
  - Documents: `.pdf`, `.docx`, `.xlsx`
  - Phone photos / scans: `.jpg`, `.jpeg`, `.png`, `.webp`, `.heic` (multiple images selected together form a single **Print Job** and are bundled server-side into one print-ready PDF).
- **Per-`Print Job` Settings** (pre-filled with fast defaults: `1 bản · Đen trắng · 2 mặt · A4 · Tất cả trang · Không gia công`):
  - **Số bản** (`copies`: `1–999`)
  - **Màu in** (`color_mode`: *Đen trắng* | *In màu*)
  - **Số mặt** (`sides`: *In 2 mặt* | *In 1 mặt*)
  - **Khổ giấy & Bìa** (`paper_size`: `A4` | `A3` | `A5`; `cover_type`: *Không bìa* | *Bìa bóng kính* | *Bìa màu* | *Bìa cứng*)
  - **Trang in & Gộp trang** (`page_range`: *Tất cả* or custom e.g. `1-20, 25`; `pages_per_side`: `1` | `2` slides/side)
  - **Gia công (`Finishing`)**: *Không* | *Bấm kim* | *Đóng cuốn băng keo* | *Đóng lò xo* | *Ép plastic*
  - **Ghi chú thêm** (`note`: optional free text per job)
- **Customer Contact**: Name/Nickname (required) + Phone number (required, 10 digits).

### 3.3 Private Order Status Card (`/orders/[id]`)
- Shows large `#A12` badge, live state, itemized **Print Jobs**, **Estimated Price** (or confirmed **Final Price**), any **Operator** note (e.g., font/page adjustment notice), pre-print **Hủy đơn** button, and a dynamic **VietQR** image pre-filled with bank account, exact VND amount, and transfer memo `IN A12`.

---

## 4. Pricing Engine Specification (VND)

For each **Print Job**:
1. **Selected pages (`N`)**: Auto-counted in-browser/server for PDFs and image sets (`1 image = 1 page`); for `.docx`/`.xlsx`, customer may optionally enter expected pages (otherwise `N = null` until **Operator** confirms).
2. **Printed sides per copy (`L`)**: `L = ceil(N / pages_per_side)`.
3. **Physical sheets per copy (`P`)**:
   - **1-sided (`simplex`)**: `P = L` single-sided sheets.
   - **2-sided (`duplex`)**: `P_duplex = floor(L / 2)` duplex sheets + `P_odd = L % 2` single-sided sheet (`ceil(L / 2)` physical sheets total).
4. **Volume Discount Tier Lookup**:
   - Shop defines unit prices per `(paper_size, color_mode, simplex | duplex)` across configurable sheet-count brackets (e.g., `1–19`, `20–99`, `100+` total sheets across the job/order).
5. **Job & Order Total**:
   - `job_total = (printing_cost_per_copy + cover_fee + finishing_fee) * copies`
   - `order_raw_total = sum(job_total)`
   - **Cash Rounding**: Rounded to the nearest **`1,000đ`** (configurable by **Owner**: `1,000đ`, `500đ`, or exact; minimum order floor e.g. `1,000đ` when > 0).
6. **Exact vs. Provisional (`Estimated Price`)**:
   - Marked **Exact** when all jobs are PDFs/images in B&W; marked **Tạm tính (`Estimated Price`)** whenever an order contains `.docx`/`.xlsx` or Color jobs until the **Operator** clicks confirm or edits `Final Price`.

---

## 5. Counter Dashboard & Owner Administration

### 5.1 Two-Tier PIN Security
- **Counter PIN** (`/counter/login`): Issues a 30-day HttpOnly session cookie on the shop's counter PC; rate-limited (`5 failed attempts / 15 min / IP`). Grants access to the live **Queue**, file downloads, price confirmation, payment marking, and the Open/After-Hours switch.
- **Owner PIN** (`/counter/owner`): Issues a 30-minute elevated cookie required to edit pricing tiers, deposit threshold, **VietQR** bank details, PINs, or view the daily revenue report.

### 5.2 Operator Live `Queue` (`/counter`)
- **Real-Time Chime**: Plays an audible *"Ting!"* (Web Audio API with mute toggle) as soon as a new **Order** arrives.
- **Scannable Job Cards**: Displays `#A12`, Customer Name + clickable phone, timestamp, `Awaiting Deposit` warning if applicable, bold spec tags (`2 BẢN · A4 · 2 MẶT · ĐÓNG LÒ XO`), and customer notes.
- **1-Click File Handling**:
  - **PDF**: `Mở in ngay` (opens PDF directly in a new browser tab for `Ctrl+P` to Ricoh/Toshiba/Canon Windows drivers) + `Tải file`.
  - **Multi-Image / HEIC**: `Mở PDF đã gộp` (server converts `.heic`/`.webp`/`.jpg`/`.png` and bundles them into a clean A4 PDF) + `Tải ảnh gốc (.zip)`.
  - **Word / Excel**: `Tải file gốc` to open directly in local Microsoft Office.
- **Price & Handoff Controls**:
  - Editable **Final Price** box (pre-filled with `Estimated Price`) + optional note to **Customer**.
  - 1-click workflow buttons: `Bắt đầu in` -> `Đã in xong` -> `Đã thu Tiền mặt` / `Đã thu VietQR`.

### 5.3 Owner Settings & Daily Web Summary (`/counter/settings`, `/counter/reports`)
- Editable VND price table (sizes, B&W/Color, 1/2-sided, volume brackets, covers, **Finishing** options, rounding unit, `deposit_threshold`).
- **VietQR** configuration (Bank BIN, account number, account name — generates live test QR preview).
- Printable **Counter QR Stand PDF** generator (shop name + QR pointing to `/`).
- **Daily Summary**: Date picker showing total completed web **Orders**, cancelled count, and total **Final Price** collected split by **Cash** vs. **VietQR**.

---

## 6. System Architecture, Data Schema & Cost Profile

```mermaid
flowchart LR
    Phone["Customer Phone or PC"] -- "1. Presigned PUT (up to 100 MB)" --> R2["Cloudflare R2 Storage"]
    Phone -- "2. Submit Order & Poll Pickup Board" --> App["Next.js App (TypeScript)"]
    App <--> DB[("PostgreSQL")]
    App -- "Bundle Images/HEIC to PDF & Signed Read URLs" --> R2
    Cron["Hourly Cleanup Job"] -- "Expire 48h Holds & Purge 24h Closed Files" --> App
    CounterPC["Shop Windows Counter PC"] -- "Live Queue + 1-Click PDF Open" --> App
    CounterPC -- "Ctrl+P via Windows Driver" --> Copier["Shop Copiers & Printers"]
```

### Core Database Tables (PostgreSQL)
- `shop_settings`: singleton row (`is_open`, `opening_hours_text`, `deposit_threshold_vnd`, `rounding_unit_vnd`, `bank_bin`, `bank_account_no`, `bank_account_name`, `counter_pin_hash`, `owner_pin_hash`, `updated_at`).
- `pricing_rules`: configurable JSONB/structured matrix of paper rates, volume brackets, cover fees, and finishing fees.
- `orders`: `id` (UUID), `pickup_code` (`#A12`), `business_date` (`DATE`), `customer_name`, `customer_phone`, `phone_last4`, `access_token_hash`, `status` (`queued` | `awaiting_deposit` | `printing` | `ready` | `picked_up` | `cancelled`), `is_price_estimate` (`BOOLEAN`), `estimated_price_vnd`, `final_price_vnd`, `payment_method` (`none` | `cash` | `vietqr`), `deposit_paid` (`BOOLEAN`), `operator_note`, `created_at`, `closed_at`, `files_purged_at`.
- `print_jobs`: `id`, `order_id`, `sort_order`, `job_kind` (`pdf` | `office` | `image_bundle`), `original_filenames` (`TEXT[]`), `r2_original_keys` (`TEXT[]`), `r2_print_pdf_key` (`TEXT`), `total_size_bytes`, `detected_pages`, `copies`, `color_mode`, `sides`, `paper_size`, `cover_type`, `page_range`, `pages_per_side`, `finishing`, `customer_note`, `job_price_vnd`.

### Monthly Cost Estimate (~100 Orders/Day)
- **Cloudflare R2**: ~1–3 GB active storage at any time (with 24h post-closure purge) -> **\$0/month** (within 10 GB free tier, \$0 egress).
- **PostgreSQL** (Neon / Supabase free tier or local on VPS): < 50 MB/year of metadata -> **\$0/month**.
- **App Hosting** (VPS or Next.js host): **\$0–\$5/month** (`~0–130,000đ`/month) + optional custom domain (`~250,000đ`/year).

---

## 7. Phased Implementation Plan

1. **Phase 1 — Project Scaffold, Database & Pricing Engine**:
   - Initialize Next.js (TypeScript, Tailwind CSS) + Drizzle/Prisma Postgres schema (`shop_settings`, `pricing_rules`, `orders`, `print_jobs`).
   - Implement pure TypeScript VND pricing calculator (duplex sheet math, volume tiers, **Finishing** fees, `1,000đ` rounding) + unit tests.
   - Implement **Counter PIN** and **Owner PIN** authentication middleware with IP rate-limiting.
2. **Phase 2 — Direct R2 Upload, Image-to-PDF Bundler & Customer Order Flow**:
   - Presigned R2 upload endpoint enforcing file types, max 10 jobs/order, and max 100 MB/file.
   - Client-side PDF page counting + server-side `sharp`/`pdf-lib` bundler converting multi-image/HEIC jobs into a single print-ready A4 PDF.
   - Vietnamese Customer upload UI with live price preview, daily-rotating `#A01` **Pickup Code** generator, and private `/orders/[id]` view with dynamic **VietQR** and pre-print self-cancel.
3. **Phase 3 — Live Homepage `Pickup Board` & Privacy Verification**:
   - Build live homepage `Đang xử lý` and `Đã in xong` boards exposing strictly masked `#A12 · Minh · ***456` payloads, plus 4-digit phone verification modal for cross-device private status lookup.
4. **Phase 4 — Counter `Queue`, Owner Admin & Weekend-Safe Cleanup**:
   - Build `/counter` live dashboard with Web Audio new-order chime, Open/After-Hours banner toggle, 1-click PDF open/download, inline **Final Price** confirmation, and 1-click `Start Printing` walk-in override.
   - Build `/counter/settings` (price matrix, VietQR setup, printable Counter QR stand) and `/counter/reports` (daily Cash vs. VietQR totals).
   - Add hourly cleanup job expiring 48h `Awaiting Deposit` holds and purging R2 objects 24h after `Picked Up` / `Cancelled`.
