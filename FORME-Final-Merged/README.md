# FORME — repaired teammate baseline

Node.js / Express / Firebase Authentication / Cloud Firestore. Customer, cart, order and promotion features retain the latest teammate source. Simulated payment only. No real payment processing.

## Local setup (Windows PowerShell)

Use Node.js 24.12+ LTS and Java 21+. Run from this directory.

```powershell
npm.cmd ci
Copy-Item .env.example .env
```
Set `SESSION_SECRET` and `DEMO_PASSWORD` in `.env` to your own local values (password at least 8 characters). Keep both emulator hosts and the `demo-` project ID.

In terminal 1:
```powershell
npx.cmd firebase-tools emulators:start --only "auth,firestore" --project demo-forme-local
```
In terminal 2, after the emulators are ready:
```powershell
npm.cmd run seed
npm.cmd start
```
Open http://localhost:3000. Sign in as `admin@forme.test` or `customer@forme.test` with your chosen DEMO_PASSWORD. Seed is for fresh local demos only; it is not a cloud migration or reset command. With `DEMO_OTP_CONSOLE=true`, registration codes are printed in the local server terminal instead of being emailed. The browser verification steps remain unchanged.

## Authorized cloud use
Remove both emulator settings and set FIREBASE_PROJECT_ID, FIREBASE_API_KEY, GOOGLE_APPLICATION_CREDENTIALS (private service account file or ADC) and a strong SESSION_SECRET. Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, optional SMTP_SECURE=true. Do not run seed or local OTP mode on the cloud. Never commit credentials. Existing documents remain compatible; new OTP challenges use a nonce, and incomplete account deletion may have a `deleting` marker. Legacy sessions should be re-established after deployment. Do not deploy to a shared database until real emulator/browser acceptance is complete.

## Tests
`npm.cmd test` runs isolated Node route-handler tests using a memory adapter. These do not establish real Firebase, email or browser behavior. See TEST_REPORT in the delivery package.

## Integrated management modules
Admin sidebar: Products and Inventory. Create a product with one or more categories, create stock, then browse/search/filter as customer. The local seed initializes categories. For authorized existing cloud data, initialize missing categories with `ALLOW_CATEGORY_INIT=true` and `npm run categories` only after review. This does not assign existing products automatically. Product and inventory document keys and historical snapshots are retained.
