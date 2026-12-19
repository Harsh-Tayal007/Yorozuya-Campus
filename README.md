# Unizuya

Unizuya is a campus web app for browsing academic material, discussing coursework and managing student and teacher tasks. This repository contains a React single-page app, a Vercel sitemap endpoint, three Cloudflare Workers and two separately installed Appwrite Functions.

> **Before connecting a real project**
>
> Use an isolated project with synthetic accounts. Keep the recovery and Cloudinary deletion Functions inaccessible to untrusted clients until the authorization issues below are fixed. The current storage and stats clients send shared credentials from browser code. Omit these integrations for a local build. Replace hardcoded service destinations before using a fork with real accounts.

## Quick start

Tested on Node.js **22.14.0** with npm **11.6.1**. The lockfile resolves Vite **7.3.8**. Its Node engine range is `^20.19.0 || >=22.12.0`. The project has no npm version constraint. Use Git and the npm lockfiles. On Windows, `npm.cmd` also works when script execution policy blocks the PowerShell shim.

```sh
git clone https://github.com/Harsh-Tayal007/Yorozuya-Campus.git
cd Yorozuya-Campus
npm ci
npm run build
```

**The minimum build environment is empty.** Vite can emit `dist/` with no `.env` file. To run the browser client, create a local, ignored `.env` in the repository root. Start with your project's public identifiers, then add the collection IDs for the features you will exercise. Replace the placeholders.

```dotenv
VITE_APPWRITE_ENDPOINT=https://YOUR_REGION.cloud.appwrite.io/v1
VITE_APPWRITE_PROJECT_ID=YOUR_PROJECT_ID
VITE_APPWRITE_DATABASE_ID=YOUR_DATABASE_ID
VITE_APPWRITE_USERS_COLLECTION_ID=users
VITE_APPWRITE_UNIVERSITIES_COLLECTION_ID=universities
VITE_APPWRITE_PROGRAMS_COLLECTION_ID=programs
VITE_APPWRITE_BRANCHES_COLLECTION_ID=branches
```

```sh
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) or the URL Vite prints if the port is busy. Restart after changing `.env`. [The Appwrite client](src/lib/appwrite.js) constructs its endpoint during module import. A build without configuration is a compilation check only. A functioning login also needs a registered Web platform, Auth, the profile database and appropriate permissions.

| Command | Purpose |
|---|---|
| `npm ci` | Install the root lockfile. Function dependencies are separate. |
| `npm run dev` | Run Vite with the development PWA enabled. |
| `npm run build` | Emit the production SPA, manifest and generated service worker in `dist/`. |
| `npm run preview` | Serve the built frontend locally, normally on port 4173. Vercel edge routing runs separately. |
| `npm run lint` | Run ESLint across the repository. Existing errors cause a nonzero exit. |
| `node --test src/lib/pwaInstall.test.js src/lib/pwaWorker.test.js` | Exercise the mobile install flow and notification handlers with simulated browser events. |
| `node --test src/lib/queryPersistence.test.js` | Check that reloading during a fetch restores completed results and excludes failed queries and forum data. |
| `node --test src/services/shared/statsBatcher.test.js workers/unizuya-stats/ledger.test.js` | Check statistics delivery, duplicate retries, calendar windows and archival with Node 22.14 or newer. |
| `node --test workers/university-notices/index.test.js` | Run the notices fixtures. The captured-page case skips unless its environment variable is supplied. |
| `npm audit` | Check one package lockfile. Repeat inside each Function directory. |

## Installing Unizuya

On a phone, open the home page over HTTPS and dismiss the cookie notice. After three seconds, **Install Unizuya** offers a browser install dialog when available or shows **Add to Home Screen** instructions. On iPhone and iPad, open the page in Safari and use **Share** → **Add to Home Screen**. Turn on **Open as Web App** if offered and tap **Add**.

**Not now** pauses automatic reminders for three days on that browser. Open the sidebar and select **Install Unizuya** to try again sooner. The reminder stays hidden in standalone mode. Enabling push notifications is a separate choice in dashboard Settings. Signing out unsubscribes that device.

To test offline startup, run `npm run build` and `npm run preview`. Load the home page at localhost, wait for the worker to activate, then stop the preview and reload. The cached home page should open. Fresh campus data and pages that have never been opened can still require a connection. Test remote push delivery on HTTPS with the configured push service. Localhost only displays local notifications.

## Features and architecture

[Routes](src/routes/AppRoutes.jsx) use React Router's browser history and lazy page imports. [The entry point](src/main.jsx) mounts the error boundary, TanStack Query, authentication, UI preferences and push providers. TanStack Query persists selected queries via IndexedDB. [The app shell](src/App.jsx) defers the desktop Three.js/VRM companion. The build uses React 19, Vite 7, Tailwind CSS 4, the Vite PWA plugin and Workbox.

| Area | Routes and behavior |
|---|---|
| Academic directory | `/universities`, `/university/:universityId` and `/programs/:programId` lead to branches, syllabus, unit resources and previous-year question papers (PYQs). |
| Community | `/forum`, `/forum/:threadId` and `/profile/:username` include discussions, TipTap replies, votes, media, bookmarks and follows. Public pages include About, Contact, Updates and Privacy. |
| Identity | `/login`, `/signup`, `/oauth/callback`, `/complete-profile`, `/forgot-password`, `/reset-password` and `/verify-email`. |
| Dashboard | `/dashboard` includes academic views, notices, notifications, settings, CGPA, tasks, timetable and attendance. Class management depends on the role's `MANAGE_CLASSES` permission. |
| Administration | `/admin` includes activity, stats, roles, directory and materials management, moderation, updates, UI configuration, attendance and contact messages. [Route permissions](src/config/permissions.js) control navigation. Database and Function permissions must be configured separately. |

| Location | Responsibility |
|---|---|
| [src/pages](src/pages), [components](src/components), [layouts](src/layouts), [routes](src/routes) | Screens, shared UI, navigation and guards. |
| [src/services](src/services), [lib](src/lib), [config](src/config) | Appwrite SDK operations, storage adapter, Cloudinary, Worker clients, IDs and permission map. |
| [src/context](src/context), [hooks](src/hooks), [stores](src/stores), [utils](src/utils) | Session, preferences, queries, realtime subscriptions, task state, Zustand timetable store and export helpers. |
| [src/mascot](src/mascot), [public](public) | VRM engine, characters, animations, PWA icons, robots instructions and the push handlers imported by the PWA worker. |
| [api/sitemap.js](api/sitemap.js), [vercel.json](vercel.json) | Edge-generated sitemap, history fallback and noindex headers. |
| [workers/unizuya-stats](workers/unizuya-stats) | Page views, distinct active users, usage totals, daily archives and AI quotas. |
| [workers/university-notices](workers/university-notices), [workers/unizuya-storage](workers/unizuya-storage) | Notice retrieval with Appwrite cache, and an R2 proxy with a KV storage selector. |
| [send-recovery-email](src/pages/auth/send-recovery-email), [delete-cloudinary-image](src/components/forum/delete-cloudinary-image) | Separate Node.js packages deployed as Appwrite Functions. |

## Appwrite setup

1. Create a development project. Add Web platforms for `localhost` and each production or preview hostname you intend to use. Copy the API endpoint including `/v1`, project ID and database ID into the frontend variables.
2. Enable email/password sessions. For Google sign-in, register the OAuth provider callback shown in the Appwrite Console with Google and configure its credentials in Appwrite. The browser returns to `/oauth/callback` on success or `/login` on failure. See [Login](src/pages/auth/Login.jsx).
3. Create one database with the collections below. The application uses the Databases document API. Several IDs are also literals. Use those exact names where indicated. Define attributes before building indexes. There is no checked-in schema export or complete migration. The field lists below are orientation for provisioning and are not exhaustive. Confirm types, required flags, defaults, lengths and indexes against the linked write and query paths.
4. Set [Appwrite permissions](https://appwrite.io/docs/products/databases/permissions) explicitly. Allow only intended public reads, enable document security where needed and protect per-user data. Keep role, verification, counters, logs, bans and attendance mutations under authenticated server authority. Broad collection grants also apply to documents. Some current browser operations, including signup before session creation and updates to other users' counters, need backend changes to operate under restrictive permissions. Do not grant blanket writes to make those paths work.
5. Seed a university, then a program referencing its document ID, then a branch referencing that program. Create a disposable Auth user with a matching profile whose `userId` is the Auth ID. Set `username`, `name`, `email`, `role` (ordinary users use `user`), `accountType`, `profileCompleted`, academic IDs and a verification flag consistent with Auth. The profile document ID can differ from the Auth ID. See [AuthContext](src/context/AuthContext.jsx). Changing `accountType` does not confer teacher permissions.
6. Create one Appwrite Storage bucket for academic files. Set the bucket ID below. Match allowed types, file size and permissions to the content you intend to serve. Preserve any historical bucket IDs referenced by existing documents. The [storage adapter](src/services/shared/storageAdapter.js) uses the recorded provider and optional bucket ID for existing objects.

## Frontend configuration

[Vite exposes client variables at build time](https://vite.dev/guide/env-and-mode). **Treat every `VITE_` value as public.** Never put privileged keys in those variables. Restart Vite or rebuild after changing them. There is no need to copy a production environment to build the project.

| Variable | Use |
|---|---|
| `VITE_APPWRITE_ENDPOINT` | Appwrite API endpoint including `/v1`. |
| `VITE_APPWRITE_PROJECT_ID` | Web project ID. |
| `VITE_APPWRITE_DATABASE_ID` | Database containing the documents below. |
| `VITE_APPWRITE_STORAGE_BUCKET_ID` | Default academic file bucket. |
| `VITE_APPWRITE_RECOVERY_FUNCTION_ID` | ID used by the recovery and verification clients. Connect only after hardening the Function. |

### Collection inventory

Each row names one collection ID variable. Example fields are taken from the linked services, pages and stores. Keep matches consistent across all consumers.

| Variable | Documents and important fields |
|---|---|
| `VITE_APPWRITE_USERS_COLLECTION_ID` | `users` is also fixed in [authService](src/services/admin/authService.js). Index userId and username. Include identity, academic, profile, counter and preference fields. |
| `VITE_APPWRITE_UNIVERSITIES_COLLECTION_ID` | `universities` is also fixed. Name, country, city, website and optional noticesUrl. |
| `VITE_APPWRITE_PROGRAMS_COLLECTION_ID` | `programs` is also fixed. universityId, name, slug, degreeType and duration. |
| `VITE_APPWRITE_BRANCHES_COLLECTION_ID` | Use `branches` for the sitemap. programId, name and description. See [university services](src/services/university). |
| `VITE_APPWRITE_SYLLABUS_COLLECTION_ID` | Program, branch, semester, title and subject metadata. |
| `VITE_APPWRITE_SUBJECTS_COLLECTION_ID` | syllabusId, subjectName, description, pdfFileId and storageProvider. |
| `VITE_APPWRITE_UNITS_COLLECTION_ID` | Units by subjectId. See [syllabus services](src/services/syllabus). |
| `VITE_APPWRITE_RESOURCES_COLLECTION_ID` | Subject and unit links, external URLs or uploaded file references. See [resource service](src/services/resource/resourceService.js). |
| `VITE_APPWRITE_PYQS_COLLECTION_ID` | Prior papers by program, semester and subject, including file/provider and optional unit or bucket. |
| `VITE_APPWRITE_ACTIVITIES_COLLECTION_ID` | Actor and action history. See [activity service](src/services/shared/activityService.js). |
| `VITE_APPWRITE_CLASSES_COLLECTION_ID` | name, branch, semester, subjects and teacherIds arrays, inviteCode, totalStrength, createdBy and isActive. |
| `VITE_APPWRITE_ENROLLMENTS_COLLECTION_ID` | classId, studentId, rollNumber, student details and status. |
| `VITE_APPWRITE_SESSIONS_COLLECTION_ID` | classId, teacherId, subjectName, mode, token, tokenExpiresAt, startTime, endTime, isActive, suspended and presentCount. |
| `VITE_APPWRITE_ATTENDANCE_RECORDS_COLLECTION_ID` | sessionId, classId, studentId, subjectName, rollNumber, markedAt and markedBy. |
| `VITE_APPWRITE_SESSION_TOKENS_COLLECTION_ID` | sessionId, classId, studentId, token and used flag. See [attendance services](src/services/attendance). |
| `VITE_APPWRITE_THREADS_COLLECTION_ID` | Thread title, content, author, academic filters, counts and moderation fields. |
| `VITE_APPWRITE_REPLIES_COLLECTION_ID` | Thread and parent IDs, author, rich text, media, scores and moderation flags. See [forum services](src/services/forum). |
| `VITE_APPWRITE_VOTES_COLLECTION_ID` | replyId, userId and vote. See [useVote](src/hooks/useVote.js). |
| `VITE_APPWRITE_NOTIFICATIONS_COLLECTION_ID` | recipientId, read state, actor and target. |
| `VITE_APPWRITE_PUSH_SUBSCRIPTIONS_COLLECTION_ID` | userId, endpoint, p256dh and auth. Restrict access to subscription material. See [push service](src/services/notification/pushSubscriptionService.js). |
| `VITE_APPWRITE_REPORTS_COLLECTION_ID` | Reporter, target, reason and review status. |
| `VITE_APPWRITE_BANS_COLLECTION_ID` | User, active flag and moderation details. See [moderation services](src/services/moderation). |
| `VITE_APPWRITE_UPDATE_LOGS_COLLECTION_ID` | Version, publication state, publishedAt, content and pinned state. |
| `VITE_APPWRITE_TASKS_COLLECTION_ID` | [Tasks](src/stores/useTaskStore.js) include userId, title, priority, dates, reminder, done and JSON-encoded subtasks. |
| `VITE_APPWRITE_TIMETABLES_COLLECTION_ID` | Defaults to `timetables`. [Timetable store](src/stores/useTimetableStore.js) serializes periods, subjects, slots and activeDays as JSON strings. |
| `VITE_APPWRITE_CONTACT_COLLECTION_ID` | Contact fallback and admin inbox. name, email, message, status and admin_note. |
| `VITE_APPWRITE_SITE_CONFIG_COLLECTION_ID` | Create document `global` using [SITE_CONFIG_FALLBACK](src/services/ui/uiConfigService.js) for the preference and lock fields. |
| `VITE_APPWRITE_MASCOT_ASSETS_COLLECTION_ID` | Defaults to `mascot_assets`. Asset type, name, file URL and interaction configuration. |

Five more collections use literal IDs.

| ID | Consumer |
|---|---|
| `reserved_usernames` | [Username availability](src/services/admin/authService.js) queries username, even on an empty installation. |
| `follows` | [Profiles](src/services/user/profileService.js) query followerId and followingId. |
| `bookmarks` | [Profiles](src/services/user/profileService.js) store userId and threadId. |
| `cgpa_records` | [CGPA calculator](src/pages/tools/CGPACalculator.jsx) saves results and JSON-encoded semesters. |
| `university_notices` | [Notices fallback](src/services/university/noticesService.js) and the notices Worker share this ID. See below. |

For a new deployment, review duplicates before adding unique indexes for normalized usernames, user IDs, class/student membership, session/student marks and tokens, and reply/user votes. Verify composite queries and ordering in a staging project. These recommendations do not establish which indexes exist in a deployed project.

### Integrations and build variables

| Variable | Where it is used |
|---|---|
| `VITE_NOTICES_WORKER_URL` | Full notices Worker URL. Without it, the client reads cached notices from Appwrite. |
| `VITE_STORAGE_WORKER_URL` | Optional storage Worker base URL without trailing slash. Missing or unreachable config selects Appwrite for new files. |
| `VITE_CONTACT_WORKER_URL` | Contact endpoint. [The client](src/services/shared/contactService.js) can fall back to creating a contact document. |
| `VITE_CHANGE_USERNAME_WORKER_URL` | Full username endpoint. Set your own before testing. The fallback sends the account JWT to a hardcoded destination. |
| `VITE_DELETE_ACCOUNT_WORKER_URL` | Full account deletion endpoint. Use disposable accounts for integration testing. |
| `VITE_PUSH_WORKER_URL` | Push service base for `/send` and `/send-bulk`. |
| `VITE_VAPID_PUBLIC_KEY` | Public half of the web push key pair. Keep the private key with the sender. |
| `VITE_GIPHY_KEY` | Browser-facing GIF search and trending API key. |
| `VITE_GEMINI_API_KEY` | Direct CGPA and timetable scan requests. Omit in production and move scans to a protected proxy. |
| `VITE_STATS_WORKER_URL` | Optional statistics and AI quota Worker base URL. Set it to an isolated Worker for testing. Without an override, page tracking runs only on unizuya.in and www.unizuya.in. |
| `VITE_FLUSH_SECRET` | Legacy stats admin flush and quota bearer. Omit in production and replace with authenticated admin operations. |
| `VITE_STORAGE_SECRET` | Legacy browser bearer for storage operations. Omit in production and replace with server-issued scoped access. |
| `VITE_ANTHROPIC_API_KEY` | Read by [Vite config](vite.config.js) for the development `/anthropic` proxy. Unneeded for build. Leave unset. |
| `VITE_BUILD_TIME` | Generated by Vite as a cache version. No manual setting needed. |

The push, contact, username, deletion and optional mail Workers are external dependencies. Their implementations are absent from this tree. The included Workers cannot substitute for them. Forum and avatar uploads use hardcoded Cloudinary cloud and unsigned preset settings. Use separate development assets and migrate to signed uploads before production.

## Appwrite Functions

Each Function package has its own `package-lock.json`, dependencies and ES module entry point at `src/main.js` relative to its package directory. To prepare them locally, run from the repository root.

```sh
npm ci --prefix src/pages/auth/send-recovery-email
npm ci --prefix src/components/forum/delete-cloudinary-image
```

Create separate Node.js Functions in the Appwrite Console. Select a compatible runtime, set the source root to the corresponding package directory, build with `npm ci`, and set the entry point relative to that directory. Deploy using a repository integration or upload an archive with the package files and `src/` at its root. Exclude `.env`, local dependencies and generated archives. Configure server variables independently, redeploy after changes and test with disposable identities.

**Keep execute access restricted.** [The mail handler](src/pages/auth/send-recovery-email/src/main.js) currently sets passwords and verification flags without validating the mailed challenge. Replace these actions with [Appwrite's account recovery and email verification flows](https://appwrite.io/docs/products/auth/email-password) before enabling clients. The [deletion handler](src/components/forum/delete-cloudinary-image/src/main.js) accepts a caller-supplied asset ID. Verify the authenticated caller and asset ownership on the server before permitting deletion.

| Function | Variable | Meaning |
|---|---|---|
| send-recovery-email | `APPWRITE_ENDPOINT` | API endpoint including `/v1`. |
| send-recovery-email | `APPWRITE_PROJECT_ID` | Same isolated project as the client. |
| send-recovery-email | `APPWRITE_API_KEY` | Server key for the current privileged Users operations. Keep separate from the sitemap and notices keys. Remove privileges no longer needed after migration. |
| send-recovery-email | `APP_URL` | Trusted frontend origin used for email links. Defaults to http://localhost:5173. |
| send-recovery-email | `STATS_WORKER_URL` | Optional Worker base for accepted-email events. The function defaults to the Unizuya statistics Worker only for the production app URL. |
| send-recovery-email | `EMAIL_WORKER_URL` | Optional mail relay base for `/send/verify` and `/send/reset`. |
| send-recovery-email | `RESEND_API_KEY` | Server-only Resend fallback. Verify your sender domain and replace the sender in the handler. |
| delete-cloudinary-image | `CLOUDINARY_CLOUD_NAME` | Cloud containing the application's own assets. |
| delete-cloudinary-image | `CLOUDINARY_API_KEY` | Cloudinary server credential identifier. |
| delete-cloudinary-image | `CLOUDINARY_API_SECRET` | Secret for authenticated asset deletion. |

After hardening, set the recovery Function ID in the frontend and update both delete Function references listed under [fork checklist](#fork-checklist).

## Cloudflare Workers

Use a development Cloudflare account or isolated resources. Run `npx wrangler login` once. Review each local `wrangler.toml` before provisioning anything. Wrangler commands below run from the indicated directory. Secret commands prompt for server-side values.

### Platform statistics

Release [the stats Worker](workers/unizuya-stats/index.js) before the recovery email Function and web app. The old Worker does not understand the separate view, active account and signup events. Use `wrangler deploy --dry-run --config workers/unizuya-stats/wrangler.toml` to check the bundle. The configuration retains the existing AI quota namespace and adds the SQLite-backed `STATS_COUNTER` Durable Object. A fork needs its own KV binding and Worker name. Do not use the production namespace in development.

Keep the Worker's existing `APPWRITE_ENDPOINT`, `APPWRITE_DB_ID`, `APPWRITE_PROJECT_ID`, `APPWRITE_STATS_COLLECTION_ID`, `CF_ACCOUNT_ID` and `ALLOWED_ORIGIN` variables. Keep `APPWRITE_API_KEY`, `FLUSH_SECRET`, `CF_API_TOKEN`, `RESEND_API_KEY` and `IMPROVMX_API_KEY` in server-side secrets. The existing daily collection needs no new fields. The legacy admin bearer and public analytics API remain unsuitable as a trusted billing or audit source.

- Count initial loads, reloads and changes of pathname. Query filters, fragments and intermediate redirects do not count. No page URLs or query parameters are sent.
- Retry unconfirmed browser batches for up to 24 hours in the same tab, with at most 256 queued events. Event IDs prevent duplicate totals. Closed tabs and prolonged offline periods can still lose unsent events.
- Distinct account IDs cover the last 7 and 30 UTC days including today. The scheduled job prunes older identities, retains event receipts for today and yesterday and archives completed days at 00:05 UTC. Late arrivals mark previously archived days for another write. Unverified all-zero history before rollout appears as gaps.
- Deploy the updated `send-recovery-email` Function to count accepted verification and password-reset messages. It sends only an event ID, event type and timestamp. An unknown address adds no event.
- Test with synthetic data on an isolated Worker. A guest navigating from home to resources should produce two views. A filter change leaves the count at two. Signing in and switching accounts on that page should produce two distinct users. Refreshing the page adds one view. Check the daily archive after the next UTC rollover.

### University notices

[Source](workers/university-notices/index.js) accepts POST JSON with `universityId` and `noticesUrl`, validates the configured JC Bose university and official HTTPS hosts, and reads the notice table. It serves the cached result within the TTL and can return stale data after an upstream failure. The frontend checks the university's `noticesUrl` before requesting notices. Configure the university document with `https://jcboseust.ac.in/notice_page?type=all` for this integration.

Create `university_notices` with strings `universityId` and `universitySlug`, a string array `notices` containing JSON-encoded entries, and `lastFetched` accepting ISO timestamps. Allow space for titles and URLs. Support filtering by universityId and ordering by update time. The Worker creates a document keyed by university ID on a cold refresh. Limit writes to the Worker. The client fallback requires read access to the public cache.

| Variable | Configuration |
|---|---|
| `APPWRITE_ENDPOINT`, `APPWRITE_PROJECT_ID`, `DATABASE_ID` | Set the endpoint, project and database in [Wrangler config](workers/university-notices/wrangler.toml). |
| `JC_BOSE_UNIVERSITY_ID` | Document ID from your universities collection. |
| `NOTICES_COLLECTION_ID` | Use `university_notices` to match the browser fallback. |
| `CACHE_TTL_HOURS` | Cache freshness in hours, default 6. |
| `ALLOWED_ORIGIN` | CORS response origin. Replace the wildcard with your intended origin. |
| `APPWRITE_API_KEY` | Worker secret for cache reads and writes. Use a separate key with documents.read and documents.write only. |
| `UNIZUYA_NOTICES_HTML` | Optional **test-only** path to a local capture of the official notices HTML. |

```sh
cd workers/university-notices
node --test index.test.js
npx wrangler secret put APPWRITE_API_KEY
npx wrangler deploy --keep-vars
cd ../..
```

Set the deployed URL in the frontend, rebuild and check live, cached and stale responses in a test project.

### R2 storage

The [storage Worker](workers/unizuya-storage/index.js) exposes configuration, file, metadata, usage and health endpoints. Reads of `/file/...` are public and cached. The current write gate compares a shared bearer. Keep this Worker isolated until trusted authorization is in place. Set the Worker secret before routing traffic. Do not publish private course files through this endpoint.

```sh
cd workers/unizuya-storage
npx wrangler r2 bucket create unizuya-files
npx wrangler kv namespace create STORAGE_KV
```

Copy the returned namespace ID into [the storage configuration](workers/unizuya-storage/wrangler.toml). Use an unused bucket name in your account and match the config if you change it. See the [R2 commands](https://developers.cloudflare.com/r2/reference/cli-commands/) and [KV commands](https://developers.cloudflare.com/kv/reference/kv-commands/).

| Binding or secret | Configuration |
|---|---|
| `R2_BUCKET` | R2 bucket binding for uploads, file reads, metadata and usage. |
| `STORAGE_KV` | KV namespace binding. The key `active_storage` selects `appwrite` or `cloudflare`. Missing key defaults to `appwrite`. |
| `STORAGE_SECRET` | Worker-side bearer used by the current implementation. Never commit it or expose it in a production client. |

```sh
npx wrangler secret put STORAGE_SECRET
npx wrangler deploy
cd ../..
```

Check `GET /health` and `GET /config` against your test deployment. Set the storage base URL only for a deployment you control. Test upload, download and deletion with disposable objects after protecting the write paths.

## Vercel

Import your repository into Vercel, select Vite, use the repository root, set the install command to `npm ci`, build command to `npm run build` and output directory to `dist`. Configure the public frontend variables separately for preview and production. Register the intended hostnames in Appwrite.

| Edge environment variable | Use |
|---|---|
| `APPWRITE_API_KEY` | Server-only key for [the sitemap](api/sitemap.js). Use a separate read-only key with documents.read. The endpoint, project, database, three catalog IDs and canonical origin are currently literals. |

After reviewing the fork checklist and securing the backends, create a preview deployment through Vercel. Verify a deep link, `/sitemap.xml` including a known catalog entry, the noindex headers and the active service worker. The [rewrites](vercel.json) route the sitemap to the edge handler and the SPA paths to index.html. Promote only a verified preview.

## Fork checklist

Inspect these files for hardcoded destinations, identifiers or project-specific assumptions.

| Setting | Files |
|---|---|
| Domain, metadata and sitemap | `index.html`, `public/robots.txt`, `api/sitemap.js` |
| Catalog and profile collection IDs | `src/services/admin/authService.js`, `src/services/university/universityService.js`, `src/services/university/programService.js`, `src/services/user/profileService.js`, `src/context/AuthContext.jsx`, `src/scripts/backfillUsernames.js`, `src/pages/tools/CGPACalculator.jsx` |
| Cloudinary cloud, preset and deletion Function | `src/lib/uploadImage.js`, `src/services/user/profileService.js`, `src/lib/deleteCloudinaryImage.js`, `src/components/forum/CreateReplyBox.jsx` |
| Stats, AI quotas and mail tracking | `src/services/shared/statsEndpoint.js`, `src/hooks/useTrackActivity.js`, `src/pages/admin/stats/AdminStats.jsx`, `src/pages/auth/send-recovery-email/src/stats.js`, `workers/unizuya-stats` |
| Model endpoints, sender and username fallback | `src/components/timetable/AIScanModal.jsx`, `src/pages/tools/CGPACalculator.jsx`, `src/pages/auth/send-recovery-email/src/main.js`, `src/services/user/changeUsernameService.js` |
| Worker resources and university-specific source | `workers/university-notices/wrangler.toml`, `workers/university-notices/index.js`, `src/services/university/noticesService.js`, `workers/unizuya-storage/wrangler.toml` |

## Troubleshooting

| Symptom | Check |
|---|---|
| Build works but the page is blank | Check the browser console, endpoint including `/v1` and project ID. Restart Vite after adding the environment. |
| Invalid origin or incomplete login | Check Web platforms, provider callback, profile userId, role, username and read permissions. Use a separate browser profile per test account. |
| Empty academic lists | Verify IDs and parent links, published data, indexes and read permissions. Check failed requests before concluding a collection is empty. |
| Notices missing or old | Check noticesUrl, the configured university document ID, Worker logs, cache permissions and lastFetched. |
| Wrong file provider or missing files | Check recorded storageProvider and bucketId, the Worker base URL and active_storage. Browser configuration is cached for 60 seconds. |
| Offline pages or push stop working after login | Check that the root registration uses `/sw.js` in production and imports `/push-sw.js`. Check notification permissions and subscription ownership in Settings. |
| Build warns about 500 kB chunks | Inspect the entry and desktop mascot chunks. The mascot is deferred. Chunk size warnings do not fail the build. |
| Lint fails or one notices case skips | Lint has existing diagnostics. Supply the optional HTML fixture to enable the captured-page test. |

## Contributing

Issues and pull requests are welcome. Include reproduction steps, run the build, lint and relevant tests, and describe any remaining failures. Keep local environments, credentials, generated bundles and dependencies out of commits.

## Author

Harsh Tayal

## Project Vision

Give students one place to find course material, collaborate with classmates and organize their academic work.
