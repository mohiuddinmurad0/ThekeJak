# ThekeJak

A Bengali web app for turning personal memories into a gift book. Family, Anniversary, and Farewell use the same editor and ordering workflow.

[Build and launch checklist](TODO.md)

## Run locally

Use Node.js 22.18 or newer.

```sh
npm ci
npm run dev
npm test
npm run build
```

The landing page and editable text preview work without external accounts. Local development leaves remote AI bindings disabled by default. After authenticating Wrangler, set `THEKEJAK_REMOTE_AI=1` for live speech-to-text and editing during local development. The app falls back to the original text when model editing is unavailable. Audio users can switch to writing when transcription is unavailable.

## Connect a Supabase Free project

1. Run the two SQL files in [supabase/migrations](supabase/migrations) in filename order. Use a new ThekeJak project. They create the tables, three private buckets, RLS, and transactional RPCs. Keep the `private` schema out of the exposed API schemas.
2. Enable [Google sign-in](https://supabase.com/docs/guides/auth/social-sign-in/auth-google). Configure the Google OAuth callback from the Supabase dashboard. In Supabase Auth URL Configuration, allow the local and deployed application URLs used for `/checkout`, `/orders`, and `/admin`.
3. Copy `.dev.vars.example` to `.dev.vars` and set the Supabase URL, publishable key, and server secret key. Store production values in Cloudflare Worker secrets. Set `BANK_TRANSFER_DETAILS` for direct bank transfer, `BKASH_PAYMENT_URL` for a bKash Business payment link, or `BKASH_MERCHANT_NUMBER` for an active 11-digit bKash Merchant or PRA number. Checkout uses the first valid option in that order.
4. Sign into the app once as the intended admin. Add that confirmed account from Supabase SQL Editor.

```sql
insert into private.storybook_admins (user_id)
select id from auth.users
where lower(email) = lower('you@example.com')
  and email_confirmed_at is not null
on conflict (user_id) do nothing;
```

## Publish and verify

The public site runs at [thekejak.pages.dev](https://thekejak.pages.dev). The Pages project serves the frontend and uses its production `THEKEJAK` service binding to call the `thekejak` Worker for the API. Run `npm run build:pages` and upload the contents of `dist/pages` to the existing Pages project as a ZIP. Keep `_worker.js` at the archive root.

Authenticate Wrangler, select the account you intend to use, and configure secrets with `npx wrangler secret put NAME`. The dotfiles for local secrets are ignored by Git.

```sh
npm run deploy
```

- Set `BANK_TRANSFER_DETAILS` to a JSON object with string fields `bankName`, `accountName`, `accountNumber`, `branch`, and `routingNumber`. Use a bank account authorized to receive business payments. The buyer sees these details on their signed-in pending order. The public configuration exposes only whether bank transfer is available.
- For bank transfer, match the credited amount and receipt reference in the recipient bank account before approving the payment. The order also displays a short reference for the buyer to include in their transfer memo.
- Open each of the three landing links from a phone. Try a written story and a short Bengali voice note. The first page is editable and carries into checkout.
- Use two customer accounts and one admin on the deployed installation. Verify a test order of ৳1,490 against the amount and TrxID in the bKash Merchant app, business dashboard, or merchant payment notification. Collect five stories, publish the draft, request one revision, publish the updated draft, approve it, then publish and download the final PDF. Use one customer account to check that it cannot read the other's drafts or files.
- The admin assembles the final book outside the app, then uploads the draft and final PDFs. Customer media goes directly to private Supabase Storage. Previews retain the picture and edited story in the browser until order material is uploaded.
- Link a Family Reel directly to `/create/family?utm_campaign=family_reel_01`. Show an old photograph for four seconds, play a short voice clip, then show the resulting page and the button to try it.

## Hero artwork

`public/storybook-hero.jpg` is a sample image made with the built-in ImageGen tool. Prompt: Photoreal ecommerce hero for a Bangladeshi personalized Bengali family memory book. Wide 3:2 editorial tabletop photo of a single deep burgundy linen hardcover, with an inset sepia image of a smiling grandmother and her daughter, a few loose family snapshots, and natural warm afternoon shadows. Show the complete book with no lettering or watermark.
