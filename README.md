# Video Fetcher

Cloudflare Worker + static frontend.

## What it does (and deliberately doesn't)

- **YouTube links**: validated and previewed (title, author, embedded player) through YouTube's public oEmbed endpoint. **Downloading is not provided**: it violates YouTube's Terms of Service, and a Worker cannot run tools like yt-dlp anyway.
- **Direct media links** from allowlisted open-content hosts (default: `archive.org`, `upload.wikimedia.org`): inspected and streamed through `/api/download` with a size limit. Redirects are re-checked against the allowlist (SSRF protection).

## API

| Route | Description |
|---|---|
| `GET /api/health` | liveness |
| `GET /api/info?url=` | metadata + `downloadable` flag, or `{ok:false,error:{code,message}}` |
| `GET /api/download?url=` | streams the file as an attachment (supports Range) |

## Configuration (`wrangler.toml` → `[vars]`)

- `ALLOWED_HOSTS` – comma-separated hosts (subdomains included)
- `MAX_DOWNLOAD_BYTES` – size cap, default 1073741824

## Run locally

Requires Node 20+.

```
npm install
npm test
npm run dev
```

## Deploy

1. Create a GitHub repo and push this folder to `main`.
2. In Cloudflare: *My Profile → API Tokens → Create Token* using the "Edit Cloudflare Workers" template. Copy your Account ID from the dashboard.
3. In GitHub: *Settings → Secrets and variables → Actions* and add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
4. Every push to `main` runs tests and deploys (`.github/workflows/deploy.yml`). The URL is `https://video-fetcher.<your-subdomain>.workers.dev`.

Manual deploy: `npx wrangler login && npm run deploy`.

## YouTube Data API (optional)

Set a key to show license and duration for YouTube links: `npx wrangler secret put YOUTUBE_API_KEY`

