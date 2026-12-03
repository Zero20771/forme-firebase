# FORME Firebase edition
Uses existing HTML/CSS/JS UI, Express, Firebase Authentication and Cloud Firestore. No MySQL.

1. Create a dedicated development project at https://console.firebase.google.com/.
2. Authentication > Sign-in method > enable Email/Password.
3. Firestore Database > Create database, production mode. Publish the included firestore.rules in Rules. Browser clients are denied; the trusted Node server uses Admin SDK.
4. Project settings > General: copy Project ID and Web API Key (register a Web app if necessary). Project settings > Service accounts > Generate new private key. Save as serviceAccountKey.json in this folder. Never commit or share this file.
5. Copy .env.example to .env and fill values. Use a long random SESSION_SECRET. Node 20+ required.
6. In this folder run npm install, npm run seed, npm start. Visit http://localhost:3000. Do not use Live Server.
7. Login admin@forme.test or customer@forme.test, password Demo1234! (demo only). Create a promotion in admin UI, then test checkout as customer.

## Collections
customer (document ID = Firebase Auth UID), address, cart (UID), cart_item (UID_productID), product, inventory (productID), promotion, orders, order_item (orderID_productID). category and product_category are reserved for teammates and not created until documents are added. counters and promotion_codes support numeric IDs and unique promotion codes. Firebase Auth replaces password_hash. Customer and cart IDs are strings; other IDs numeric. Order items preserve product name and unit price. No SQL foreign keys; backend enforces relationships for these modules.

## Limits
Simulated payments, percentage discounts only, saved demo address, demo sessions in memory, not production ready. Other modules are sample support only. No live Firebase testing performed. Seed only in a dedicated test project; it sets demo profiles and address. Use separate private credentials for each authorized developer, never upload them to GitHub. Do not deploy demo credentials publicly.
