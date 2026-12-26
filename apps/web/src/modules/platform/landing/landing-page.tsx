import { useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import { Check, ChevronDown, Cpu, Minus } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { useAuthStore } from '@/stores/auth-store'
import { LanguageSwitch } from '@/components/language-switch'
import { VendorIcon } from '@/modules/gateway/components/VendorIcon'
import { LANDING_COPY } from './landing-copy'
import {
  CLOSING_AVATARS,
  ECOSYSTEM_VENDORS,
  LANDING_BRAND_MARK,
  PILLAR_ASSETS,
} from './landing-data'
import { LandingHero } from './landing-hero'
import './landing-tokens.css'
import './landing.css'

export function LandingPage() {
  const { locale } = useI18n()
  const isAuthenticated = useAuthStore((s) => Boolean(s.accessToken))
  const copy = LANDING_COPY[locale]

  const faqJsonLd = useMemo(
    () =>
      JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: copy.faq.items.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.answer,
          },
        })),
      }),
    [copy.faq.items],
  )

  return (
    <div className='lp-root' data-locale={locale}>
      <a href='#main-content' className='lp-skip-link'>
        {copy.skipToMain}
      </a>

      <header className='lp-header'>
        <div className='lp-container lp-header-inner'>
          <a href='#top' className='lp-brand' aria-label='Synapse'>
            <img
              src={LANDING_BRAND_MARK.src}
              srcSet={`${LANDING_BRAND_MARK.src} 1x, ${LANDING_BRAND_MARK.src} 2x`}
              width={LANDING_BRAND_MARK.width}
              height={LANDING_BRAND_MARK.height}
              alt='Synapse'
              loading='eager'
              fetchPriority='high'
              className='lp-brand-mark'
            />
            <span>Synapse</span>
          </a>

          <nav className='lp-nav' aria-label={copy.header.navAriaLabel}>
            {copy.header.links.map((item) => (
              <a key={item.href} href={item.href} className='lp-nav-link'>
                {item.label}
              </a>
            ))}
          </nav>

          <div className='lp-header-actions'>
            <LanguageSwitch className='lp-lang-switch' />
            <Link
              to={isAuthenticated ? '/dashboard' : '/auth/login'}
              className='lp-nav-signin'
            >
              {isAuthenticated ? copy.header.openDashboard : copy.header.signIn}
            </Link>
            <Link
              to={isAuthenticated ? '/dashboard' : '/auth/register'}
              className='cta btn lp-btn-primary lp-btn-sm lp-header-cta-desktop'
            >
              {isAuthenticated ? copy.header.openDashboard : copy.cta.primary}
            </Link>
          </div>
        </div>
      </header>

      <main id='main-content'>
        <LandingHero copy={copy} isAuthenticated={isAuthenticated} />

        <section
          id='capabilities'
          className='lp-section'
          aria-labelledby='lp-pillars-title'
        >
          <div className='lp-container'>
            <div className='lp-section-head'>
              <h2 id='lp-pillars-title' className='lp-h2'>
                {copy.pillars.sectionTitle}
              </h2>
              <p className='lp-section-desc'>{copy.pillars.sectionDesc}</p>
            </div>

            <div className='lp-pillars'>
              {copy.pillars.items.map((pillar, index) => {
                const asset = PILLAR_ASSETS[index]
                const isReverse = index === 1
                return (
                  <article
                    key={pillar.id}
                    id={pillar.id}
                    className={
                      isReverse
                        ? 'lp-pillar-row lp-pillar-row-reverse'
                        : 'lp-pillar-row'
                    }
                  >
                    <div className='lp-pillar-copy'>
                      <h3 className='lp-h3'>{pillar.title}</h3>
                      <p className='lp-pillar-desc'>{pillar.description}</p>
                      <ul className='lp-pillar-points'>
                        {pillar.points.map((point) => (
                          <li key={point} className='lp-pillar-point'>
                            <Check aria-hidden='true' />
                            <span>{point}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <figure className='lp-pillar-media'>
                      <img
                        src={asset.src}
                        srcSet={`${asset.src} 1x`}
                        width={asset.width}
                        height={asset.height}
                        alt={pillar.imageAlt}
                        loading='lazy'
                        className='lp-pillar-img'
                      />
                    </figure>
                  </article>
                )
              })}
            </div>

            <div className='lp-mid-cta'>
              <p className='lp-mid-cta-copy'>{copy.pillars.midCtaText}</p>
              <Link to='/auth/register' className='cta btn lp-btn-primary'>
                {copy.cta.primary}
              </Link>
            </div>
          </div>
        </section>

        <section
          id='ecosystem'
          className='lp-section lp-section-muted'
          aria-labelledby='lp-ecosystem-title'
        >
          <div className='lp-container'>
            <div className='lp-section-head'>
              <h2 id='lp-ecosystem-title' className='lp-h2'>
                {copy.ecosystem.sectionTitle}
              </h2>
              <p className='lp-section-desc'>{copy.ecosystem.sectionDesc}</p>
            </div>

            <div className='lp-eco-grid'>
              {ECOSYSTEM_VENDORS.map((vendor) => (
                <div key={vendor.id} className='lp-eco-cell'>
                  {vendor.icon ? (
                    <VendorIcon
                      vendor={vendor.id}
                      size={18}
                      className='lp-vendor-svg'
                    />
                  ) : (
                    <span className='lp-vendor-fallback' aria-hidden='true'>
                      <Cpu size={15} />
                    </span>
                  )}
                  <span className='lp-eco-name'>
                    {locale === 'zh-CN' ? vendor.labelZh : vendor.label}
                  </span>
                </div>
              ))}
            </div>

            <p className='lp-eco-note'>{copy.ecosystem.note}</p>
          </div>
        </section>

        <section
          id='matrix'
          className='lp-section'
          aria-labelledby='lp-matrix-title'
        >
          <div className='lp-container'>
            <div className='lp-section-head'>
              <h2 id='lp-matrix-title' className='lp-h2'>
                {copy.matrix.sectionTitle}
              </h2>
              <p className='lp-section-desc'>{copy.matrix.sectionDesc}</p>
            </div>

            <div className='lp-table-wrap'>
              <table className='lp-matrix'>
                <thead>
                  <tr>
                    <th scope='col'>{copy.matrix.columns[0]}</th>
                    <th scope='col'>{copy.matrix.columns[1]}</th>
                    <th scope='col'>{copy.matrix.columns[2]}</th>
                    <th scope='col' className='lp-col-synapse'>
                      {copy.matrix.columns[3]}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {copy.matrix.rows.map((row) => (
                    <tr key={row.dimension}>
                      <th scope='row'>{row.dimension}</th>
                      <td>
                        <span className='lp-cell-inline'>
                          <Minus aria-hidden='true' />
                          <span>{row.genericChat}</span>
                        </span>
                      </td>
                      <td>
                        <span className='lp-cell-inline'>
                          <Minus aria-hidden='true' />
                          <span>{row.lowCodeBot}</span>
                        </span>
                      </td>
                      <td className='lp-col-synapse'>
                        <span className='lp-cell-inline'>
                          <Check aria-hidden='true' />
                          <span>{row.synapse}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section
          id='workflow'
          className='lp-section lp-section-muted'
          aria-labelledby='lp-workflow-title'
        >
          <div className='lp-container'>
            <div className='lp-section-head'>
              <h2 id='lp-workflow-title' className='lp-h2'>
                {copy.workflow.sectionTitle}
              </h2>
              <p className='lp-section-desc'>{copy.workflow.sectionDesc}</p>
            </div>

            <ol className='lp-workflow-grid'>
              {copy.workflow.steps.map((step, index) => (
                <li key={step.title} className='lp-workflow-step'>
                  <span className='lp-step-num' aria-hidden='true'>
                    {index + 1}
                  </span>
                  <h3 className='lp-step-title'>{step.title}</h3>
                  <p className='lp-step-desc'>{step.description}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section
          id='faq'
          className='lp-section'
          aria-labelledby='lp-faq-title'
        >
          <div className='lp-container'>
            <div className='lp-section-head'>
              <h2 id='lp-faq-title' className='lp-h2'>
                {copy.faq.sectionTitle}
              </h2>
              <p className='lp-section-desc'>{copy.faq.sectionDesc}</p>
            </div>

            <div className='lp-faq-list'>
              {copy.faq.items.map((item) => (
                <details key={item.question} className='lp-faq-item'>
                  <summary className='lp-faq-summary'>
                    <span>{item.question}</span>
                    <ChevronDown className='lp-faq-icon' aria-hidden='true' />
                  </summary>
                  <p className='lp-faq-answer'>{item.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section
          className='lp-closing'
          aria-labelledby='lp-closing-title'
        >
          <div className='lp-container'>
            <div className='lp-closing-inner'>
              <div className='lp-avatar-row'>
                {CLOSING_AVATARS.map((avatar) => (
                  <div key={avatar.id} className='lp-avatar-item'>
                    <img
                      src={avatar.src}
                      srcSet={`${avatar.src} 1x`}
                      width={avatar.width}
                      height={avatar.height}
                      alt={locale === 'zh-CN' ? avatar.altZh : avatar.altEn}
                      loading='lazy'
                    />
                  </div>
                ))}
              </div>

              <h2 id='lp-closing-title' className='lp-closing-h2'>
                {copy.closing.title}
              </h2>
              <p className='lp-closing-desc'>{copy.closing.description}</p>

              <div className='lp-closing-actions'>
                <Link to='/auth/register' className='cta btn lp-btn-inverted'>
                  {copy.cta.primary}
                </Link>
                <Link to='/auth/login' className='lp-closing-secondary'>
                  {copy.closing.secondarySignIn}
                </Link>
              </div>

              <p className='lp-closing-note'>{copy.closing.riskNote}</p>
            </div>
          </div>
        </section>
      </main>

      <footer className='lp-footer'>
        <div className='lp-container'>
          <div className='lp-footer-top'>
            <a href='#top' className='lp-brand' aria-label='Synapse'>
              <img
                src={LANDING_BRAND_MARK.src}
                srcSet={`${LANDING_BRAND_MARK.src} 1x, ${LANDING_BRAND_MARK.src} 2x`}
                width={LANDING_BRAND_MARK.width}
                height={LANDING_BRAND_MARK.height}
                alt='Synapse'
                loading='lazy'
                className='lp-brand-mark'
              />
              <span>Synapse</span>
            </a>

            <ul className='lp-footer-links'>
              {copy.footer.links.map((link) => (
                <li key={link.href}>
                  {link.href === '/auth/register' ||
                  link.href === '/auth/login' ? (
                    <Link to={link.href}>{link.label}</Link>
                  ) : (
                    <a href={link.href}>{link.label}</a>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div className='lp-footer-bottom'>
            <p className='lp-footer-trust'>{copy.footer.securityNote}</p>
            <div className='lp-footer-meta'>
              <a href='mailto:support@synapse.local' className='lp-footer-contact'>{copy.footer.contactLabel}</a>
              <span>{copy.footer.copyright}</span>
            </div>
          </div>
        </div>
      </footer>

      <script
        type='application/ld+json'
        dangerouslySetInnerHTML={{ __html: faqJsonLd }}
      />
    </div>
  )
}
