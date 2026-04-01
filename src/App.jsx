import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

// Default: production signaling. Override with VITE_SIGNAL_URL for local dev (e.g. http://localhost:3001).
const SIGNAL_URL = import.meta.env.VITE_SIGNAL_URL ?? 'https://live.deepstrim.com:3001';

// One shared client for the whole app. React Strict Mode remounts effects in dev;
// creating + disconnecting a socket in cleanup aborts the WebSocket mid-handshake
// ("WebSocket is closed before the connection is established").
let sharedSocket = null;
function getSharedSocket() {
  if (!sharedSocket) {
    sharedSocket = io(SIGNAL_URL, {
      transports: ['websocket', 'polling'],
    });
  }
  return sharedSocket;
}

function App() {
  const videoRef = useRef(null);
  const peerRef = useRef(null);
  const socketRef = useRef(null);
  const pendingIceRef = useRef([]);
  const suppressNoStreamRef = useRef(false);
  const [status, setStatus] = useState('Waiting for stream…');
  /** waiting: connecting / no video yet · live · no_stream: disconnected */
  const [viewState, setViewState] = useState('waiting');
  const urlParams = new URLSearchParams(window.location.search);
  const roomId = urlParams.get('room') || 'default-room';

  useEffect(() => {
    const tryUnmute = () => {
      const el = videoRef.current;
      if (el && el.srcObject) {
        el.muted = false;
        el.play().catch(() => {});
      }
    };
    window.addEventListener('click', tryUnmute, { once: true });
    window.addEventListener('touchend', tryUnmute, { once: true });
    return () => {
      window.removeEventListener('click', tryUnmute);
      window.removeEventListener('touchend', tryUnmute);
    };
  }, []);

  useEffect(() => {
    setViewState('waiting');
    setStatus('Waiting for stream…');

    const socket = getSharedSocket();
    socketRef.current = socket;
    pendingIceRef.current = [];
    const flushPendingIce = async (pc) => {
      const queued = pendingIceRef.current.splice(0);
      for (const c of queued) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(c));
        } catch {}
      }
    };
    const onConnect = () => {
      setStatus('Connected to signaling...');
      socket.emit('join-room', roomId);
    };
    const onOffer = async ({ offer }) => {
      setStatus('Receiving offer...');
      peerRef.current?.close();
      pendingIceRef.current = [];
      const pc = createPeer(socket, roomId, videoRef, setViewState, suppressNoStreamRef);
      peerRef.current = pc;
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      await flushPendingIce(pc);
      const answer = await pc.createAnswer({
        voiceActivityDetection: false,
      });
      await pc.setLocalDescription(answer);
      applyReceiverLowLatency(pc);
      socket.emit('answer', { roomId, answer });
    };
    const onIceCandidate = async ({ candidate }) => {
      if (!candidate) return;
      const pc = peerRef.current;
      if (!pc) return;
      if (!pc.remoteDescription) {
        pendingIceRef.current.push(candidate);
        return;
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {}
    };
    const onDisconnect = (reason) => {
      setStatus(`Disconnected: ${reason}`);
      setViewState((v) => {
        if (v !== 'live') return v;
        const el = videoRef.current;
        if (el) el.srcObject = null;
        return 'no_stream';
      });
    };
    const onConnectError = (err) => {
      setStatus(`Signaling error: ${err?.message ?? String(err)}`);
    };
    socket.on('connect', onConnect);
    socket.on('connect_error', onConnectError);
    socket.on('offer', onOffer);
    socket.on('ice-candidate', onIceCandidate);
    socket.on('disconnect', onDisconnect);
    if (socket.connected) {
      setStatus('Connected to signaling...');
      socket.emit('join-room', roomId);
    }
    return () => {
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
      socket.off('offer', onOffer);
      socket.off('ice-candidate', onIceCandidate);
      socket.off('disconnect', onDisconnect);
      suppressNoStreamRef.current = true;
      peerRef.current?.close();
      peerRef.current = null;
      pendingIceRef.current = [];
      queueMicrotask(() => {
        suppressNoStreamRef.current = false;
      });
    };
  }, [roomId]);

  useEffect(() => {
    const onUnload = () => {
      sharedSocket?.disconnect();
      sharedSocket = null;
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, []);

  const showWaitingOverlay = viewState === 'waiting';
  const showNoStreamOverlay = viewState === 'no_stream';

  return (
    <div className="viewer">
      <div className="viewer__frame">
        <video
          ref={videoRef}
          className="viewer__video"
          autoPlay
          playsInline
          muted
          disablePictureInPicture
          controls={false}
        />
      </div>
      {showWaitingOverlay && (
        <div className="viewer__overlay" aria-live="polite">
          <div className="viewer__overlayInner">
            <p className="viewer__room">Room: {roomId}</p>
            <p className="viewer__status">{status}</p>
            <p className="viewer__hint">
              Broadcaster must use the same room id and send an offer after you connect.
            </p>
          </div>
        </div>
      )}
      {showNoStreamOverlay && (
        <div className="viewer__overlay viewer__overlay--noStream" aria-live="polite">
          <p className="viewer__noStream">No stream found</p>
        </div>
      )}
    </div>
  );
}

function clearVideo(videoRef) {
  const el = videoRef.current;
  if (el) el.srcObject = null;
}

/**
 * Ask the browser for minimum playout / jitter buffering where the API exists.
 * Default WebRTC stacks often add 100–400ms+ of jitter buffer; VDO.Ninja also
 * applies deeper SDP tuning on top of this. Encoder + GOP on the publisher
 * (OBS) still dominates end‑to‑end delay.
 */
function applyReceiverLowLatency(pc) {
  if (!pc) return;
  for (const receiver of pc.getReceivers()) {
    try {
      if ('playoutDelayHint' in receiver) {
        receiver.playoutDelayHint = 0;
      }
      // Chromium: cap target jitter buffer (may be behind a flag in some builds)
      if ('jitterBufferTarget' in receiver) {
        receiver.jitterBufferTarget = 0;
      }
    } catch {
      /* ignore unsupported */
    }
  }
}

function createPeer(socket, roomId, videoRef, setViewState, suppressNoStreamRef) {
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  });

  const markNoStream = () => {
    if (suppressNoStreamRef?.current) return;
    clearVideo(videoRef);
    setViewState('no_stream');
  };

  pc.onicecandidate = (e) => {
    if (e.candidate) {
      socket.emit('ice-candidate', { roomId, candidate: e.candidate });
    }
  };

  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if (s === 'failed' || s === 'closed') {
      markNoStream();
    }
  };

  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === 'failed') {
      markNoStream();
    }
  };

  pc.ontrack = (event) => {
    try {
      const { receiver } = event;
      if (receiver && 'playoutDelayHint' in receiver) {
        receiver.playoutDelayHint = 0;
      }
      if (receiver && 'jitterBufferTarget' in receiver) {
        receiver.jitterBufferTarget = 0;
      }
    } catch {
      /* ignore */
    }

    const el = videoRef.current;
    if (!el) return;
    const stream = event.streams[0];
    el.srcObject = stream;
    el.muted = true;
    el.play().catch(() => {});
    setViewState('live');

    stream.getTracks().forEach((track) => {
      track.onended = () => {
        markNoStream();
      };
    });

    applyReceiverLowLatency(pc);
  };

  return pc;
}

export default App;
