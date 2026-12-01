import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

const slides = [
  {
    id: 'fast',
    kicker: 'SP FAST ENTERPRISE',
    title: 'See what is happening across your network.',
    text: 'Monitor network performance, identify service issues and get the visibility your IT team needs.',
    image: '/images/product-ui-1.jpg',
    alt: 'StackPrime software interface',
    action: 'Explore our products',
    href: '/#plans-heading',
  },
  {
    id: 'vas',
    kicker: 'SP VAS PREMIUM',
    title: 'Make vulnerability assessment part of your routine.',
    text: 'Assess your systems, track security findings and maintain a clearer picture of your security posture.',
    image: '/images/cybersecurity-1.jpg',
    alt: 'Cybersecurity assessment workspace',
    action: 'Create an account',
    href: '/signup',
  },
  {
    id: 'platform',
    kicker: 'ONE CONNECTED PLATFORM',
    title: 'Your products, people and devices in one place.',
    text: 'Bring your IT operations together with team access, device management and centralised billing.',
    image: '/images/product-ui-2.jpg',
    alt: 'StackPrime platform product interface',
    action: 'View available plans',
    href: '/#plans-heading',
  },
  {
    id: 'services',
    kicker: 'STACKPRIME CONSULTING',
    title: 'Technology expertise beyond the software.',
    text: 'From cloud and DevOps to cybersecurity, networking and professional training, we help organisations build with confidence.',
    image: '/images/cloud-computing.jpg',
    alt: 'Cloud computing infrastructure',
    action: 'Explore our services',
    href: 'https://stackprimeconsulting.com.ng/services',
  },
] as const;

const INTERVAL_MS = 7000;

export function HomepagePromo() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % slides.length);
    }, INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [paused]);

  const slide = slides[index]!;

  function move(direction: number) {
    setIndex((current) => (current + direction + slides.length) % slides.length);
  }

  return (
    <section
      className="home-promo"
      aria-label="StackPrime products and services"
      aria-roledescription="carousel"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="home-promo-image">
        <img src={slide.image} alt={slide.alt} key={slide.image} />
      </div>

      <div className="home-promo-content" key={slide.id}>
        <p className="home-promo-kicker">{slide.kicker}</p>
        <h2>{slide.title}</h2>
        <p className="home-promo-text">{slide.text}</p>
        {slide.href.startsWith('https://') ? (
          <a className="home-promo-cta" href={slide.href} target="_blank" rel="noopener">
            {slide.action}
          </a>
        ) : (
          <Link className="home-promo-cta" to={slide.href}>
            {slide.action}
          </Link>
        )}

        <div className="home-promo-controls">
          <button type="button" onClick={() => move(-1)} aria-label="Previous promotion">
            &#8592;
          </button>
          <div className="home-promo-dots" aria-label="Choose promotion">
            {slides.map((item, i) => (
              <button
                key={item.id}
                type="button"
                aria-label={`Show promotion ${i + 1}`}
                aria-current={i === index ? 'true' : undefined}
                onClick={() => setIndex(i)}
              />
            ))}
          </div>
          <button type="button" onClick={() => move(1)} aria-label="Next promotion">
            &#8594;
          </button>
        </div>
      </div>
    </section>
  );
}