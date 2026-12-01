import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api';
import { HomepagePromo } from './HomepagePromo';
import { useAuth } from '../auth';
import { PLATFORM_LABEL, money, per } from '../format';
import { BENEFITS, MARKETING_URL, MORE, SERVICES, SYSTEMS, site } from '../marketing';
import type { Plan, Product } from '../types';
import { Button, Empty, Loaded, Notice, Page, useAction, useLoad } from '../ui';

export function Products() {
  const { status } = useAuth();
  const visitor = status === 'out';
  const catalog = useLoad(() => api<{ products: Product[] }>('/v1/catalog', { auth: false }), []);
  return (
    <div className={visitor ? "page public-home" : "page"}>
      {visitor && <HomepagePromo />}
      {visitor ? (
        <Hero />
      ) : (
        <header className="page-head">
          <div>
            <h1>Products</h1>

          </div>
        </header>
      )}
      {visitor && <Benefits />}

      <section className={visitor ? "page home-section home-pricing" : "page"} aria-labelledby="plans-heading">
        <h2 id="plans-heading">{visitor ? 'Plans and pricing' : 'Choose a plan'}</h2>
        <Loaded state={catalog}>
          {(d) =>
            d.products.length === 0 ? (
              <Empty title="No products are available yet">Check back soon, or email support@stackprimeconsulting.com.ng.</Empty>
            ) : (
              <div className="stack">
                {d.products.map((p) => (
                  <ProductSheet key={p.slug} product={p} />
                ))}
              </div>
            )
          }
        </Loaded>
      </section>

      <Systems />
      <MoreFromStackPrime />
    </div>
  );
}

function Hero() {
  return (
    <header className="hero home-hero">
      <h1>Software for IT and security teams, from StackPrime Consulting</h1>
      <p className="hero-lede">
        Monitor network performance, assess vulnerabilities, and manage your team&rsquo;s computers from one place. Pay in naira or dollars, and
        start as soon as your payment is confirmed.
      </p>
      <div className="row">
        <Link className="btn btn-primary" to="/signup">Create an account</Link>
        <Link className="btn btn-quiet" to="/login">Sign in</Link>
        <a className="btn btn-quiet" href={site('/saas-products')} target="_blank" rel="noopener">About the products</a>
      </div>
    </header>
  );
}

function Benefits() {
  return (
    <section className="home-section home-benefits" aria-labelledby="benefits-heading">
      <div className="home-section-inner">
        <h2 id="benefits-heading">What you get</h2>
      <div className="benefits">
        {BENEFITS.map((b) => (
          <div key={b.title}>
            <h3>{b.title}</h3>
            <p>{b.text}</p>
          </div>
        ))}
      </div>
      </div>
    </section>
  );
}

function Systems() {
  return (
    <section className="home-section home-systems" aria-labelledby="systems-heading">
      <div className="home-section-inner">
        <h2 id="systems-heading">Works where your infrastructure runs</h2>
      <ul className="systems">
        {SYSTEMS.map((s) => (
          <li key={s.name}>
            <strong>{s.name}</strong>
            <span>{s.detail}</span>
          </li>
        ))}
      </ul>
        <p className="small muted">Phones and tablets: an Android and iOS companion app is planned.</p>
      </div>
    </section>
  );
}

function MoreFromStackPrime() {
  const items = [...SERVICES, ...MORE];
  return (
    <section className="home-section home-more" aria-labelledby="more-heading">
      <div className="home-section-inner">
        <h2 id="more-heading">More from StackPrime Consulting</h2>
      <p className="muted">The software here is one part of what our team does. These services are delivered by people, and are described on our main website.</p>
      <ul className="services">
        {items.map((s) => (
          <li key={s.path}>
            <a href={site(s.path)} target="_blank" rel="noopener">
              <strong>{s.name}</strong>
              <span>{s.blurb}</span>
            </a>
          </li>
        ))}
      </ul>
      <div className="row">
        <a className="btn btn-primary" href={site('/services')} target="_blank" rel="noopener">Explore all services</a>
        <a className="btn btn-quiet" href={MARKETING_URL} target="_blank" rel="noopener">Visit stackprimeconsulting.com.ng</a>
      </div>
      </div>
    </section>
  );
}

function ProductSheet({ product }: { product: Product }) {
  const { status, can } = useAuth();
  const nav = useNavigate();
  const currencies = [...new Set(product.plans.flatMap((p) => p.prices.map((x) => x.currency)))];
  const [currency, setCurrency] = useState(currencies.includes('NGN') ? 'NGN' : (currencies[0] ?? ''));
  const priceIn = (p: Plan) => p.prices.find((x) => x.currency === currency);
  const [planCode, setPlanCode] = useState(() => (product.plans.find((p) => p.prices.some((x) => x.purchasable)) ?? product.plans[0])?.code ?? '');
  const plan = product.plans.find((p) => p.code === planCode);
  const price = plan ? priceIn(plan) : undefined;
  const { busy, error, run } = useAction();

  async function buy() {
    if (status !== 'in') {
      nav('/login?next=%2F');
      return;
    }
    if (!plan) return;
    const r = await run(() =>
      api<{ authorizationUrl: string }>('/v1/billing/checkout', { method: 'POST', body: { productSlug: product.slug, planCode: plan.code, currency } }),
    );
    // Only follow a secure link, to the payment page the server created.
    if (r && /^https:\/\//.test(r.authorizationUrl)) window.location.assign(r.authorizationUrl);
  }

  const platforms = product.latestVersion ? [...new Set(product.latestVersion.platforms.map((p) => PLATFORM_LABEL[p.platform] ?? p.platform))] : [];

  return (
    <article className="product">
      <div>
        <h2>{product.name}</h2>
        {product.tagline && <p className="tagline">{product.tagline}</p>}
        <p>{product.description}</p>
        {product.launchUrl && <p><a href={product.launchUrl} rel="noopener">Try the free version</a></p>}
        {platforms.length > 0 && <p className="small muted">Agents for {platforms.join(', ')}.</p>}
        <ul className="features">
          {product.features.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      </div>

      <div className="stack">
        {product.plans.length === 0 ? (
          <Empty title="Plans are coming soon" />
        ) : (
          <>
            {currencies.length > 1 && (
              <div className="currency" role="group" aria-label="Currency">
                {currencies.map((c) => (
                  <button key={c} type="button" aria-pressed={c === currency} onClick={() => setCurrency(c)}>
                    {c}
                  </button>
                ))}
              </div>
            )}
            <div className="plans" role="radiogroup" aria-label={`${product.name} plans`}>
              {product.plans.map((p) => {
                const pr = priceIn(p);
                return (
                  <label key={p.code} className="plan" data-selected={p.code === planCode}>
                    <input type="radio" name={`plan-${product.slug}`} checked={p.code === planCode} onChange={() => setPlanCode(p.code)} />
                    <span>
                      <strong>{p.name}</strong>
                      <span className="small muted" style={{ display: 'block' }}>
                        {p.endpointLimit ? `Up to ${p.endpointLimit} devices` : 'Billed ' + per(p.interval)}
                      </span>
                    </span>
                    <span className="plan-price">
                      {pr ? money(pr.amountMinor, pr.currency) : 'On request'}
                      {pr && <small>{per(p.interval)}</small>}
                    </span>
                  </label>
                );
              })}
            </div>

            {error && <Notice kind="bad">{error}</Notice>}
            {price?.purchasable ? (
              status === 'in' && !can('billing:manage') ? (
                <Notice>Ask your organisation&rsquo;s owner or billing admin to buy this plan.</Notice>
              ) : (
                <Button onClick={buy} busy={busy} small>
                  {status === 'in' ? `Pay ${money(price.amountMinor, price.currency)}` : 'Sign in to buy'}
                </Button>
              )
            ) : (
              <Notice>
                This plan cannot be paid for online yet.{' '}
                {status === 'in' ? <>Request an invoice under <Link to="/billing#invoices">Billing</Link>, or </> : 'Email '}
                <a href="mailto:support@stackprimeconsulting.com.ng">support@stackprimeconsulting.com.ng</a>.
              </Notice>
            )}
          </>
        )}
      </div>
    </article>
  );
}
