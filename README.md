# BoryaL Backend (Cloudflare Workers + D1 + GitHub Releases)

Backend for BoryaL Launcher and BoryaL Admin. File hosting uses public GitHub Releases assets; no Cloudflare R2 subscription or payment card is required.

## Architecture
- Cloudflare Worker: API.
- Cloudflare D1 binding `DB`: server state, build metadata, share-code hashes.
- Public GitHub repository `ArcaneUI/boryal-releases`: release assets (ZIP bundles and manifests).
- R2 is not used.

## Existing Cloudflare resources
- Worker: `boryal-backend`
- D1 database: `boryal-db`
- D1 binding: `DB`
- D1 database ID: `c4d8b764-0b0d-4445-81c4-83da4419e96d`

## Deploy Worker
1. Open Cloudflare Dashboard → Workers & Pages → `boryal-backend`.
2. Open Edit code.
3. Replace the editor content with `worker.js` from this repository and Deploy.
4. In Settings → Variables and Secrets, add a Worker Secret named `ADMIN_TOKEN`. Generate a long random token locally. Never commit or send it in chat.
5. Confirm the D1 binding is named exactly `DB` and points to `boryal-db`.
6. Open `https://boryal-backend.boryalauncher.workers.dev/api/health`; expected response includes `"ok":true`.

## Database migration
The first migration (settings/builds/share_codes) has already been executed in the user's D1 database. Run `migrations/0002_github_release_urls.sql` once in D1 Console to add the GitHub Release asset URL column.

## API
- `GET /api/health`
- `GET /api/status`
- `GET /api/builds`
- `GET /api/builds/:id/download` — redirects to the GitHub Release asset.
- `GET /api/share/:code` — validates a share code and returns build metadata/manifest.
- `POST /api/admin/status` — body: `{"open":true|false}`
- `POST /api/admin/builds` — create/update build metadata. Required fields: `id,name,gameVersion,loader,downloadUrl`; optional: `modVersion,manifest,sha256,active`.
- `POST /api/admin/activate-build` — body: `{"id":"build-id"}`
- `POST /api/admin/share` — body: `{"buildId":"build-id","ttlHours":168,"uses":20}`

Admin endpoints require `Authorization: Bearer ADMIN_TOKEN`.

## Publishing build files
1. In GitHub, open Releases → Draft a new release.
2. Use a unique tag such as `build-<id>`.
3. Attach the ZIP build bundle as a release asset and publish the release.
4. Copy the asset's `browser_download_url`.
5. Register the build metadata using `POST /api/admin/builds` with that URL. The Admin app will automate these steps in a later iteration using a token stored only on the admin PC.

Do not upload launcher source code, admin tokens, personal data, or secrets to this public repository.
