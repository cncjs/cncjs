const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

/** `m:ss`, or `h:mm:ss` from one hour on. Unknown or negative input is a placeholder, never 0:00. */
export const formatDuration = (ms: number | null | undefined): string => {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return '--:--';
  }
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
};
