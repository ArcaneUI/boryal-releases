const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PUT,OPTIONS",
  "access-control-allow-headers": "Content-Type,Authorization",
  "access-control-max-age": "86400"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...CORS_HEADERS } });
}
function error(message, status = 400) { return json({ ok: false, error: message }, status); }
function safeName(value, max = 80) {
  return String(value ?? "").trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, "-").replace(/\s+/g, " ").slice(0, max);
}
function isAdmin(request, env) {
  return Boolean(env.ADMIN_TOKEN && request.headers.get("authorization") === `Bearer ${env.ADMIN_TOKEN}`);
}
async function readJson(request, maxBytes = 256_000) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > maxBytes) throw new Error("Request body too large");
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) throw new Error("Request body too large");
  return JSON.parse(text || "{}");
}
async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let out = "BRY-";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}
function validDownloadUrl(value) {
  try {
    const u = new URL(String(value || ""));
    return u.protocol === "https:" &&
      (u.hostname === "github.com" || u.hostname === "objects.githubusercontent.com" ||
       u.hostname.endsWith(".githubusercontent.com")) &&
      u.pathname.length > 1;
  } catch { return false; }
}
async function getSetting(db, key, fallback = null) {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row?.value ?? fallback;
}
async function getActiveBuild(db) {
  return db.prepare("SELECT id,name,game_version,loader,mod_version,manifest_json,download_url,sha256,updated_at FROM builds WHERE is_active=1 LIMIT 1").first();
}
function publicBuild(row) {
  if (!row) return null;
  let manifest = {};
  try { manifest = JSON.parse(row.manifest_json || "{}"); } catch {}
  return {
    id: row.id, name: row.name, gameVersion: row.game_version, loader: row.loader,
    modVersion: row.mod_version, manifest, downloadUrl: row.download_url || null,
    sha256: row.sha256 || null, updatedAt: row.updated_at
  };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    if (!env.DB) return error("D1 binding DB is missing", 503);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (path === "/" || path === "/api/health") {
        return json({ ok: true, service: "boryal-backend", storage: "github-releases", api: 2, time: new Date().toISOString() });
      }
      if (path === "/api/status" && request.method === "GET") {
        const [open, active] = await Promise.all([getSetting(env.DB, "server_open", "0"), getActiveBuild(env.DB)]);
        return json({ ok: true, open: open === "1", build: publicBuild(active), message: open === "1" ? "Сервер открыт" : "Сервер закрыт" });
      }
      if (path === "/api/builds" && request.method === "GET") {
        const { results } = await env.DB.prepare("SELECT id,name,game_version,loader,mod_version,manifest_json,download_url,sha256,updated_at FROM builds ORDER BY updated_at DESC LIMIT 100").all();
        return json({ ok: true, builds: results.map(publicBuild) });
      }
      const downloadMatch = path.match(/^\/api\/builds\/([a-zA-Z0-9_-]+)\/download$/);
      if (downloadMatch && request.method === "GET") {
        const row = await env.DB.prepare("SELECT download_url FROM builds WHERE id=?").bind(downloadMatch[1]).first();
        if (!row?.download_url || !validDownloadUrl(row.download_url)) return error("Build download not published", 404);
        return Response.redirect(row.download_url, 302);
      }
      const shareMatch = path.match(/^\/api\/share\/([A-Za-z0-9-]+)$/);
      if (shareMatch && request.method === "GET") {
        const hash = await sha256(shareMatch[1]);
        const row = await env.DB.prepare(`SELECT s.expires_at,s.uses_left,b.id,b.name,b.game_version,b.loader,b.mod_version,b.manifest_json,b.download_url,b.sha256,b.updated_at
          FROM share_codes s JOIN builds b ON b.id=s.build_id WHERE s.code_hash=?`).bind(hash).first();
        if (!row || row.uses_left <= 0 || Date.parse(row.expires_at) < Date.now()) return error("Код недействителен или истёк", 404);
        const used = await env.DB.prepare("UPDATE share_codes SET uses_left=uses_left-1 WHERE code_hash=? AND uses_left>0 AND expires_at>?")
          .bind(hash, new Date().toISOString()).run();
        if (!used.meta?.changes) return error("Код уже использован или истёк", 404);
        return json({ ok: true, build: publicBuild(row) });
      }

      if (path.startsWith("/api/admin/") && !isAdmin(request, env)) return error("Unauthorized", 401);

      if (path === "/api/admin/status" && request.method === "POST") {
        const body = await readJson(request);
        if (typeof body.open !== "boolean") return error("open must be boolean");
        await env.DB.prepare("INSERT INTO settings(key,value) VALUES('server_open',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(body.open ? "1" : "0").run();
        return json({ ok: true, open: body.open });
      }
      if (path === "/api/admin/builds" && request.method === "POST") {
        const body = await readJson(request);
        const id = safeName(body.id, 64).replace(/[^a-zA-Z0-9_-]/g, "-");
        const name = safeName(body.name);
        const gameVersion = safeName(body.gameVersion, 32);
        const loader = safeName(body.loader, 24).toLowerCase();
        const modVersion = safeName(body.modVersion, 40);
        const downloadUrl = String(body.downloadUrl || "").trim();
        if (!id || !name || !gameVersion || !["fabric","forge","neoforge","vanilla"].includes(loader)) return error("Required: id, name, gameVersion and valid loader");
        if (!validDownloadUrl(downloadUrl)) return error("downloadUrl must be a public HTTPS GitHub Release asset URL");
        const manifest = JSON.stringify(body.manifest ?? {});
        if (manifest.length > 200_000) return error("Manifest too large");
        const active = body.active === true ? 1 : 0;
        if (active) await env.DB.prepare("UPDATE builds SET is_active=0").run();
        await env.DB.prepare(`INSERT INTO builds(id,name,game_version,loader,mod_version,manifest_json,download_url,sha256,is_active,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,game_version=excluded.game_version,
          loader=excluded.loader,mod_version=excluded.mod_version,manifest_json=excluded.manifest_json,
          download_url=excluded.download_url,sha256=excluded.sha256,is_active=excluded.is_active,updated_at=excluded.updated_at`)
          .bind(id,name,gameVersion,loader,modVersion,manifest,downloadUrl,String(body.sha256 || ""),active,new Date().toISOString()).run();
        return json({ ok: true, id });
      }
      if (path === "/api/admin/activate-build" && request.method === "POST") {
        const body = await readJson(request);
        const id = String(body.id || "");
        const exists = await env.DB.prepare("SELECT id FROM builds WHERE id=?").bind(id).first();
        if (!exists) return error("Build not found", 404);
        await env.DB.prepare("UPDATE builds SET is_active=CASE WHEN id=? THEN 1 ELSE 0 END").bind(id).run();
        return json({ ok: true, activeBuildId: id });
      }
      if (path === "/api/admin/share" && request.method === "POST") {
        const body = await readJson(request);
        const id = String(body.buildId || "");
        const exists = await env.DB.prepare("SELECT id FROM builds WHERE id=?").bind(id).first();
        if (!exists) return error("Build not found", 404);
        const code = randomCode();
        const ttlHours = Math.min(Math.max(Number(body.ttlHours || 168), 1), 720);
        const uses = Math.min(Math.max(Number(body.uses || 20), 1), 500);
        const expires = new Date(Date.now() + ttlHours * 3600_000).toISOString();
        await env.DB.prepare("INSERT INTO share_codes(code_hash,build_id,expires_at,uses_left,created_at) VALUES(?,?,?,?,?)")
          .bind(await sha256(code), id, expires, uses, new Date().toISOString()).run();
        return json({ ok: true, code, expiresAt: expires, usesLeft: uses });
      }
      return error("Not found", 404);
    } catch (e) {
      return error(e?.message || "Internal error", 500);
    }
  }
};
