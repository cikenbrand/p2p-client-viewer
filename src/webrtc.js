const DEFAULT_STUN = { urls: 'stun:stun.l.google.com:19302' };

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

export function buildIceServers() {
  const json = import.meta.env.VITE_ICE_SERVERS?.trim();
  if (json) {
    try {
      const parsed = JSON.parse(json);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      /* fall through */
    }
  }

  const servers = [DEFAULT_STUN];
  const turnUrl = import.meta.env.VITE_TURN_URL?.trim();
  if (turnUrl) {
    const turn = { urls: turnUrl };
    const username = import.meta.env.VITE_TURN_USERNAME?.trim();
    const credential = import.meta.env.VITE_TURN_CREDENTIAL?.trim();
    if (username) turn.username = username;
    if (credential) turn.credential = credential;
    servers.push(turn);
  }
  return servers;
}
