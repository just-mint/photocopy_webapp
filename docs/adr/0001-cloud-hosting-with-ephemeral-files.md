# Cloud hosting with post-completion 24-hour file deletion

We host the web application in the cloud rather than on the shop's counter PC so remote customers can place pre-orders late at night or over closed days when shop computers are turned off, with operators downloading files to print through their existing Windows copier drivers. Uploaded source files are automatically deleted 24 hours after an order reaches `Picked Up` or `Cancelled` (with unpaid deposit holds auto-cancelling after 48 hours)—preserving unprinted weekend pre-orders while protecting sensitive customer documents (such as ID cards and contracts) and keeping storage costs near zero.

## Considered Options

- **Self-hosting on the shop counter PC via tunnel**: Rejected because powering off the counter PC after hours or brief shop internet dropouts would take remote pre-ordering offline.
- **Bucket-wide 24-hour deletion from upload time**: Rejected because pre-orders submitted on Saturday evening while the shop is closed Sunday would lose their files before Monday morning.
- **Retaining uploaded files indefinitely**: Rejected because storing customer IDs and textbooks long-term creates privacy liability and growing storage costs without serving guest-only workflows.
