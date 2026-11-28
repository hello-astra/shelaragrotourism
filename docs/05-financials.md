# 5. Payments & Financial Rules

## 5.1 Principles

1. **Revenue comes from bookings; collections come from payments.** The two are never added together, so money is never recognised twice.
2. **Every rupee received or returned is a payment transaction.** A booking has any number of `payments` (partial payments, advances, balance at check-out, refunds). Nothing is stored as a single "amount paid" field that staff overwrite.
3. **Only `VERIFIED` transactions count.** Guest-submitted UPI references arrive as `PENDING_VERIFICATION` and do not change balances until staff verify them.
4. **Corrections are reversals, not edits.** A wrong entry is `VOIDED` (with reason, audited) and re-recorded.
5. **All figures are integers in paise** and are recomputed from source rows, never incrementally patched.

## 5.2 Payment methods

| Method | Who can use it | Collection bucket |
|---|---|---|
| `CASH` | guest (pay at hotel) and staff | **Cash** — the Excel "Balance Amount with Kaka" |
| `UPI` | guest (pays to the hotel VPA and submits the UTR) and staff | **Bank** |
| `BANK_TRANSFER` | staff only (NEFT/IMPS, OTA payouts); can be disabled in settings | **Bank** |

No payment gateway is integrated in this version. The website shows the hotel's UPI ID and a `upi://pay` QR code with the exact amount and booking reference; the guest can submit the UTR, which staff verify against the bank statement.

**Stage** — each payment is an `ADVANCE` or a `FINAL` (remaining) payment. With the default rule `advanceRule = BEFORE_CHECK_IN`, payments dated before the check-in date are advances and the rest are final payments; with `MANUAL`, staff choose.

## 5.3 Booking-level figures (`booking.finance`)

| Figure | Formula |
|---|---|
| Room charges | Σ lines Σ nights `nightlyRate` |
| Extra-guest charges | Σ lines `extraGuestPerNight × nights` |
| Discount amount | Σ promotion + coupon + manual discounts (capped at room + extra-guest charges) |
| Taxes | Per configured slab on the discounted room amount (disabled by default) |
| **Total booking amount** (`grandTotal`) | room charges + extra-guest charges − discounts + taxes |
| **Chargeable** | `grandTotal` for active/completed stays; cancellation fee for `CANCELLED`; no-show fee for `NO_SHOW` |
| Paid | Σ verified `PAYMENT` amounts |
| Refunded | Σ verified `REFUND` amounts |
| Net paid | paid − refunded |
| **Advance amount (bank)** | Σ verified bank-bucket payments with stage `ADVANCE` |
| **Final amount (bank)** | Σ verified bank-bucket payments with stage `FINAL` |
| **Cash collection ("with Kaka")** | Σ verified `CASH` payments |
| **Outstanding balance** (`balanceDue`) | max(0, chargeable − net paid) |
| Refund due | max(0, net paid − chargeable) |
| OTA commission / adjustment | entered per OTA booking (amount or %); **never** deducted from room revenue unless `otaCommissionTreatment = NET` |
| Payment status | `UNPAID` (net paid = 0) · `PARTIALLY_PAID` · `PAID` (balance 0) · `REFUND_DUE` |

The Excel identities hold: **Total RNS = No. of Rooms × Nights** and **Total Amount = Rate × Rooms × Nights** (when the rate is uniform; with dynamic pricing the register shows the average nightly rate and the total is the exact sum of nightly rates).

## 5.4 Excel column mapping

| Excel column | Register column / source |
|---|---|
| Sr. No. | Row number within the selected period (imported rows keep their original number in `legacy.srNo`) |
| Guest Name | `guest.name` |
| Rate | Average nightly room rate per room (`roomCharges / roomNights`) |
| Check In / Check Out | `checkIn` / `checkOut` |
| No. of Rooms | `rooms.length` |
| Nights | `nights` |
| Total RNS | `roomNights` |
| Total Amount | `grandTotal` (chargeable for cancelled / no-show rows) |
| Advance Amount in Bank | `finance.bankAdvance` |
| Final Amount in Bank | `finance.bankFinal` |
| Balance Amount with Kaka | `finance.cashTotal` (label configurable: `settings.finance.cashHolderLabel`) |
| Remarks / Discount | `pricing.discountTotal` + internal remarks (+ imported legacy remark) |

Additional register columns: booking reference, source/channel, room category, status, payment status, OTA commission, refunds, outstanding balance.

## 5.5 Monthly financial summary

For each month (or any date range):

| Metric | Definition (defaults) |
|---|---|
| **Total No. of RNS** | Σ room nights of non-cancelled, non-no-show bookings in the period |
| **Amount in Bank (Advance + Remaining)** | Σ bank advance + Σ bank final |
| **Room Revenue** | Σ room charges − room-level discounts (+ extra-guest charges when `extraGuestRevenue = ROOM`) |
| **Total Revenue** | Room revenue + extra-guest charges (when booked to OTHER) + retained cancellation and no-show fees (+ other charges). Taxes are reported separately and excluded. |
| **Balance with Kaka (Cash)** | Σ cash collections |
| Also shown | OTA commission, net revenue after commission, refunds, outstanding balance, booking counts by source |

## 5.6 Configurable rules (`settings.finance`)

| Flag | Values | Default | Effect |
|---|---|---|---|
| `periodBasis` | `CHECK_IN` · `STAY_NIGHT` | `CHECK_IN` | Which month a booking's RNS and revenue belong to. `CHECK_IN` reproduces the Excel sheet (whole booking in its arrival month). `STAY_NIGHT` is accrual accounting (each night in its own month — a stay across 31 Dec splits across two months). |
| `collectionsBasis` | `BOOKING_PERIOD` · `PAYMENT_DATE` | `BOOKING_PERIOD` | `BOOKING_PERIOD` attributes collections to the booking's period (Excel behaviour). `PAYMENT_DATE` is a cash-flow view: money counted in the month it was received. |
| `advanceRule` | `BEFORE_CHECK_IN` · `MANUAL` | `BEFORE_CHECK_IN` | How the advance/final stage is assigned. |
| `extraGuestRevenue` | `ROOM` · `OTHER` | `ROOM` | Whether extra-guest charges count as room revenue. |
| `otaCommissionTreatment` | `EXPENSE` · `NET` | `EXPENSE` | `EXPENSE` keeps revenue gross and reports commission separately; `NET` reports revenue net of commission. |
| `recognisePending` | boolean | `false` | Whether `PENDING` bookings count in revenue/RNS. |
| `cashHolderLabel` | text | `Kaka` | Label used for the cash column in UI and exports. |

Changing a flag changes reports only — never stored transactions — so the same data can be viewed under either convention.

## 5.7 Analytics definitions

* **Occupancy %** = room nights sold ÷ room nights available (`totalRooms − blocked`) per night, from `inventoryDays`.
* **ADR** = room revenue ÷ room nights sold. **RevPAR** = room revenue ÷ room nights available (= ADR × occupancy).
* **Cancellation rate** = bookings cancelled ÷ bookings created in the period.
* **Direct vs OTA** = `source ∈ {WEBSITE, ADMIN}` vs `source = OTA` (legacy rows are reported separately).
