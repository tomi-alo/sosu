// Covers for the songs of her own library, asked for as their rows appear.
import { useEffect, useRef, useState } from 'react';
import type { AppleLibrary } from './modules/apple-player';

const GATHER_MS = 50; // rows appear one by one, and one question for them all is cheaper

export function useSongCovers(library: AppleLibrary | null | undefined) {
  const [covers, setCovers] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>());
  const next = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  function want(id: string) {
    if (!library?.songCovers || asked.current.has(id)) return;
    asked.current.add(id);
    next.current.push(id);
    timer.current ??= setTimeout(() => {
      timer.current = null;
      const ids = next.current.splice(0);
      library.songCovers!(ids).then((found) => setCovers((all) => ({ ...all, ...found })), () => {}); // the notes stay
    }, GATHER_MS);
  }
  return { covers, want };
}
