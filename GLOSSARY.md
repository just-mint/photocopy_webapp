# Photocopy Shop

Order intake, pricing, and counter fulfillment for a single-location family photocopy and printing shop serving walk-in and remote customers.

## Language

**Customer**:
A person who places an **Order** with the shop—either in person via the counter QR code or remotely via web link—without needing an account.
_Avoid_: User, client, buyer, member, guest

**Deposit**:
An upfront payment transfer required on high-value **Orders** before an **Operator** begins printing, protecting the shop against uncollected work.
_Avoid_: Pre-authorization, down payment, escrow

**Estimated Price**:
The provisional VND amount calculated automatically when an **Order** is submitted, subject to **Operator** review when exact page counts or color coverage cannot be determined upfront.
_Avoid_: Rough quote, draft total

**Final Price**:
The confirmed VND amount approved or adjusted by the **Operator** that the **Customer** pays for an **Order**.
_Avoid_: Invoice total, settled amount

**Finishing**:
Physical post-print work applied to a **Print Job**, such as stapling, tape binding with a cover, spiral binding, or laminating.
_Avoid_: Add-on, post-processing, packaging

**Operator**:
A family staff member at the shop counter who reviews, prints, finishes, and hands off **Orders** from the **Queue**.
_Avoid_: Admin, clerk, employee, agent

**Order**:
A single request submitted by a **Customer** under one **Pickup Code**, consisting strictly of one or more digital **Print Jobs** to be fulfilled and paid for at the shop.
_Avoid_: Transaction, ticket, cart, booking

**Owner**:
The family shop proprietor authorized to configure pricing rules, bank payment details, and view daily revenue totals.
_Avoid_: Superadmin, manager, root

**Pickup Board**:
The public live display on the shop homepage showing **Orders** currently in progress or ready for pickup by **Pickup Code** and masked **Customer** identifier, without exposing files or prices.
_Avoid_: Status feed, public queue, order wall

**Pickup Code**:
A short daily-rotating identifier (such as `#A12` one day and `#B12` the next) assigned to an **Order** so the **Customer** and **Operator** can match finished work without logins or overnight ID collisions.
_Avoid_: Tracking number, order hash, reference ID

**Print Job**:
A single uploaded digital document or image set within an **Order**, paired with its print specifications and **Finishing** choices.
_Avoid_: Line item, task, attachment, sub-order

**Queue**:
The live list of active **Orders** waiting to be printed, in progress, or ready for pickup at the shop counter.
_Avoid_: Backlog, pipeline
