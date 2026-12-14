# SarMAudit

SarMAudit is Global Services' site audit platform, developed by SAR. The web administration panel and Expo field app use the same PHP API and MySQL database. The web interface does not use sample or browser-local records: empty database tables are shown as empty states.

## Run locally with XAMPP

1. Start Apache and MySQL.
2. Import `database/schema.sql` into MySQL. For an existing installation, apply any newer migration in `database/migrations/` once.
3. Copy `api/config.example.php` to `api/config.php` and set the MySQL connection values.
4. Open `/global_mAudit/api/health` to confirm the API and database are reachable.
5. Create the first administrator with `php tools/create_first_admin.php` from the project folder. Passwords must contain at least 8 characters.
6. Start the web development server with `npm install` and `npm run dev`. The Vite `/api` proxy forwards requests to the XAMPP API. Alternatively, run `npm run build` and open `/global_mAudit/dist/` in the browser.
7. Sign in to the web panel as admin. Add customer and bank records, create sites, create technician or housekeeper accounts, then assign sites to field staff.

The API uses password hashing, PHP sessions, CSRF protection for web changes, bearer tokens for field app sessions, role checks, prepared statements and an audit log. Evidence files are stored outside public access and served through an authenticated API endpoint.

## Expo field app

The app is in `mobile/`. It supports assigned-site lists, GPS check-in and check-out, camera evidence, checklist answers, incident notes, local SQLite drafts and retryable synchronization. Camera and location permissions are requested when needed; the app does not track location in the background.

Set `EXPO_PUBLIC_API_URL` in `mobile/.env` to an API address reachable from the device, then run `npm --prefix mobile start`. For a physical phone, use the development computer's LAN IP and keep both devices on the same network. Android emulator users can use `http://10.0.2.2/global_mAudit/api`; iOS simulator users can use `http://127.0.0.1/global_mAudit/api`.

Mobile sign-in is for active housekeeper and technician accounts. Create the field account and assign at least one active site from the web panel first. The app stores its revocable 30-day access token in the device's secure storage.

## Roles

- **Admin:** system setup and user administration.
- **Manager:** site operations, assignments and audit review.
- **Housekeeper / Technician:** field access for assigned sites and their own visits.

## Deployment

The local XAMPP setup uses HTTP for development. Production deployment requires HTTPS, production database credentials, appropriate evidence storage and backups, and production Android/iOS builds configured for the deployed API URL.
