import { useEffect, useState } from 'react';
import { createSearchParams, useNavigate, useSearchParams } from 'react-router-dom';
import { probeRoomStreamAvailable } from './signaling.js';

function watchSearch(room) {
  return { pathname: '/watch/', search: `?${createSearchParams({ room }).toString()}` };
}

function streamCheckErrorMessage(err) {
  const raw = err?.message ?? String(err);
  const msg = raw.toLowerCase();

  if (msg === 'timeout') {
    return 'No stream in this room. Check the room key or try again when the show is live.';
  }

  const looksLikeConnectionIssue =
    msg.includes('websocket') ||
    msg.includes('poll error') ||
    msg.includes('xhr') ||
    msg.includes('network') ||
    msg.includes('econnrefused') ||
    msg.includes('failed to fetch') ||
    msg === 'connect_error';

  if (looksLikeConnectionIssue) {
    return 'Room not found. Check the room key and try again.';
  }

  return 'Something went wrong. Please try again.';
}

export default function Home() {
  const [roomKey, setRoomKey] = useState('');
  const [checking, setChecking] = useState(false);
  const [streamError, setStreamError] = useState('');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  useEffect(() => {
    const fromQuery = searchParams.get('room')?.trim();
    if (!fromQuery) return;

    let cancelled = false;
    setStreamError('');
    setRoomKey(fromQuery);
    setChecking(true);
    (async () => {
      try {
        await probeRoomStreamAvailable(fromQuery);
        if (!cancelled) navigate(watchSearch(fromQuery), { replace: true });
      } catch (err) {
        if (!cancelled) setStreamError(streamCheckErrorMessage(err));
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [searchParams, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const key = roomKey.trim();
    if (!key || checking) return;
    setStreamError('');
    setChecking(true);
    try {
      await probeRoomStreamAvailable(key);
      navigate(watchSearch(key));
    } catch (err) {
      setStreamError(streamCheckErrorMessage(err));
    } finally {
      setChecking(false);
    }
  };

  return (
    <main className="box-border flex flex-1 flex-col items-center justify-center px-5 pb-12 pt-8">
      <h1 className="mb-3 text-[clamp(1.75rem,6vw,2.75rem)] font-medium tracking-[-0.06em] text-[var(--text-h)] [font-family:var(--heading)]">
        Deepstrim Live
      </h1>
      <form className="flex w-full max-w-sm flex-col gap-2.5 text-left" onSubmit={handleSubmit}>
        <div className="flex min-w-0 items-stretch gap-2.5">
          <input
            id="room-key"
            name="room"
            type="text"
            className="box-border min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-[var(--text-h)] outline-none [font:inherit] focus:border-[var(--accent-border)] focus:shadow-[0_0_0_3px_var(--accent-bg)]"
            value={roomKey}
            onChange={(e) => setRoomKey(e.target.value)}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="Enter stream key here"
          />
          <button
            type="submit"
            className="shrink-0 cursor-pointer rounded-lg border border-[var(--accent-border)] bg-[var(--accent-bg)] px-4 py-1.5 font-semibold text-[var(--accent)] [font:inherit] hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-45"
            disabled={!roomKey.trim() || checking}
          >
            {checking ? 'Checking…' : 'Enter'}
          </button>
        </div>
        {streamError ? (
          <p className="m-0 text-sm leading-snug text-red-600 dark:text-red-400" role="alert">
            {streamError}
          </p>
        ) : null}
      </form>
    </main>
  );
}
