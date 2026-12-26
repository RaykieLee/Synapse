import { type KeyboardEvent, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowDown, ArrowRight, Check, ChevronDown } from 'lucide-react'
import engineering from './assets/hero-engineering.webp'
import legal from './assets/hero-legal.webp'
import operations from './assets/hero-operations.webp'
import type { LandingCopy } from './landing-copy'
import './landing-hero.css'

const portraits = [
  { id: 'legal', src: legal, width: 586, height: 698 },
  { id: 'engineering', src: engineering, width: 655, height: 682 },
  { id: 'operations', src: operations, width: 616, height: 672 },
] as const

const portraitOrder = [1, 0, 2] as const

const trails = [
  {
    path: 'M17 325 C24 110 241 -32 527 105',
    x: 527,
    y: 105,
    icon: 'M-9 -13 H4 L10 -7 V12 H-9 Z M4 -13 V-7 H10 M-5 1 L-1 5 L5 -1',
  },
  {
    path: 'M17 325 C8 154 86 38 276 72',
    x: 276,
    y: 72,
    icon: 'M-12 -9 H12 V9 H-12 Z M-8 -2 L-4 2 L-8 6 M1 5 H8',
  },
  {
    path: 'M17 325 C27 70 308 -25 449 82',
    x: 449,
    y: 82,
    icon: 'M-12 -11 V11 H12 M-6 6 V2 M0 6 V-2 M6 6 V-8 M5 -8 H9 V-4',
  },
] as const

export function LandingHero({
  copy,
  isAuthenticated,
}: {
  copy: LandingCopy
  isAuthenticated: boolean
}) {
  const [activeIndex, setActiveIndex] = useState(0)
  const [hasSwitched, setHasSwitched] = useState(false)
  const { hero } = copy
  const scenario = hero.scenarios[activeIndex]
  const trail = trails[activeIndex]

  function selectRole(index: number) {
    if (index === activeIndex) return
    setHasSwitched(true)
    setActiveIndex(index)
  }

  function handleRoleKey(
    event: KeyboardEvent<HTMLButtonElement>,
    position: number
  ) {
    const last = portraitOrder.length - 1
    let next: number
    switch (event.key) {
      case 'ArrowRight':
        next = (position + 1) % portraitOrder.length
        break
      case 'ArrowLeft':
        next = (position + last) % portraitOrder.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = last
        break
      default:
        return
    }
    event.preventDefault()
    selectRole(portraitOrder[next])
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
  }

  return (
    <section id='top' className='lp-hero' aria-labelledby='lp-hero-title'>
      <div className='lp-container lp-hero-grid'>
        <div className='lp-hero-copy'>
          <h1 id='lp-hero-title' className='lp-h1'>
            {hero.title.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </h1>
          <p className='lp-subheadline'>{hero.subheadline}</p>
          <div className='lp-hero-actions'>
            <Link
              to={isAuthenticated ? '/dashboard' : '/auth/register'}
              className='cta btn lp-btn-primary'
            >
              {isAuthenticated ? copy.header.openDashboard : copy.cta.primary}
              <ArrowRight size={17} aria-hidden='true' />
            </Link>
            <a href='#workflow' className='lp-hero-secondary'>
              {hero.secondaryAnchor}
              <ArrowDown size={15} aria-hidden='true' />
            </a>
          </div>
        </div>

        <div className='lp-hero-demo'>
          <div
            className='lp-portrait-stage'
            data-role={portraits[activeIndex].id}
          >
            <svg
              className='lp-task-trails'
              viewBox='0 0 760 500'
              preserveAspectRatio='none'
              aria-hidden='true'
            >
              <path
                className='lp-task-guide'
                d='M16 330 C21 57 405 -32 651 94 C710 129 745 190 751 273'
              />
              <path
                className='lp-task-guide'
                d='M63 169 l9 -5 m-7 -2 l5 10 M697 149 l10 3 m-3 -7 l-3 10'
              />
              <rect
                x='13'
                y='321'
                width='8'
                height='8'
                rx='1'
                fill='currentColor'
              />
              <g
                key={activeIndex}
                className='lp-task-handoff'
                data-switched={hasSwitched}
              >
                <path className='lp-task-trace' d={trail.path} pathLength='1' />
                <g
                  className='lp-task-packets'
                  style={{ offsetPath: `path("${trail.path}")` }}
                >
                  <rect
                    className='lp-task-packet-tail'
                    x='-25'
                    y='-4'
                    width='5'
                    height='5'
                    rx='1'
                    opacity='0.55'
                  />
                  <rect
                    className='lp-task-packet-tail'
                    x='-34'
                    y='2'
                    width='4'
                    height='4'
                    rx='1'
                    opacity='0.3'
                  />
                  <path
                    className='lp-task-packet-paper'
                    d='M-13 -18 H4 L14 -8 V17 Q14 19 12 19 H-11 Q-13 19 -13 17 Z'
                  />
                  <path
                    className='lp-task-packet-fold'
                    d='M4 -18 V-8 H14 M-7 0 H7 M-7 7 H4'
                  />
                </g>
                <g transform={`translate(${trail.x} ${trail.y})`}>
                  <g className='lp-task-arrival'>
                    <rect
                      className='lp-task-stamp'
                      x='-27'
                      y='-22'
                      width='54'
                      height='44'
                      rx='8'
                    />
                    <path className='lp-task-symbol' d={trail.icon} />
                  </g>
                </g>
              </g>
            </svg>
            {portraitOrder.map((index) => {
              const portrait = portraits[index]
              const selected = activeIndex === index
              return (
                <button
                  key={portrait.id}
                  type='button'
                  className='lp-portrait'
                  data-portrait={portrait.id}
                  aria-label={hero.scenarios[index].personaName}
                  aria-pressed={selected}
                  tabIndex={-1}
                  onClick={() => selectRole(index)}
                >
                  <img
                    src={portrait.src}
                    width={portrait.width}
                    height={portrait.height}
                    alt=''
                    fetchPriority={index === 0 ? 'high' : 'auto'}
                    draggable={false}
                  />
                </button>
              )
            })}
          </div>

          <div
            className='lp-role-selector'
            role='group'
            aria-label={hero.roleGroupLabel}
          >
            {portraitOrder.map((index, position) => (
              <button
                key={portraits[index].id}
                type='button'
                className='lp-role-button'
                aria-pressed={activeIndex === index}
                onClick={() => selectRole(index)}
                onKeyDown={(event) => handleRoleKey(event, position)}
              >
                {hero.scenarios[index].tabLabel}
              </button>
            ))}
          </div>

          <div className='lp-example-and-details'>
            <div className='lp-example' role='status' aria-atomic='true'>
              <span className='lp-example-label'>{hero.exampleLabel}</span>
              <p className='lp-example-result'>
                <span
                  key={activeIndex}
                  className='lp-example-mark'
                  data-switched={hasSwitched}
                >
                  <Check size={13} strokeWidth={2.4} aria-hidden='true' />
                </span>
                {scenario.outcome}
              </p>
            </div>

            <details className='lp-demo-details'>
              <summary>
                {hero.detailLabel}
                <ChevronDown size={15} aria-hidden='true' />
              </summary>
              <div className='lp-showcase-body'>
                <div className='lp-persona-row'>
                  <div className='lp-persona-meta'>
                    <p className='lp-persona-name'>{scenario.personaName}</p>
                    <p className='lp-persona-workspace'>{scenario.workspace}</p>
                  </div>
                  <span className='lp-persona-status'>{scenario.status}</span>
                </div>
                <p className='lp-task-line'>
                  <span className='lp-task-label'>{scenario.taskLabel}</span>
                  {scenario.taskPrompt}
                </p>
                <ol className='lp-stage-list'>
                  {scenario.stages.map((stage, index) => (
                    <li key={stage.title} className='lp-stage-item'>
                      <div className='lp-stage-head'>
                        <span className='lp-stage-title'>
                          <span>{index + 1}.</span>
                          <span>{stage.title}</span>
                        </span>
                        <span className='lp-stage-tag'>{stage.tag}</span>
                      </div>
                      <p className='lp-stage-detail'>{stage.detail}</p>
                      {stage.tokens && (
                        <div className='lp-token-row'>
                          {stage.tokens.map((token) => (
                            <code key={token} className='lp-mono-token'>
                              {token}
                            </code>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
                <p className='lp-showcase-foot'>{hero.showcaseNote}</p>
              </div>
            </details>
          </div>
        </div>
      </div>
    </section>
  )
}
