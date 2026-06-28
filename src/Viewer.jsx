import { useEffect, useRef, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { disconnectSharedSocket, getSharedSocket, joinRoomAndRequestOffer, OFFER_REQUEST_INTERVAL_MS, rejoinAndRequestOffer } from './signaling.js';
import { buildPeerConnectionConfig, fetchIceServers, resetIceServersCache, shouldSendLocalIceCandidate } from './webrtc.js';

function gridDims(count) {
  if (count <= 0) return { cols: 1, rows: 1 };
  if (count === 1) return { cols: 1, rows: 1 };
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  return { cols, rows };
}

function VideoTile({ stream, label, onSelect }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    el.muted = true;
    el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  const cellClass =
    'viewer__gridCell' + (onSelect ? ' viewer__gridCell--selectable' : '');

  const onKeyDown = (e) => {
    if (!onSelect) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect();
    }
  };

  return (
    <div
      className={cellClass}
      role={onSelect ? 'button' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      aria-label={onSelect && label ? `Focus ${label}` : undefined}
    >
      <video
        ref={ref}
        className="viewer__video"
        autoPlay
        playsInline
        muted
        disablePictureInPicture
        controls={false}
      />
      {label ? (
        <div className="viewer__tileLabel" title={label}>
          {label}
        </div>
      ) : null}
    </div>
  );
}

export default function Viewer() {
  const [searchParams] = useSearchParams();
  const roomId = searchParams.get('room')?.trim() ?? '';

  const audioRef = useRef(null);
  const audioTracksRef = useRef([]);
  const peerRef = useRef(null);
  const socketRef = useRef(null);
  const pendingIceRef = useRef([]);
  const suppressNoStreamRef = useRef(false);
  const [status, setStatus] = useState('Waiting for stream…');
  /** waiting: connecting / no video yet · live · no_stream: disconnected */
  const [viewState, setViewState] = useState('waiting');
  const prevViewStateRef = useRef(viewState);
  const [tiles, setTiles] = useState([]);
  const [audioTrackCount, setAudioTrackCount] = useState(0);
  /** Show all scenes at once, or one scene fullscreen with prev/next */
  const [layoutMode, setLayoutMode] = useState('grid');
  const [focusIndex, setFocusIndex] = useState(0);

  useEffect(() => {
    const prev = prevViewStateRef.current;
    if (prev === 'live' && viewState === 'no_stream') {
      window.alert('The stream has been disconnected.');
    }
    prevViewStateRef.current = viewState;
  }, [viewState]);

  useEffect(() => {
    const tryUnmute = () => {
      const a = audioRef.current;
      if (a?.srcObject) {
        a.muted = false;
        a.play().catch(() => {});
      }
      document.querySelectorAll('.viewer__grid video').forEach((el) => {
        if (el.srcObject) {
          el.muted = false;
          el.play().catch(() => {});
        }
      });
    };
    window.addEventListener('click', tryUnmute, { once: true });
    window.addEventListener('touchend', tryUnmute, { once: true });
    return () => {
      window.removeEventListener('click', tryUnmute);
      window.removeEventListener('touchend', tryUnmute);
    };
  }, []);

  useEffect(() => {
    if (suppressNoStreamRef.current) return;
    if (viewState !== 'live') return;
    if (tiles.length > 0 || audioTrackCount > 0) return;
    setViewState('no_stream');
  }, [tiles.length, audioTrackCount, viewState]);

  useEffect(() => {
    setFocusIndex((i) => Math.min(i, Math.max(0, tiles.length - 1)));
  }, [tiles.length]);

  useEffect(() => {
    if (tiles.length <= 1) setLayoutMode('grid');
  }, [tiles.length]);

  useEffect(() => {
    if (!roomId) return;

    setViewState('waiting');
    setStatus('Waiting for stream…');
    setLayoutMode('grid');
    setFocusIndex(0);
    setTiles([]);
    audioTracksRef.current = [];
    setAudioTrackCount(0);
    const a = audioRef.current;
    if (a) a.srcObject = null;

    const socket = getSharedSocket();
    socketRef.current = socket;
    pendingIceRef.current = [];
    resetIceServersCache();
    fetchIceServers().catch(() => {});
    const flushPendingIce = async (pc) => {
      const queued = pendingIceRef.current.splice(0);
      for (const c of queued) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(c));
        } catch (err) {
          console.warn('[viewer] flush addIceCandidate failed', err, c);
        }
      }
    };
    const onConnect = () => {
      setStatus('Connected to signaling…');
      joinRoomAndRequestOffer(socket, roomId);
    };
    const onOffer = async (payload) => {
      const offer = payload?.offer ?? payload;
      const from = payload?.from;
      setViewState('waiting');
      setStatus('Receiving offer...');
      peerRef.current?.close();
      peerRef.current = null;
      pendingIceRef.current = [];
      setTiles([]);
      audioTracksRef.current = [];
      setAudioTrackCount(0);
      if (audioRef.current) audioRef.current.srcObject = null;

      let iceServers;
      try {
        setStatus('Fetching TURN credentials…');
        iceServers = await fetchIceServers();
      } catch (err) {
        setStatus(`TURN error: ${err?.message ?? String(err)}`);
        return;
      }

      const pc = createPeer(socket, roomId, from, {
        audioRef,
        audioTracksRef,
        setTiles,
        setAudioTrackCount,
        setViewState,
        suppressNoStreamRef,
        iceServers,
      });
      peerRef.current = pc;
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      await flushPendingIce(pc);
      const answer = await pc.createAnswer({
        voiceActivityDetection: false,
      });
      await pc.setLocalDescription(answer);
      applyReceiverLowLatency(pc);
      const answerPayload = { roomId, answer };
      if (from != null && from !== '') {
        answerPayload.to = from;
      }
      socket.emit('answer', answerPayload);
    };
    const onIceCandidate = async ({ candidate }) => {
      if (!candidate) return;
      const pc = peerRef.current;
      // Queue until the peer exists AND has a remote description. The offer
      // handler awaits a TURN-credentials fetch before creating the peer, so the
      // broadcaster's first (often only) candidates can arrive while pc is still
      // null. Dropping them leaves Chromium with no remote candidates and ICE
      // stuck at "new" (Firefox survives via peer-reflexive discovery).
      if (!pc || !pc.remoteDescription) {
        pendingIceRef.current.push(candidate);
        return;
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.warn('[viewer] addIceCandidate failed', err, candidate);
      }
    };
    const onDisconnect = (reason) => {
      setStatus(`Disconnected: ${reason}`);
      setTiles([]);
      audioTracksRef.current = [];
      setAudioTrackCount(0);
      if (audioRef.current) audioRef.current.srcObject = null;
      setViewState((v) => (v === 'live' ? 'no_stream' : v));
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
      setStatus('Connected to signaling…');
      joinRoomAndRequestOffer(socket, roomId);
    }
    return () => {
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
      socket.off('offer', onOffer);
      socket.off('ice-candidate', onIceCandidate);
      socket.off('disconnect', onDisconnect);
      suppressNoStreamRef.current = true;
      resetIceServersCache();
      peerRef.current?.close();
      peerRef.current = null;
      pendingIceRef.current = [];
      setTiles([]);
      audioTracksRef.current = [];
      setAudioTrackCount(0);
      if (audioRef.current) audioRef.current.srcObject = null;
      queueMicrotask(() => {
        suppressNoStreamRef.current = false;
      });
    };
  }, [roomId]);

  useEffect(() => {
    if (viewState !== 'waiting' || !roomId) return;
    const socket = socketRef.current;
    if (!socket) return;

    setStatus((s) =>
      s.startsWith('Connected to signaling') ? 'Waiting for broadcaster…' : s,
    );

    const intervalId = setInterval(() => {
      // Re-joining the room makes the broadcaster tear down and recreate this
      // viewer's peer. Only do that when there's no peer yet or the previous one
      // died — never while it's still negotiating (relay/TURN handshakes
      // routinely take longer than this interval) or already connected.
      const pc = peerRef.current;
      if (pc) {
        const cs = pc.connectionState;
        if (cs === 'new' || cs === 'connecting' || cs === 'connected') return;
      }
      rejoinAndRequestOffer(socket, roomId);
      setStatus('Requesting stream from broadcaster…');
    }, OFFER_REQUEST_INTERVAL_MS);

    return () => clearInterval(intervalId);
  }, [viewState, roomId]);

  const handleRetryOffer = () => {
    const socket = socketRef.current;
    if (!socket || !roomId) return;
    setViewState('waiting');
    setStatus('Requesting stream from broadcaster…');
    rejoinAndRequestOffer(socket, roomId);
  };

  useEffect(() => {
    const onUnload = () => {
      disconnectSharedSocket();
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, []);

  if (!roomId) {
    return <Navigate to="/" replace />;
  }

  const showWaitingOverlay = viewState === 'waiting';
  const showNoStreamOverlay = viewState === 'no_stream';
  const multiVideo = tiles.length > 1;
  const useFocus = multiVideo && layoutMode === 'focus';
  const displayTiles = useFocus ? [tiles[focusIndex]].filter(Boolean) : tiles;
  const { cols, rows } = gridDims(displayTiles.length);

  const goPrev = () => {
    setFocusIndex((i) => (i - 1 + tiles.length) % tiles.length);
  };
  const goNext = () => {
    setFocusIndex((i) => (i + 1) % tiles.length);
  };

  return (
    <div className="viewer">
      <div
        className="viewer__frame"
        style={{
          '--viewer-cols': cols,
          '--viewer-rows': rows,
        }}
      >
        <audio ref={audioRef} className="viewer__audio" autoPlay playsInline muted />
        {tiles.length > 0 ? (
          <div className="viewer__grid">
            {(useFocus ? displayTiles : tiles).map((t) => (
              <VideoTile
                key={t.id}
                stream={t.stream}
                label={t.label}
                onSelect={
                  !useFocus && multiVideo
                    ? () => {
                        setFocusIndex(tiles.findIndex((x) => x.id === t.id));
                        setLayoutMode('focus');
                      }
                    : undefined
                }
              />
            ))}
          </div>
        ) : null}
      </div>
      {viewState === 'live' && multiVideo ? (
        <div className="viewer__controls" role="toolbar" aria-label="Scene layout">
          <div className="viewer__controlsInner">
            <button
              type="button"
              className={`viewer__ctrlBtn${layoutMode === 'grid' ? ' viewer__ctrlBtn--active' : ''}`}
              aria-pressed={layoutMode === 'grid'}
              onClick={() => setLayoutMode('grid')}
            >
              All scenes
            </button>
            <button
              type="button"
              className={`viewer__ctrlBtn${layoutMode === 'focus' ? ' viewer__ctrlBtn--active' : ''}`}
              aria-pressed={layoutMode === 'focus'}
              onClick={() => setLayoutMode('focus')}
            >
              One scene
            </button>
            {layoutMode === 'focus' ? (
              <>
                <button type="button" className="viewer__ctrlBtn" aria-label="Previous scene" onClick={goPrev}>
                  ← Prev
                </button>
                <span className="viewer__ctrlMeta" aria-live="polite">
                  {focusIndex + 1} / {tiles.length}
                </span>
                <button type="button" className="viewer__ctrlBtn" aria-label="Next scene" onClick={goNext}>
                  Next →
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
      {showWaitingOverlay && (
        <div className="viewer__overlay" aria-live="polite">
          <div className="viewer__overlayInner">
            <p className="viewer__room">Room: {roomId}</p>
            <p className="viewer__status">{status}</p>
            <p className="viewer__hint">
              If the stream is already live in OBS, it should connect automatically. You can
              also tap Retry below — no need to restart OBS.
            </p>
            <button
              type="button"
              className="viewer__ctrlBtn mt-3"
              onClick={handleRetryOffer}
            >
              Retry connection
            </button>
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

function rebuildAudioElement(audioRef, tracks) {
  const el = audioRef?.current;
  if (!el) return;
  el.srcObject = tracks.length ? new MediaStream(tracks) : null;
  el.muted = true;
  el.play().catch(() => {});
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
      if ('jitterBufferTarget' in receiver) {
        receiver.jitterBufferTarget = 0;
      }
    } catch {
      /* ignore unsupported */
    }
  }
}

function createPeer(socket, roomId, broadcastTo, ctx) {
  const {
    audioRef,
    audioTracksRef,
    setTiles,
    setAudioTrackCount,
    setViewState,
    suppressNoStreamRef,
    iceServers,
  } = ctx;

  const icePayload = (candidate) => {
    const payload = { roomId, candidate };
    if (broadcastTo != null && broadcastTo !== '') {
      payload.to = broadcastTo;
    }
    return payload;
  };

  const pc = new RTCPeerConnection(buildPeerConnectionConfig(iceServers));

  const markNoStream = () => {
    if (suppressNoStreamRef?.current) return;
    setTiles([]);
    audioTracksRef.current = [];
    setAudioTrackCount(0);
    rebuildAudioElement(audioRef, []);
    setViewState('no_stream');
  };

  const removeVideoTileById = (tileId) => {
    setTiles((prev) => prev.filter((t) => t.id !== tileId));
  };

  const removeAudioTrack = (track) => {
    const next = audioTracksRef.current.filter((t) => t !== track);
    audioTracksRef.current = next;
    setAudioTrackCount(next.length);
    rebuildAudioElement(audioRef, next);
  };

  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    if (!shouldSendLocalIceCandidate(e.candidate)) return;
    socket.emit('ice-candidate', icePayload(e.candidate));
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

    const track = event.track;
    const mid = event.transceiver?.mid ?? null;

    if (track.kind === 'audio') {
      audioTracksRef.current = [...audioTracksRef.current, track];
      setAudioTrackCount(audioTracksRef.current.length);
      rebuildAudioElement(audioRef, audioTracksRef.current);
      track.onended = () => {
        removeAudioTrack(track);
      };
      setViewState('live');
      applyReceiverLowLatency(pc);
      return;
    }

    const stream = new MediaStream([track]);
    // Chromium often reuses or empties track.id across multiple remote video m-lines; mid is stable per transceiver.
    const tileId =
      mid != null && mid !== ''
        ? `mid-${mid}`
        : `vid-${track.id || 'unknown'}-${crypto.randomUUID()}`;
    const labelParts = [track.label, mid != null && mid !== '' ? `mid ${mid}` : null].filter(Boolean);
    const label = labelParts.join(' · ') || `Video (${String(tileId).slice(0, 12)})`;

    setTiles((prev) => {
      const without = prev.filter((t) => t.id !== tileId);
      return [...without, { id: tileId, mid, label, stream }];
    });

    track.onended = () => {
      removeVideoTileById(tileId);
    };

    setViewState('live');
    applyReceiverLowLatency(pc);
  };

  return pc;
}
