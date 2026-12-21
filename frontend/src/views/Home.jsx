import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { effectiveRoutine, effectiveRoutineId, streakWeeks, lastBW, setsDoneActive } from '../lib/history.js'
import { fmtNum, fmtDate, todayISO, isoOf, weekKey, DAYS } from '../lib/format.js'
import { t, dateLocale, titleCase } from '../lib/i18n.js'
import { bwSheet, goalSheet, dayOverrideSheet, calendarSheet, startFlow, loadStarterPlan, bwDeltaColor } from '../sheets.jsx'
import LineChart from '../components/LineChart.jsx'
import Icon from '../components/Icon.jsx'
import { Button } from '../components/ui.jsx'
import { glyphOf } from '../lib/glyphs.js'
import { coachAvailable, hasConsent } from '../lib/coach.js'
import { useCoachStatus } from '../lib/coach-api.js'
import { DEMO } from '../lib/demo.js'
import { MOBILE } from '../lib/mobile.js'
import ProgressCards, { TodayHint } from '../components/Progress.jsx'

// A job in flight or a proposal waiting is the only reason the Coach interrupts Home. When it
// has nothing to say it renders nothing at all — and it only polls while Home is on screen.
function CoachCard({ nav }) {
  const S = useStore(s => s.S)
  const { job, pending } = useCoachStatus(hasConsent(S))
  if (!hasConsent(S) || (!job && !pending)) return null
  const ready = !!pending
  return <div className="card" style={ready ? { borderColor: 'var(--acc)' } : null}>
    <div className="today-row" onClick={() => nav(ready ? '/coach/proposal' : '/coach')}>
      <div className="row" style={{ gap: 9, minWidth: 0 }}>
        <span className="lrow-i" style={{ background: ready ? 'var(--acc)' : 'var(--orange)' }}><Icon name="sparkles" /></span>
        <div style={{ minWidth: 0 }}>
          <div className="lbl2">{t('Coach')}</div>
          <div className="ttl">{ready
            ? (pending.kind === 'create'
              ? t('Your plan is ready')
              : t(pending.changes?.length === 1 ? '{0} suggestion for you' : '{0} suggestions for you', pending.changes?.length || 0))
            : t('Reading your training…')}</div>
        </div>
      </div>
      {ready ? <span className="tag acc">{titleCase(t('Review'))}</span> : <Icon name="chevronRight" className="chev" />}
    </div>
  </div>
}

// Home = what to do now + a quick glance. Deep charts & history live in Stats.
export default function Home() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const [weekOffset, setWeekOffset] = useState(0)
  const coachOn = coachAvailable(config, user, { demo: DEMO, mobile: MOBILE })
  // First run: nothing planned, nothing logged, never answered the profile → ask it first.
  const fresh = !S.profile && !S.routines.length && !S.workouts.length && !S.active && !S.spinning?.active && !(S.spinning?.history || []).length
  useEffect(() => { if (fresh && !DEMO) nav('/welcome', { replace: true }) }, [fresh, nav])

  const today = new Date()
  const routine = effectiveRoutine(S, todayISO())
  const todayOvr = S.dayPlan[todayISO()] !== undefined
  const bw = lastBW(S)
  const prevBW = S.bodyweight.length > 1 ? S.bodyweight[S.bodyweight.length - 2] : null
  const delta = bw && prevBW ? bw.w - prevBW.w : null

  const monday = new Date(today); monday.setDate(today.getDate() - ((today.getDay() + 6) % 7) + weekOffset * 7)
  const doneDays = new Set(S.workouts.map(w => w.d))
  const strip = []
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday); d.setDate(monday.getDate() + i)
    const iso = isoOf(d)
    const eff = effectiveRoutineId(S, iso), ovr = S.dayPlan[iso] !== undefined, done = doneDays.has(iso)
    const dot = done ? ' done' : ovr && eff ? ' ovr' : eff ? ' plan' : ''
    strip.push(<div key={i} className={'wday' + (iso === todayISO() ? ' today' : '')} onClick={() => dayOverrideSheet(iso)}>
      <div className="lbl">{t(DAYS[d.getDay()])}</div><div className="num">{d.getDate()}</div><div className={'dot' + dot} /></div>)
  }
  const sunday = new Date(monday); sunday.setDate(monday.getDate() + 6)
  const wkLabel = weekOffset === 0 ? t('This week') : `${monday.getDate()} ${monday.toLocaleDateString(dateLocale(), { month: 'short' })} – ${sunday.getDate()} ${sunday.toLocaleDateString(dateLocale(), { month: 'short' })}`

  const wThisWeek = S.workouts.filter(w => weekKey(w.d) === weekKey(todayISO())).length
  const plannedPerWeek = Object.keys(S.week).filter(k => S.week[k]).length
  const bwPoints = S.bodyweight.slice(-30).map(b => ({ t: b.t || new Date(b.d).getTime(), y: b.w, d: b.d }))

  // today's session shown right under the week strip
  const spinActive = !!S.spinning?.active
  const onToday = () => {
    if (spinActive) { nav('/spinning'); return }
    if (S.active) { nav('/workout'); return }
    if (routine) { startFlow(routine.id); return }
    dayOverrideSheet(todayISO())
  }
  const focusTitle = spinActive ? 'Spinning Studio' : S.active?.name || routine?.name || t('Rest day')
  const focusSubtitle = spinActive ? 'Aula de spinning em andamento' : S.active ? t('Resume') : routine ? t('Your weekly routine') : t('This week')
  const focusIcon = spinActive ? 'bike' : S.active ? 'timer' : routine ? glyphOf(routine.emoji) : 'moon'

  return <div className="narrow">
    <div className="hdr">
      <div><h1>{user ? t('Hi {0}', user.name) : 'Levanta'}</h1><div className="sub">{today.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' })}</div></div>
      <button className="iconbtn" onClick={() => nav('/settings')} aria-label={t('Settings')}><Icon name="gear" /></button>
    </div>

    <section className="home-hero" aria-label={t('Today')}>
      <div className="home-hero-top">
        <span className="home-hero-eyebrow"><span className="home-hero-dot" /> LEVANTA</span>
        <span className="home-hero-submark">{t('This week')}</span>
      </div>
      <div className="home-hero-main">
        <div>
          <div className="home-hero-kicker">{t('Today')}</div>
          <h2>{focusTitle}</h2>
          <p className="home-hero-desc">{focusSubtitle}</p>
        </div>
        <div className="home-hero-emblem" aria-hidden="true"><Icon name={focusIcon} /></div>
      </div>
      <div className="home-hero-actions">
        <button type="button" className="home-hero-start" onClick={onToday}>
          <Icon name={S.active || spinActive ? 'play' : routine ? 'play' : 'calendar'} />
          {S.active || spinActive ? t('Resume') : routine ? t('Start') : t('Plan')}
        </button>
      </div>
      <div className="home-hero-stats">
        <div className="home-hero-stat"><strong>{wThisWeek}</strong><span>{t('this week')}</span></div>
        <div className="home-hero-stat"><strong>{plannedPerWeek}</strong><span>{t('Week schedule')}</span></div>
        <div className="home-hero-stat"><strong>{streakWeeks(S)}</strong><span>{t('{0} week streak', streakWeeks(S)).replace(String(streakWeeks(S)), '').trim()}</span></div>
      </div>
    </section>

    <div className="card home-week-card">
      <div className="row between" style={{ marginBottom: 8 }}>
        <button className="iconbtn" style={{ width: 30, height: 30, fontSize: 15 }} onClick={() => setWeekOffset(w => w - 1)} aria-label="Previous week"><Icon name="chevronLeft" /></button>
        <div className="small muted" style={{ fontWeight: 500 }}>{wkLabel}</div>
        <button className="iconbtn" style={{ width: 30, height: 30, fontSize: 15 }} onClick={() => setWeekOffset(w => w + 1)} aria-label="Next week"><Icon name="chevronRight" /></button>
      </div>
      <div className="week">{strip}</div>
      <div className="today-row" onClick={onToday}>
        <div className="row" style={{ gap: 9, minWidth: 0 }}>
          <span className="lrow-i" style={{ background: S.active ? 'var(--orange)' : routine ? 'var(--acc)' : 'var(--surface-3)' }}>
            <Icon name={S.active ? 'timer' : routine ? glyphOf(routine.emoji) : 'moon'} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="lbl2">{t('Today')}</div>
            <div className="ttl">{titleCase((S.active ? t('{0} — in progress', S.active.name) : routine ? routine.name : t('Rest day')) + (todayOvr && routine ? ' · ' + t('rescheduled') : ''))}</div>
          </div>
        </div>
        {S.active ? <span className="tag" style={{ color: 'var(--orange)', background: 'color-mix(in srgb,var(--orange) 16%,transparent)' }}>{titleCase(t('Resume'))}</span>
          : routine ? <span className="tag acc">{titleCase(t('Start'))}</span>
          : <Icon name="plus" className="chev" />}
      </div>
      <TodayHint />
    </div>

    {coachOn && <CoachCard nav={nav} />}

    {!S.profile?.done && (S.routines.length > 0 || S.workouts.length > 0) && (
      <div className="card tappable" style={{ cursor: 'pointer' }} onClick={() => nav('/welcome?edit=1')}>
        <div className="row" style={{ gap: 10 }}>
          <span className="lrow-i" style={{ background: 'var(--acc)' }}><Icon name="person" /></span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{t('Complete your profile')}</div>
            <div className="muted small">{t('Age, height and goal — so the app can show what each workout is doing for you.')}</div>
          </div>
          <Icon name="chevronRight" className="chev" />
        </div>
      </div>
    )}

    <ProgressCards />

    {user?.nutri && <button type="button" className="card tappable home-nutri-card" onClick={() => nav('/nutrition')} aria-label="Abrir diário alimentar">
      <span className="lrow-i"><Icon name="list" /></span>
      <span className="home-nutri-text">
        <span style={{ fontWeight: 600, display: 'block' }}>Alimentação</span>
        <span className="muted small">Calorias e macros de hoje, registrados pelo WhatsApp</span>
      </span>
      <Icon name="chevronRight" className="chev" />
    </button>}

    <button type="button" className="home-spin-feature" onClick={() => nav('/spinning')} aria-label="Abrir Spinning Studio">
      <span className="home-spin-icon"><Icon name="bike" /></span>
      <span className="home-spin-content">
        <span className="home-spin-eyebrow">SPINNING STUDIO</span>
        <span className="home-spin-title">Seu ritmo. Sua aula.</span>
        <span className="home-spin-detail">Roteiros guiados, IA e playlist externa do professor</span>
      </span>
      <Icon name="chevronRight" className="home-spin-arrow" />
    </button>

    {!S.routines.length && !S.active && (
      <div className="card">
        <div className="row" style={{ gap: 10, marginBottom: 6 }}>
          <span className="lrow-i"><Icon name="sparkles" /></span>
          <div className="big" style={{ fontSize: 22 }}>{t('Welcome!')}</div>
        </div>
        <div className="muted small" style={{ marginBottom: 12 }}>{t('Set up your weekly routine to get going — or load a ready-made Push / Pull / Legs plan.')}</div>
        <Button variant="primary" icon="sparkles" onClick={() => nav('/welcome')}>{t('Create my plan')}</Button>
        <div style={{ height: 8 }} />
        {coachOn && <>
          <Button icon="sparkles" onClick={() => nav(hasConsent(S) ? '/coach/intake' : '/coach')}>{t('Let the Coach build it')}</Button>
          <div style={{ height: 8 }} />
        </>}
        <Button onClick={loadStarterPlan}>{t('Load starter plan (PPL)')}</Button>
        <div style={{ height: 8 }} /><Button onClick={() => nav('/plan')}>{t('Build my own plan')}</Button>
      </div>
    )}

    <div className="card">
      <div className="row between" style={{ marginBottom: 6 }}>
        <h2 style={{ margin: 0 }}>{t('Body weight')}</h2>
        <div className="row" style={{ gap: 8 }}>
          <Button size="sm" icon="target" style={S.targetW ? { color: 'var(--yellow)' } : undefined} onClick={goalSheet}>{S.targetW ? fmtNum(S.targetW) : t('Goal')}</Button>
          <Button size="sm" icon="plus" onClick={() => bwSheet()}>{t('Log')}</Button>
        </div>
      </div>
      {bw ? <>
        <div className="row" style={{ gap: 8, alignItems: 'baseline' }}>
          <div className="big">{fmtNum(bw.w)} <span className="muted" style={{ fontSize: '1rem' }}>{S.unit}</span></div>
          {/* only when it actually moved — an unchanged weight used to read as "− 0" */}
          {!!delta && (
            <span className="small row" style={{ gap: 2, fontWeight: 500, color: bwDeltaColor(delta, bw.w) }}>
              <Icon name={delta > 0 ? 'arrowUp' : 'arrowDown'} style={{ fontSize: 12 }} />
              {fmtNum(Math.abs(delta))}
            </span>
          )}
          <span className="dim small" style={{ marginLeft: 'auto' }}>{fmtDate(bw.d, true)}</span>
        </div>
        {S.targetW && (
          <div className="small row" style={{ color: 'var(--yellow)', marginTop: 4, gap: 5 }}>
            <Icon name="target" style={{ fontSize: 13 }} />
            <span>{t('Goal')} {fmtNum(S.targetW)} {S.unit} · {Math.abs(S.targetW - bw.w) < 0.05 ? t('reached!') : t(S.targetW > bw.w ? '{0} to gain' : '{0} to lose', fmtNum(Math.abs(S.targetW - bw.w)) + ' ' + S.unit)}</span>
          </div>
        )}
        <div className="chart" style={{ marginTop: 8 }}><LineChart points={bwPoints} h={130} unit={S.unit} goal={S.targetW} /></div>
      </> : <div className="muted small">{t("No entries yet — log your weight to start the curve. It's also asked before every workout.")}</div>}
    </div>

    <div className="card tappable" style={{ cursor: 'pointer' }} onClick={() => calendarSheet()}>
      <div className="row between">
        <div>
          <div className="row" style={{ gap: 7, fontSize: 22, fontWeight: 600, letterSpacing: '-.021em' }}>
            <Icon name="flame" style={{ color: 'var(--orange)' }} />
            {t('{0} week streak', streakWeeks(S))}
          </div>
          <div className="muted small" style={{ marginTop: 2 }}>{wThisWeek}{plannedPerWeek ? ' / ' + plannedPerWeek : ''} {t('this week')} · {t(S.workouts.length === 1 ? '{0} workout total' : '{0} workouts total', S.workouts.length)}</div>
        </div>
        <Icon name="calendar" className="chev" style={{ fontSize: 20 }} />
      </div>
    </div>
  </div>
}
