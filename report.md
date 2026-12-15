# Photocopy web app review

Reviewed revision `518daa4`. The table maps each finding to the proposed fix and a regression check.

| Finding | Change | Expected result |
| --- | --- | --- |
| Concurrent order changes | Match the observed status on updates and expire only unpaid holds in one statement | Starting a print and cancelling the same queued order produce one successful transition. Paid holds survive expiry. |
| Shared upload keys | Sign the ordered list of upload keys with the customer identity or a guest proof and enforce a unique batch per order | An altered key list, a different account, or a second order using the batch is rejected. |
| Concurrent password resets | Claim an unused, unexpired code inside the password update transaction | Only one concurrent reset succeeds. |
| Large or partially failed purges | Delete up to 1,000 keys per request and propagate per-key errors | A 1,001-key purge uses two requests. Failed purges remain eligible for retry. |
| Mixed orders exceed the presign limit | Allow the combined file count across jobs | One 30-image bundle and a PDF can be submitted together. |
| Unreadable PDFs | Require the server to read a positive page count | Corrupt or encrypted PDFs fail before an order is inserted. |
| Lost order response | Retain the submitted payload for a retry and recover the order by batch | Retrying the same submission in the open form returns the original ID and access cookie without a second notification. |
| Account orders on the pickup board | Include the linked account in the server-side ownership check | A customer signed in on a second device can open their own order. |
| Cross-day pickups | Filter closed orders by Vietnam-local closure time | A weekend order collected on Monday appears in Monday's closed queue. |

## Deployment and verification

The database bootstrap adds two nullable order columns and a unique index. Existing orders retain their original access tokens. Deploy the form and both API routes together. Clients must include the upload proof returned by the presign endpoint.

Run `npm run typecheck`, `npm test`, and `npm run build`. The review was static. The checks above describe expected behavior.
