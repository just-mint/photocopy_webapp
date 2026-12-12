# Direct browser-to-object-storage uploads

Customer browsers upload files directly to Cloudflare R2 using short-lived presigned URLs rather than routing file bytes through the Next.js application server. Although 100 orders per day is modest overall traffic, peak counter rushes bring up to 5 customers simultaneously uploading files up to 100 MB each, which would breach serverless payload limits or saturate memory on a low-cost (`$0–$5/month`) app server.
