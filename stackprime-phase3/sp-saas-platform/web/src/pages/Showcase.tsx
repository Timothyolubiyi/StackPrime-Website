import { useCallback, useEffect, useState } from 'react';
import { SLIDES, SYSTEMS } from '../marketing';

const INTERVAL_MS = 8000;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return reduced;
}

/** The sliding panel behind the sign-in form: what the products do, what they run on, and what else we offer. */
export function Showcase() {
  const reduced = usePrefersReducedMotion();
  const [index, setIndex] = useState(0);
  const [dir, setDir] = useState<'next' | 'prev'>('next');
  const [hold, setHold] = useState(false); // pointer or keyboard focus is inside
  const autoplay = !reduced && !hold;

  const go = useCallback((to: number) => {
    setIndex((cur) => {
      const next = (to + SLIDES.length) % SLIDES.length;
      setDir(next === cur ? 'next' : to > cur || (cur === SLIDES.length - 1 && next === 0) ? 'next' : 'prev');
      return next;
    });
  }, []);

  // Advance every few seconds. Re-armed after every change, so a manual click gets a full interval.
  useEffect(() => {
    if (!autoplay) return;
    const id = window.setTimeout(() => go(index + 1), INTERVAL_MS);
    return () => window.clearTimeout(id);
  }, [autoplay, index, go]);

  const slide = SLIDES[index]!;
  return (
    <aside
      className="showcase"
      role="region"
      aria-roledescription="carousel"
      aria-label="StackPrime products and services"
      onMouseEnter={() => setHold(true)}
      onMouseLeave={() => setHold(false)}
      onFocus={() => setHold(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHold(false); }}
    >
      <div className="showcase-slide" key={slide.id} data-dir={dir} aria-live={autoplay ? 'off' : 'polite'}>
        <p className="showcase-kicker">{slide.kicker}</p>
        <h2>{slide.title}</h2>
        <p className="showcase-lede">{slide.lede}</p>

        {slide.benefits.length > 0 && (
          <ul className="showcase-benefits">
            {slide.benefits.map((b) => <li key={b}>{b}</li>)}
          </ul>
        )}

        {slide.systems && (
          <div className="showcase-systems">
            <span>Works on</span>
            <ul>{SYSTEMS.map((s) => <li key={s.name} title={s.detail}>{s.name}</li>)}</ul>
          </div>
        )}

        {slide.links && (
          <ul className="showcase-links">
            {slide.links.map((l) => (
              <li key={l.href}><a href={l.href} target="_blank" rel="noopener">{l.label}</a></li>
            ))}
          </ul>
        )}

        {slide.cta && <p><a className="showcase-cta" href={slide.cta.href} target="_blank" rel="noopener">{slide.cta.label}</a></p>}
      </div>


    </aside>
  );
}
