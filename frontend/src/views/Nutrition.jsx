import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import Icon from '../components/Icon.jsx'

// Levanta — food diary, read-only. Logging happens on WhatsApp (text, voice or photo); this
// screen shows the day against the target, the meals item by item and the week at a glance.
// Numbers come from the server (TACO / POF), frozen when each meal was logged.

const SLOT_LABEL = { cafe: 'Café da manhã', almoco: 'Almoço', lanche: 'Lanche', jantar: 'Jantar', ceia: 'Ceia' }
const SLOT_ORDER = ['cafe', 'almoco', 'lanche', 'jantar', 'ceia']
const nf = (n, d = 0) => n == null ? '—' : Number(n).toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: 0 })
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const dayLabel = (iso, today) => iso === today ? 'Hoje' : iso === addDays(today, -1) ? 'Ontem'
  : new Date(iso + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
// "CONCHA", 2 → "2 conchas"; "COLHER DE SOPA", 4 → "4 colheres de sopa"; "PORCAO" → "porção".
const ACCENT = { porcao: 'porção', xicara: 'xícara', pedaco: 'pedaço', file: 'filé', cha: 'chá', cafe: 'café', medio: 'médio', requeijao: 'requeijão' }
function measureLabel(medida, qtd) {
  const words = String(medida || '').toLowerCase().split(/\s+/).map(w => ACCENT[w] || w)
  if (+qtd > 1 && words.length) {
    const w = words[0]
    words[0] = /r$/.test(w) ? w + 'es' : /ão$/.test(w) ? w.replace(/ão$/, 'ões') : /[aeiouéó]$/.test(w) ? w + 's' : w
  }
  return `${String(+qtd).replace('.', ',')} ${words.join(' ')}`
}
const qtyText = i => i.medida ? `${measureLabel(i.medida, i.qtd_medida)} · ${nf(i.qtd_g)} g` : `${nf(i.qtd_g)} g`

function MacroBar({ label, value, target, unit = 'g', tint }) {
  const pct = target ? Math.min(100, (value || 0) / target * 100) : 0
  const over = target && value > target * 1.05
  return <div className="nutri-macro">
    <div className="nutri-macro-head">
      <span className="nutri-macro-label">{label}</span>
      <span className="nutri-num">{nf(value)}{target ? <span className="nutri-of"> / {nf(target)} {unit}</span> : <span className="nutri-of"> {unit}</span>}</span>
    </div>
    {target ? <div className="nutri-bar" role="progressbar" aria-label={label} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: pct + '%', background: over ? 'var(--orange)' : tint }} />
    </div> : null}
  </div>
}

export default function Nutrition() {
  const [date, setDate] = useState(null)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setError('')
    api('/api/nutri/day' + (date ? '?d=' + date : ''))
      .then(r => { if (alive) { setData(r); if (!date) setDate(r.day.data) } })
      .catch(e => { if (alive) setError(e.status === 404 ? 'O diário alimentar não está ligado para a sua conta.' : 'Não consegui carregar o diário agora.') })
    return () => { alive = false }
  }, [date])

  const today = data?.today
  const day = data?.day
  const meta = day?.meta
  const kcalLeft = meta?.kcal != null && day ? Math.round(meta.kcal - (day.kcal || 0)) : null
  const meals = day ? [...day.meals].sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot)) : []
  const week = data?.week

  return <div className="narrow nutri">
    <div className="hdr">
      <div><h1>Alimentação</h1><div className="sub">Seu diário, registrado pelo WhatsApp</div></div>
    </div>

    <div className="card nutri-daybar">
      <button className="iconbtn" onClick={() => setDate(d => addDays(d, -1))} disabled={!date} aria-label="Dia anterior"><Icon name="chevronLeft" /></button>
      <div className="nutri-daylabel">{date && today ? dayLabel(date, today) : '…'}</div>
      <button className="iconbtn" onClick={() => setDate(d => addDays(d, 1))} disabled={!date || date >= today} aria-label="Próximo dia"><Icon name="chevronRight" /></button>
    </div>

    {error && <div className="card small" role="alert">{error}</div>}

    {day && <section className="card nutri-summary" aria-label="Totais do dia">
      <div className="nutri-kcal">
        <div className="nutri-kcal-main"><span className="nutri-num nutri-kcal-value">{nf(day.kcal || 0)}</span><span className="nutri-kcal-unit">kcal</span></div>
        <div className="nutri-kcal-side small">
          {meta?.kcal != null
            ? (kcalLeft >= 0 ? <><span className="nutri-num">{nf(kcalLeft)}</span> restantes de {nf(meta.kcal)}</> : <><span className="nutri-num">{nf(-kcalLeft)}</span> acima da meta de {nf(meta.kcal)}</>)
            : 'Sem meta definida'}
        </div>
      </div>
      <MacroBar label="Proteína" value={day.prot_g} target={meta?.prot_g} tint="var(--acc)" />
      <MacroBar label="Carboidrato" value={day.carb_g} target={meta?.carb_g} tint="var(--blue)" />
      <MacroBar label="Gordura" value={day.gord_g} target={meta?.gord_g} tint="var(--yellow)" />
      {!meta && <p className="small muted nutri-hint">Para ver quanto falta, mande no WhatsApp: <b>META 2200 P 160</b></p>}
    </section>}

    {day && !meals.length && <div className="card nutri-empty">
      <span className="lrow-i"><Icon name="list" /></span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600 }}>Nada registrado {date === today ? 'hoje' : 'neste dia'}</div>
        <div className="small muted">Mande no WhatsApp o que comeu, por texto, áudio ou foto. Ex.: <i>comi 150g de patinho e 2 conchas de feijão</i></div>
      </div>
    </div>}

    {meals.map(m => {
      const kcal = m.itens.reduce((a, i) => a + (i.kcal || 0), 0)
      return <section className="card nutri-meal" key={m.meal_id} aria-label={SLOT_LABEL[m.slot]}>
        <div className="nutri-meal-head">
          <span className="nutri-meal-title">{SLOT_LABEL[m.slot]}</span>
          <span className="nutri-num nutri-meal-kcal">{nf(kcal)} kcal</span>
        </div>
        <ul className="nutri-items">
          {m.itens.map(i => <li key={i.item_id} className="nutri-item">
            <div className="nutri-item-text">
              <div className="nutri-item-name">{i.nome}</div>
              <div className="small muted nutri-num">{qtyText(i)} · P{'\u00a0'}{nf(i.prot, 1)} · C{'\u00a0'}{nf(i.carb, 1)} · G{'\u00a0'}{nf(i.gord, 1)}</div>
            </div>
            <span className="nutri-num nutri-item-kcal">{nf(i.kcal)}</span>
          </li>)}
        </ul>
      </section>
    })}

    {week && <section className="card nutri-week" aria-label="Semana">
      <div className="nutri-week-title small muted">Semana de {new Date(week.semana.de + 'T12:00:00Z').toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</div>
      <div className="nutri-week-grid">
        <div><strong className="nutri-num">{nf(week.comida.media_kcal)}</strong><span>kcal/dia · {week.comida.dias_registrados} {week.comida.dias_registrados === 1 ? 'dia' : 'dias'}</span></div>
        <div><strong className="nutri-num">{nf(week.comida.media_prot_g)} g</strong><span>proteína/dia</span></div>
        <div><strong className="nutri-num">{week.treino.sessoes}</strong><span>{week.treino.sessoes === 1 ? 'treino' : 'treinos'}</span></div>
        <div><strong className="nutri-num">{week.peso.variacao_kg == null ? (week.peso.ultimo_kg ? nf(week.peso.ultimo_kg, 1) + ' kg' : '—') : (week.peso.variacao_kg > 0 ? '+' : '') + nf(week.peso.variacao_kg, 1) + ' kg'}</strong><span>{week.peso.variacao_kg == null ? 'peso' : 'peso na semana'}</span></div>
      </div>
    </section>}

    <p className="small dim nutri-source">Composição: Tabela Brasileira de Composição de Alimentos (TACO), 4ª ed., NEPA/UNICAMP. Medidas caseiras: POF 2008-2009, IBGE.</p>
  </div>
}
