import { io } from 'socket.io-client';

export const SIGNAL_URL = import.meta.env.VITE_SIGNAL_URL ?? 'https://live.deepstrim.com:3001';

/** Shared viewer socket — one per tab; see Viewer.jsx */
let sharedSocket = null;

export function getSharedSocket() {
  if (!sharedSocket) {
    sharedSocket = io(SIGNAL_URL, {
      transports: ['websocket', 'polling'],
    });
  }
  return sharedSocket;
}

export function disconnectSharedSocket() {
  sharedSocket?.disconnect();
  sharedSocket = null;
}

const PROBE_TIMEOUT_MS = 15_000;

/**
 * Opens a one-off signaling connection, joins the room, and resolves when an SDP
 * offer is relayed (broadcaster is trying to publish). Rejects on timeout or
 * connection error. Disconnects without answering so the real viewer can negotiate
 * on the shared socket.
 */
export function probeRoomStreamAvailable(roomId) {
  return new Promise((resolve, reject) => {
    const socket = io(SIGNAL_URL, {
      transports: ['websocket', 'polling'],
      reconnection: false,
    });

    let settled = false;

    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off('offer', onOffer);
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
      socket.disconnect();
      fn();
    };

    const timer = setTimeout(() => {
      finish(() => reject(new Error('timeout')));
    }, PROBE_TIMEOUT_MS);

    const onOffer = (payload) => {
      const rid = payload?.roomId;
      if (rid != null && String(rid) !== String(roomId)) return;
      finish(() => resolve());
    };

    const onConnect = () => {
      socket.emit('join-room', roomId);
    };

    const onConnectError = (err) => {
      finish(() => reject(err ?? new Error('connect_error')));
    };

    socket.on('offer', onOffer);
    socket.on('connect', onConnect);
    socket.on('connect_error', onConnectError);
    if (socket.connected) onConnect();
  });
}
