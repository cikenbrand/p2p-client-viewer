import { io } from 'socket.io-client';

// Must match the signaling server the OBS broadcaster connects to. Set
// VITE_SIGNAL_URL in .env (e.g. http://localhost:3001 for local testing).
export const SIGNAL_URL = import.meta.env.VITE_SIGNAL_URL || 'https://live.deepstrim.com:3001';

/** How often to re-ask OBS for an offer while waiting (ms). */
export const OFFER_REQUEST_INTERVAL_MS = 4_000;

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

export function joinRoom(socket, roomId) {
  socket.emit('join-room', roomId);
}

/**
 * OBS often sends its WebRTC offer only when streaming starts. If a viewer joins
 * later, emit common signaling events so the broadcaster sends a fresh offer.
 */
export function requestBroadcasterOffer(socket, roomId) {
  if (!socket?.connected) return;
  socket.emit('request-offer', { roomId });
  socket.emit('request-offer', roomId);
}

/** Re-join the room and request an offer (triggers user-joined on the broadcaster). */
export function rejoinAndRequestOffer(socket, roomId) {
  if (!socket?.connected) return;
  socket.emit('leave-room', roomId);
  joinRoom(socket, roomId);
  requestBroadcasterOffer(socket, roomId);
}

export function joinRoomAndRequestOffer(socket, roomId) {
  if (!socket?.connected) return;
  joinRoom(socket, roomId);
  requestBroadcasterOffer(socket, roomId);
}
