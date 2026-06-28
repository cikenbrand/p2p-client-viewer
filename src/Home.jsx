import { useEffect, useState } from 'react';
import { createSearchParams, useNavigate, useSearchParams } from 'react-router-dom';

function watchSearch(room) {
  return { pathname: '/watch/', search: `?${createSearchParams({ room }).toString()}` };
}

export default function Home() {
  const [roomKey, setRoomKey] = useState('');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  useEffect(() => {
    const fromQuery = searchParams.get('room')?.trim();
    if (!fromQuery) return;
    setRoomKey(fromQuery);
    navigate(watchSearch(fromQuery), { replace: true });
  }, [searchParams, navigate]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const key = roomKey.trim();
    if (!key) return;
    navigate(watchSearch(key));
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
            disabled={!roomKey.trim()}
          >
            Enter
          </button>
        </div>
      </form>
    </main>
  );
}
