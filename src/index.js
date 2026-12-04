// Cloudflare Worker: API + static assets for Video Fetcher.
// Routes: GET /api/health, GET /api/info?url=..., GET /api/download?url=...
// Anything else is served from the static assets binding (./public).

const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"]);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const MEDIA_EXT = /\.(mp4|webm|ogv|ogg|mkv|mov|m4v|mp3|wav|flac|opus|m4a)$/i;

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}
const fail = (status, code, message) => json({ ok: false, error: { code, message } }, status);

export function parseYouTubeId(u) {
  const host = u.hostname.toLowerCase();
  if (!YT_HOSTS.has(host)) return null;
  let id = null;
  if (host.endsWith("youtu.be")) id = u.pathname.slice(1).split("/")[0];
  else if (u.pathname === "/watch") id = u.searchParams.get("v");
  else {
    const m = u.pathname.match(/^\/(shorts|embed|live|v)\/([^/?#]+)/);
    if (m) id = m[2];
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

export function parseAllowedHosts(env) {
  return (env.ALLOWED_HOSTS || "archive.org,upload.wikimedia.org")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export function isAllowedHost(hostname, allowed) {
  const h = hostname.toLowerCase();
  return allowed.some((a) => h === a || h.endsWith("." + a));
}

function parseTarget(raw) {
  if (!raw || raw.length > 2048) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    return u;
  } catch {
    return null;
  }
}

// Fetch following redirects manually so every hop stays on the allowlist (SSRF protection).
async function fetchAllowed(url, allowed, init = {}, hops = 5) {
  let current = url;
  for (let i = 0; i <= hops; i++) {
    if (!isAllowedHost(current.hostname, allowed) || current.protocol !== "https:") {
      throw Object.assign(new Error("redirect-off-allowlist"), { code: "HOST_NOT_ALLOWED" });
    }
    const res = await fetch(current, { ...init, redirect: "manual" });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      current = new URL(res.headers.get("location"), current);
      continue;
    }
    return { res, finalUrl: current };
  }
  throw Object.assign(new Error("too-many-redirects"), { code: "TOO_MANY_REDIRECTS" });
}

function filenameFrom(url, contentType) {
  let name = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "video");
  name = name.replace(/[^\w.\-() ]+/g, "_").slice(0, 120) || "video";
  if (!/\.[A-Za-z0-9]{2,5}$/.test(name)) {
    const ext = { "video/mp4": ".mp4", "video/webm": ".webm", "audio/mpeg": ".mp3", "video/ogg": ".ogv" }[contentType] || "";
    name += ext;
  }
  return name;
}

async function handleInfo(request, env) {
  const target = parseTarget(new URL(request.url).searchParams.get("url"));
  if (!target) return fail(400, "INVALID_URL", "הקישור אינו תקין. יש להדביק כתובת https מלאה.");

  const ytId = parseYouTubeId(target);
  if (ytId) {
    let oembed;
    try {
      const r = await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(`https://www.youtube.com/watch?v=${ytId}`));
      if (r.status === 404 || r.status === 401 || r.status === 403) return fail(404, "VIDEO_UNAVAILABLE", "הסרטון לא נמצא, פרטי או שהוטמעתו מנוטרלת.");
      if (!r.ok) return fail(502, "UPSTREAM_ERROR", "YouTube החזיר שגיאה. נסו שוב מאוחר יותר.");
      oembed = await r.json();
    } catch {
      return fail(502, "UPSTREAM_ERROR", "לא ניתן להתחבר ל-YouTube כרגע.");
    }
    // Optional: official Data API v3 for license info (set with `wrangler secret put YOUTUBE_API_KEY`).
    let license = null, duration = null;
    if (env.YOUTUBE_API_KEY) {
      try {
        const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=status,contentDetails&id=${ytId}&key=${encodeURIComponent(env.YOUTUBE_API_KEY)}`);
        if (r.ok) {
          const item = (await r.json()).items?.[0];
          license = item?.status?.license || null;
          const m = (item?.contentDetails?.duration || "").match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
          if (m) { const [h, mi, s] = [m[1] || 0, m[2] || 0, m[3] || 0].map(Number); duration = h * 3600 + mi * 60 + s; }
        }
      } catch { /* license/duration stay unknown */ }
    }
    const isCC = license === "creativeCommon";
    const options = [
      { label: "צפייה ב-YouTube", url: `https://www.youtube.com/watch?v=${ytId}` },
      { label: "הורדה רשמית (YouTube Premium, באפליקציה)", url: "https://www.youtube.com/premium" },
      { label: "חיפוש עותק חופשי ב-Internet Archive", url: "https://archive.org/search?query=" + encodeURIComponent(oembed.title) + "&and[]=mediatype%3A%22movies%22" },
    ];
    if (isCC) options.push({ label: "פנייה לבעל הערוץ לקבלת הקובץ המקורי", url: `https://www.youtube.com/watch?v=${ytId}` });
    return json({
      ok: true,
      license: license ? (isCC ? "Creative Commons (CC BY)" : "רישיון YouTube סטנדרטי") : "לא ידוע (לא הוגדר מפתח API)",
      options,
      durationSeconds: duration,
      source: "youtube",
      id: ytId,
      title: oembed.title,
      author: oembed.author_name,
      thumbnail: oembed.thumbnail_url,
      watchUrl: `https://www.youtube.com/watch?v=${ytId}`,
      embedUrl: `https://www.youtube.com/embed/${ytId}`,
      downloadable: false,
      reason: "הורדת סרטוני YouTube מפרה את תנאי השימוש של YouTube, ולכן האתר אינו מספק אותה. ניתן לצפות בסרטון, או להשתמש באפשרות ההורדה הרשמית של YouTube (YouTube Premium) באפליקציה.",
    });
  }

  if (YT_HOSTS.has(target.hostname.toLowerCase())) {
    return fail(422, "YOUTUBE_NO_VIDEO", "זה קישור YouTube שאינו מצביע על סרטון בודד (למשל ערוץ או פלייליסט). הדביקו קישור לסרטון, בפורמט youtube.com/watch?v=… או youtu.be/….");
  }
  const allowed = parseAllowedHosts(env);
  if (!isAllowedHost(target.hostname, allowed)) {
    return fail(422, "HOST_NOT_ALLOWED", `המקור ${target.hostname} אינו נתמך. מקורות נתמכים: ${allowed.join(", ")} (תוכן חופשי/ברשות הציבור), וכן קישורי YouTube לצפייה.`);
  }
  if (!MEDIA_EXT.test(target.pathname)) {
    return fail(422, "NOT_MEDIA", "הקישור אינו מצביע על קובץ וידאו/אודיו ישיר (mp4, webm, ogv, mp3 וכו').");
  }

  let head;
  try {
    // Some hosts reject HEAD; fall back to a 1-byte range GET.
    let r = await fetchAllowed(target, allowed, { method: "HEAD" });
    if (!r.res.ok) r = await fetchAllowed(target, allowed, { method: "GET", headers: { range: "bytes=0-0" } });
    head = r;
  } catch (e) {
    if (e.code === "HOST_NOT_ALLOWED") return fail(422, "HOST_NOT_ALLOWED", "הקישור הופנה למקור שאינו מורשה.");
    return fail(502, "UPSTREAM_ERROR", "לא ניתן להגיע לקובץ במקור.");
  }
  const { res, finalUrl } = head;
  if (res.status === 404) return fail(404, "NOT_FOUND", "הקובץ לא נמצא במקור.");
  if (!(res.ok || res.status === 206)) return fail(502, "UPSTREAM_ERROR", `המקור החזיר סטטוס ${res.status}.`);

  const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!/^(video|audio)\//.test(type) && type !== "application/ogg" && type !== "application/octet-stream") {
    return fail(422, "NOT_MEDIA", "המקור לא מחזיר קובץ מדיה.");
  }
  let size = Number(res.headers.get("content-length"));
  const cr = res.headers.get("content-range");
  if (cr && /\/(\d+)$/.test(cr)) size = Number(cr.match(/\/(\d+)$/)[1]);
  const max = Number(env.MAX_DOWNLOAD_BYTES) || 1024 * 1024 * 1024;
  if (size && size > max) return fail(413, "TOO_LARGE", `הקובץ גדול מדי (${Math.round(size / 1048576)}MB). המגבלה היא ${Math.round(max / 1048576)}MB.`);

  return json({
    ok: true,
    source: "direct",
    title: filenameFrom(finalUrl, type),
    author: finalUrl.hostname,
    contentType: type,
    size: size || null,
    downloadable: true,
    downloadUrl: "/api/download?url=" + encodeURIComponent(target.toString()),
  });
}

async function handleDownload(request, env) {
  const target = parseTarget(new URL(request.url).searchParams.get("url"));
  if (!target) return fail(400, "INVALID_URL", "קישור לא תקין.");
  if (parseYouTubeId(target)) return fail(403, "YOUTUBE_BLOCKED", "הורדה מ-YouTube אינה נתמכת.");
  const allowed = parseAllowedHosts(env);
  if (!isAllowedHost(target.hostname, allowed)) return fail(403, "HOST_NOT_ALLOWED", "המקור אינו מורשה.");
  if (!MEDIA_EXT.test(target.pathname)) return fail(422, "NOT_MEDIA", "הקישור אינו קובץ מדיה.");

  const upstreamHeaders = {};
  const range = request.headers.get("range");
  if (range) upstreamHeaders.range = range;

  let result;
  try {
    result = await fetchAllowed(target, allowed, { method: "GET", headers: upstreamHeaders });
  } catch (e) {
    if (e.code === "HOST_NOT_ALLOWED") return fail(403, "HOST_NOT_ALLOWED", "הקישור הופנה למקור שאינו מורשה.");
    return fail(502, "UPSTREAM_ERROR", "שגיאה בחיבור למקור.");
  }
  const { res, finalUrl } = result;
  if (!(res.ok || res.status === 206)) return fail(res.status === 404 ? 404 : 502, "UPSTREAM_ERROR", `המקור החזיר סטטוס ${res.status}.`);

  const type = (res.headers.get("content-type") || "application/octet-stream").split(";")[0].trim();
  if (!/^(video|audio)\//.test(type) && type !== "application/ogg" && type !== "application/octet-stream") {
    return fail(422, "NOT_MEDIA", "המקור לא מחזיר קובץ מדיה.");
  }
  const max = Number(env.MAX_DOWNLOAD_BYTES) || 1024 * 1024 * 1024;
  const len = Number(res.headers.get("content-length"));
  if (len && len > max) return fail(413, "TOO_LARGE", "הקובץ גדול מדי.");

  const headers = new Headers();
  headers.set("content-type", type);
  headers.set("content-disposition", `attachment; filename="${filenameFrom(finalUrl, type)}"`);
  headers.set("x-content-type-options", "nosniff");
  headers.set("accept-ranges", "bytes");
  for (const h of ["content-length", "content-range"]) if (res.headers.get(h)) headers.set(h, res.headers.get(h));
  return new Response(res.body, { status: res.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (request.method !== "GET" && request.method !== "HEAD") return fail(405, "METHOD_NOT_ALLOWED", "שיטה לא נתמכת.");
      try {
        if (url.pathname === "/api/health") return json({ ok: true, time: new Date().toISOString() });
        if (url.pathname === "/api/info") return await handleInfo(request, env);
        if (url.pathname === "/api/download") return await handleDownload(request, env);
        return fail(404, "NOT_FOUND", "נתיב API לא קיים.");
      } catch (e) {
        return fail(500, "INTERNAL", "שגיאה פנימית בשרת.");
      }
    }
    return env.ASSETS.fetch(request);
  },
};
