# p2pviewer

Web viewer for a **WebRTC** live stream. It connects to a **Socket.IO signaling server**, joins a **room**, receives an **SDP offer** from a broadcaster, answers, and exchanges **ICE candidates** so video flows **peer-to-peer** (not through this app’s host).

## Requirements

- **Node.js** 20+ (for local development and production builds)
- **Docker** (optional, for container deployment)
- A running **signaling server** compatible with this client (see [Signaling](#signaling))

## Quick start (local development)

```bash
npm install
npm run dev
```

The dev server listens on **port 5173** by default and binds to all interfaces (`host: true` in Vite), so other devices on your LAN can open `http://<your-pc-ip>:5173`.

### Environment variables (Vite)

| Variable | Description |
|----------|-------------|
| `VITE_SIGNAL_URL` | Base URL of the Socket.IO signaling server (no path; Socket.IO uses `/socket.io` by default). |

Create a `.env.local` in the project root (ignored by git) if you need to override the default:

```env
VITE_SIGNAL_URL=http://localhost:3001
```

If unset, the app defaults to **`https://live.deepstrim.com:3001`**.

After changing env files, **restart** the Vite dev server.

### Opening a room

The room id comes from the query string **`room`**. Example for room `testlive`:

```text
http://localhost:5173/?room=testlive
```

If `room` is omitted, the app uses **`default-room`**.

The **broadcaster** (e.g. OBS + plugin) must use the **same room id** and send a WebRTC offer after the viewer has joined the room.

## Production build

```bash
npm run build
```

Output is in **`dist/`**. Serve `dist/` as static files with **SPA fallback**: every path should serve **`index.html`** (see `nginx.conf` in this repo).

Preview locally:

```bash
npm run preview
```

## Docker

Vite reads **`VITE_*` only at build time** (`npm run build`). The value is **compiled into the JS bundle**. Changing env on **`docker run`** does **not** change it unless you **rebuild** the image.

### Set the signaling URL when building (Linux or any host)

Default in the Dockerfile is **`https://live.deepstrim.com:3001`**. Override with a **build-arg**:

```bash
docker build -t p2pviewer:latest --build-arg VITE_SIGNAL_URL=https://signal.example.com .
```

### docker compose

From the project root, either export once:

```bash
export VITE_SIGNAL_URL=https://live.deepstrim.com:3001
docker compose build --no-cache
docker compose up -d
```

Or pass for a single build:

```bash
VITE_SIGNAL_URL=https://signal.example.com docker compose build --no-cache
docker compose up -d
```

`docker-compose.yml` uses `VITE_SIGNAL_URL` from the environment (default **`https://live.deepstrim.com:3001`**).

### Run

```bash
docker run --rm -p 8080:80 p2pviewer:latest
```

Open **`http://localhost:8080/?room=YOUR_ROOM`**.

The image serves the built app with **nginx** on port **80** inside the container; map it to any host port you need.

### If you need a different URL per deploy without rebuilding

You would need a **runtime** config (e.g. `config.js` generated at container start, or a small API that serves the URL). That is not in this repo; the standard approach is **one build arg per environment** (staging vs production image).

## Signaling

This client expects a **Socket.IO** server that:

1. **`join-room`** — client emits `join-room` with a string `roomId`.
2. **`offer`** — server relays `{ roomId, offer }` to peers in the room (`offer` is WebRTC SDP JSON).
3. **`answer`** — client emits `{ roomId, answer }` back.
4. **`ice-candidate`** — both directions: `{ roomId, candidate }`.

Your signaling host must allow the **viewer’s origin** via **CORS** if the viewer is on a different domain than the API.

## WebRTC notes

- Media is **P2P** after setup; the signaling server does not carry video.
- **STUN** is configured in code (e.g. Google’s public STUN). Hard networks may need **TURN** on the broadcaster or viewer side (not covered here).
- Many viewers = more **upload** and **connections** on the **publisher**, not on this static viewer app.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start Vite dev server |
| `npm run build` | Production build to `dist/` |
| `npm run preview` | Preview production build |
| `npm run lint` | Run ESLint |
