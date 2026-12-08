# Optional zero-knowledge backup and sync

Trido can back up a teacher's boards to a server they run themselves and restore or sync them on another
device. It is **off by default**, needs **no accounts** and **no third-party service**, and the server only
ever stores **ciphertext**.

- Server: `server/syncRouter.ts`, `server/syncStore.ts` (mounted at `/api/sync`)
- Client: `services/syncCrypto.ts` (WebCrypto), `services/cloudSync.ts` (sync logic), `components/SyncSettings.tsx` (panel)
- Tests: `tests/syncCrypto.test.ts`, `tests/syncServer.test.ts`, `tests/syncClient.test.ts`, `tests/syncSettings.test.tsx`

## How it works

1. The teacher chooses a **passphrase** on the first device ("Buat ruang kerja baru").
2. The browser derives keys from it (PBKDF2-SHA256, 310,000 iterations, then HKDF):
   - an **id key** (HMAC) -> `workspaceId = base64url(HMAC(idKey, "trido-workspace-v1")).slice(0, 32)`. This id is
     what the server sees instead of the passphrase and is the only "credential" it knows.
   - a **data key** (AES-256-GCM), bound to a random 16-byte salt stored in the workspace *header* on the server.
3. Every board is serialised to JSON, gzip-compressed when `CompressionStream` exists, and encrypted with
   AES-256-GCM (random 96-bit IV; AAD = `boardId|version`). The server stores the opaque blob.
4. A second device enters the same passphrase ("Sambungkan ke ruang kerja yang sudah ada"), derives the same
   `workspaceId`, downloads the header (salt + a key-check ciphertext) and derives the same data key.

Keys are non-extractable `CryptoKey`s held in memory. The passphrase is never stored. "Ingat di perangkat ini" is an
explicit opt-in that stores only the non-extractable keys in IndexedDB (browsers that cannot structured-clone
`CryptoKey` simply do not offer it).

## Threat model

### What the server operator (or anyone who reads the disk or backups) can see

| Visible | Why it matters |
|---|---|
| `workspaceId` (opaque, 32 chars) | Lets them tell workspaces apart; it is also the access capability (see below). |
| Number of boards, board ids (client-generated numeric ids) | Reveals roughly how many boards exist. |
| Timestamps (`updatedAt` set by the client, file mtimes) and version counters | Reveals *when* the teacher works and how often boards change. |
| Ciphertext sizes | Reveals approximate board size (images make boards large); compression makes it only roughly proportional. |
| The salt, KDF parameters and a key-check ciphertext in the header | Public by design. |
| IP address and request timing (web server / proxy logs) | Same as any HTTP service. Ids in server logs are truncated to 6 characters; blobs are never logged. |

### What they cannot see

Board titles, contents, chat messages, lesson plans, thumbnails, the passphrase and the derived keys. Titles are
stored only *inside* the encrypted blobs and in an encrypted manifest (`_manifest`), never in the list metadata.

### What they can do

- **Delete or withhold data** (availability is not protected). Keep a local copy; use "Cadangkan sekarang" and keep the
  `.trido` file exports as well.
- **Roll back** a board or the manifest to an older ciphertext they previously saw. Each blob is authenticated for its
  own `boardId|version`, so they cannot forge, edit or swap blobs between boards or versions, but the format does not
  prove "this is the latest version".
- **Try to guess the passphrase offline.** The server holds the `workspaceId` and a key-check ciphertext; an attacker
  with them can test passphrase guesses at the cost of one PBKDF2 (310k iterations) per guess. **A strong passphrase
  (4+ random words) is the real protection.** The optional "nama ruang kerja" field is mixed into the id derivation so
  two people who pick the same passphrase do not share a workspace and precomputed tables cannot be reused across
  deployments.

### Anyone who knows the `workspaceId` can overwrite or delete that workspace's boards

The id is a capability: there is no per-request signature. It is not guessable (256 bits of HMAC output truncated to
192 bits) and it is never shown or stored in plain form on the client (localStorage keeps only a hash-keyed state
blob), but it is visible to the server operator and to anyone who can read TLS-terminated traffic or server logs of an
HTTP deployment. Therefore:

- **Run behind HTTPS** (or only on a trusted LAN) - see below.
- Set **`TRIDO_API_TOKEN`** on any internet-facing server. The token is then required on every `/api/sync` data
  route (`x-trido-token`), which also stops strangers from filling the workspace table.
- Deleting or replacing ciphertext does not expose content, but it can destroy a backup - keep local copies.

### Why the PBKDF2 salt is not the header salt

A second device only knows the passphrase. To find the header it must already compute the `workspaceId`, so the
id derivation cannot depend on a random salt stored inside that header. Therefore the PBKDF2 stage uses a fixed domain
string (plus the optional workspace name) and the **random header salt feeds only the data-key derivation**
(domain separation and the ability to rotate the data key). The consequence is the offline-guessing limit stated
above; it is inherent to "no accounts, passphrase only".

## Setup

1. Set the environment (see `.env.example`):

   ```bash
   TRIDO_SYNC=1                       # required; otherwise /api/sync answers 404 {"code":"sync_disabled"}
   SYNC_DIR=/data/sync                # default: <cwd>/data/sync (git-ignored); use a persistent volume
   SYNC_MAX_WORKSPACE_MB=200          # per-workspace ciphertext quota (default 200)
   SYNC_MAX_WORKSPACES=1000           # global cap on workspaces (default 1000)
   TRIDO_API_TOKEN=<long random>      # strongly recommended when reachable from the internet
   TRUST_PROXY=1                      # behind nginx/Caddy so per-IP rate limits see the real client IP
   ```

2. Run Trido behind **HTTPS** (Caddy, nginx, a platform TLS terminator). The data is already encrypted, but plain
   HTTP leaks the `workspaceId` (an access capability) and timing metadata to the network, and browsers only expose
   `crypto.subtle` on HTTPS or `localhost`.
3. Open Settings -> the sync panel (`<SyncSettings />`). `GET /api/sync/status` returns `{"enabled": true}` when the
   feature is on.
4. If you enabled `TRIDO_API_TOKEN`, enter the same token in the AI settings of each browser (it is sent as
   `x-trido-token`).
5. Use a **single server process** per `SYNC_DIR` (version checks are serialised in-process). Vercel/serverless
   deployments have no persistent disk and are not supported.

Limits and behaviour: ciphertext <= 8 MB per board (decoded), JSON body limit 12 MB on this router only, <= 500
boards per workspace, 120 requests/minute per IP, files `0600` / directories `0700`, atomic writes (temp file +
rename), path names built only from validated ids.

### API (for reference)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/sync/status` | `{enabled}`; always public, even when disabled |
| GET / PUT | `/api/sync/:workspaceId/header` | salt + KDF params + key check; first write wins, identical re-PUT is idempotent |
| GET | `/api/sync/:workspaceId/boards` | `[{boardId, version, updatedAt, size}]` metadata only |
| GET | `/api/sync/:workspaceId/boards/:boardId` | `{boardId, version, updatedAt, size, blob}` |
| PUT | `/api/sync/:workspaceId/boards/:boardId` | body `{baseVersion, version = baseVersion + 1, updatedAt, blob(base64), meta?}`; `409 {code:'conflict', serverVersion, serverUpdatedAt}` when `baseVersion` differs from the stored version |
| DELETE | `/api/sync/:workspaceId/boards/:boardId` | |

`workspaceId`: `/^[A-Za-z0-9_-]{32}$/`, `boardId`: `/^[A-Za-z0-9_-]{1,64}$/`. Unknown body fields are rejected.

## Conflicts

Each board has a server version. The device remembers the last version it synced (`trido_sync_state_v1` in
localStorage, keyed by a hash of the workspace id) plus the local `updatedAt` at that moment.

- Remote newer, local unchanged since last sync -> **fast-forward** (local replaced).
- Remote newer **and** local changed -> **keep both**: the other device's version is saved as a new local board titled
  `"<title> (dari perangkat lain)"`, and (on push) the local board is then uploaded on top. Nothing is lost.
- The board currently open in the editor is never overwritten silently; a newer remote version becomes a copy.
- A board deleted on the server but still present locally is re-uploaded on the next push.

## Recovery limits

- **Forgotten passphrase = data cannot be recovered.** There is no reset, no recovery key, no admin override. The
  warning is shown in the panel before a workspace is created.
- Changing the passphrase is not supported: create a new workspace with the new passphrase, back up, then delete
  the old workspace directory (`SYNC_DIR/w_<id>`).
- Losing the server's disk loses the cloud copy only; local boards remain on each device.
- Boards larger than 8 MB encrypted are refused (remove large images or split the board).

## Why no accounts

Accounts would require an identity provider, password reset (which breaks zero-knowledge), email, privacy
compliance, and a hosted backend - all of which conflict with Trido's local-first, classroom-LAN design. A
client-held secret keeps the server trivial to audit: it cannot read data, and there is nothing to breach but
ciphertext.

## Adding accounts later

If per-user accounts are ever needed, keep the encryption exactly as is and layer identity on top:

1. Add an auth layer (session cookie or OIDC) in front of `/api/sync` and map `userId -> workspaceId[]`.
2. Replace "id is the capability" with a server-side ownership check, and optionally require a signature over each
   write using a key derived from the passphrase (HKDF `trido-sync-sign-v1`) so that even a leaked id cannot write.
3. Store a wrapped copy of the data key (encrypted by a recovery key the user prints, never by the server) if
   recovery is required; do not escrow the passphrase.
4. Keep the blob format (`v`, `alg`, AAD `boardId|version`) so existing ciphertext stays readable; bump `v` for changes.
