import { useState } from 'react'
import { ArrowUpRight, Check, Sparkle } from 'lucide-react'
import synapseMark from '@/assets/brand/synapse-mark.png'
import { useI18n } from '@/lib/i18n'
import { LanguageSwitch } from '@/components/language-switch'
import { ThemeSwitch } from '@/components/theme-switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import teammates from './assets/digital-teammates.webp'
import './sign-in.css'
import './auth-layout.css'

type InfoKey = 'help' | 'terms' | 'privacy'

/**
 * Original Synapse sign-in shell (restored from `main`): brand header, story
 * artwork on the left and the form panel on the right. Auth pages (login,
 * register, forgot/reset password) render their own Card into the panel.
 */
export function AuthLayout({ children }: { children: React.ReactNode }) {
  const { t } = useI18n()
  const [info, setInfo] = useState<InfoKey | null>(null)

  return (
    <div className='synapse-login'>
      <header className='login-header'>
        <a
          href='/auth/login'
          className='login-brand'
          aria-label={t('auth.shell.brandAria')}
        >
          <img className='login-brand-mark' src={synapseMark} alt='' />
          <span>{t('auth.shell.brand')}</span>
          <i aria-hidden='true' />
          <span className='login-brand-caption'>
            {t('auth.shell.brandCaption')}
          </span>
        </a>
        <div className='login-header-actions'>
          <LanguageSwitch className='h-11 w-11' />
          <ThemeSwitch />
          <button
            type='button'
            className='login-help-link'
            onClick={() => setInfo('help')}
          >
            {t('auth.shell.helpCenter')}
            <ArrowUpRight size={17} aria-hidden='true' />
          </button>
        </div>
      </header>
      <main id='content' className='login-main'>
        <section className='login-story' aria-labelledby='login-story-title'>
          <div className='login-story-copy'>
            <p className='login-eyebrow'>{t('auth.shell.eyebrow')}</p>
            <h1 id='login-story-title'>
              {t('auth.shell.headline1')}
              <br />
              {t('auth.shell.headline2')}
            </h1>
            <p className='login-story-description'>
              {t('auth.shell.description')}
            </p>
          </div>
          <div className='login-artwork' aria-hidden='true'>
            <div className='login-orbit' />
            <div className='login-orbit-satellite'>
              <i />
            </div>
            <span className='login-cross login-cross-one'>＋</span>
            <span className='login-cross login-cross-two'>＋</span>
            <img
              className='login-teammates'
              src={teammates}
              width='1536'
              height='1024'
              alt=''
              fetchPriority='high'
            />
            <div className='login-particles'>
              {Array.from({ length: 8 }, (_, index) => (
                <i key={index} />
              ))}
            </div>
            <div className='login-agent-card'>
              <span>{t('auth.shell.agentCard')}</span>
              <small>
                <i />
                {t('auth.shell.online')}
              </small>
            </div>
            <div className='login-chart-card'>
              <span />
              <span />
              <span />
              <span />
            </div>
            <p className='login-art-note login-art-note-left'>
              {t('auth.shell.noteLeft1')}
              <br />
              {t('auth.shell.noteLeft2')}
              <br />
              {t('auth.shell.noteLeft3')}
              <span>—</span>
            </p>
            <div className='login-workflow-card'>
              <i />
              <i />
              <i />
              <span />
            </div>
            <p className='login-art-note login-art-note-right'>
              {t('auth.shell.noteRight1')}
              <br />
              {t('auth.shell.noteRight2')}
              <br />
              {t('auth.shell.noteRight3')}
              <span>—</span>
            </p>
            <div className='login-task-card'>
              <span>
                <Check />
                {t('auth.shell.task1')}
              </span>
              <span>
                <Check />
                {t('auth.shell.task2')}
              </span>
              <span>
                <Check />
                {t('auth.shell.task3')}
              </span>
            </div>
          </div>
          <p className='login-story-footer'>
            <Sparkle size={22} fill='currentColor' aria-hidden='true' />
            {t('auth.shell.storyFooter')}
          </p>
        </section>
        <section className='login-panel'>
          {children}
          <p className='login-legal'>
            {t('auth.shell.legalPrefix')}
            <button type='button' onClick={() => setInfo('terms')}>
              {t('auth.shell.terms')}
            </button>
            {t('auth.shell.and')}
            <button type='button' onClick={() => setInfo('privacy')}>
              {t('auth.shell.privacy')}
            </button>
          </p>
        </section>
      </main>
      <footer className='login-page-footer'>
        {t('auth.shell.footer')}
        <span>Synapse</span>
      </footer>
      <Dialog
        open={info !== null}
        onOpenChange={(open) => !open && setInfo(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{info && t(`auth.shell.${info}Title`)}</DialogTitle>
            <DialogDescription>
              {info && t(`auth.shell.${info}Desc`)}
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    </div>
  )
}
