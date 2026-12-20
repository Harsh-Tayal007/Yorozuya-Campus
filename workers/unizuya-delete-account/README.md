# Account deletion operations

The frontend submits a deletion once and stores a status receipt in session storage. The Worker authenticates the request with Appwrite. A Durable Object for the account ID and creation time blocks the account, checkpoints cleanup in batches, and retries failures without another browser request. The status page is `/account-deletion`. A completed receipt expires after one day.

Profiles use a server-only Appwrite collection. Keep collection permissions empty and document security disabled. Username sign-in verifies the supplied password with Appwrite before returning the account email for the browser's native sign-in. The `profiles_username_unique` index enforces uniqueness at registration.

## Trusted operators

Assign Appwrite account labels through a trusted operator account. The deletion endpoint checks `account-deletion-admin` for requests targeting another account. Profile administration checks `profile-admin`. Media decisions require `deletion-media-reviewer`. A profile role alone grants none of these authorities.

## Legacy media review

New uploads receive an authenticated ticket and a random provider public ID recorded in the account's Durable Object. The job deletes these assets after the upload signature expires. Existing unsigned uploads can contain a client-supplied reference to somebody else's asset. Their references enter review while Appwrite account cleanup proceeds.

Use the job ID from the deletion receipt. Send an HTTPS POST to `/media-review` with the operator's Appwrite JWT and job ID in the JSON body. The response lists up to 50 outstanding references. For each item, verify ownership using independent provider or upload records. Submit the same request with the returned `key` and a `decision` of `delete-verified` or `retain-unowned`. Leave unverifiable items pending. The job resumes provider cleanup once all references have a decision. Keep JWTs, receipts and personal data out of logs and tickets.

## Retention

Attendance sessions and attendance records remain intact. Classes and academic resources remain, with obsolete account references removed. Historical platform totals remain while user-specific scan records are cleared. Guest messages without an authenticated account association cannot be attributed from an email string alone. This job does not control third-party provider logs or backups.
