import { SIGNAL_URL } from './signaling.js';

/** Time-limited coturn ICE credentials, minted server-side (see signaling-server). */
const TURN_CREDENTIALS_URL = `${SIGNAL_URL}/turn-credentials`;

let cachedIceServers = null;
let fetchPromise = null;

/** Chrome/Edge — Firefox/Safari use direct host/srflx paths that work on LAN. */
export function isChromiumBrowser() {
  const ua = navigator.userAgent;
  return (/Chrome/.test(ua) || /Edg/.test(ua)) && !/Firefox/.test(ua);
}

/**
 * Chromium hides LAN IPs behind mDNS names (*.local). Many native broadcasters
 * cannot resolve them, while Firefox/Safari still send usable host/srflx paths.
 * Skip these so ICE can connect via STUN srflx (or TURN relay) instead.
 */
export function shouldSendLocalIceCandidate(candidateInit) {
  const line = candidateInit?.candidate;
  if (!line) return true;
  return !/\s[a-f0-9-]+\.local\s/i.test(line);
}

function isTurnUrl(url) {
  return typeof url === 'string' && (url.startsWith('turn:') || url.startsWith('turns:'));
}

function parseIceServers(servers) {
  return servers.map((entry) => {
    const copy = { ...entry };
    const url = Array.isArray(entry.urls) ? entry.urls[0] : entry.urls;
    if (isTurnUrl(url) && (!copy.username || !copy.credential)) {
      throw new Error(`TURN URL missing credentials: ${url}`);
    }
    return copy;
  });
}

/** Fetch time-limited ICE servers from Metered.ca (cached for this tab session). */
export async function fetchIceServers() {
  if (cachedIceServers) return cachedIceServers;
  if (fetchPromise) return fetchPromise;

  fetchPromise = (async () => {
    const response = await fetch(TURN_CREDENTIALS_URL);
    if (!response.ok) {
      throw new Error(`TURN credentials fetch failed (${response.status})`);
    }
    const data = await response.json();
    const servers = Array.isArray(data) ? data : data?.iceServers;
    if (!Array.isArray(servers) || servers.length === 0) {
      throw new Error('TURN credentials response empty');
    }
    cachedIceServers = parseIceServers(servers);
    return cachedIceServers;
  })();

  try {
    return await fetchPromise;
  } catch (err) {
    cachedIceServers = null;
    throw err;
  } finally {
    fetchPromise = null;
  }
}

/**
 * Chromium can pick LAN/VPN (e.g. Tailscale) candidate pairs that briefly
 * connect then drop. Flip this to true to restrict Chrome/Edge to TURN relay
 * only, which avoids that — but routes ALL media through TURN, so every viewer's
 * full bitrate hits the relay (free TURN tiers can't carry many viewers).
 * Default false: offer host/srflx/relay and let ICE pick the best working pair,
 * keeping TURN as an automatic fallback instead of the only path.
 */
const FORCE_RELAY_ON_CHROMIUM = false;

export function buildPeerConnectionConfig(iceServers) {
  const config = {
    iceServers,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  };
  if (FORCE_RELAY_ON_CHROMIUM && isChromiumBrowser()) {
    config.iceTransportPolicy = 'relay';
  }
  return config;
}

export function resetIceServersCache() {
  cachedIceServers = null;
  fetchPromise = null;
}
