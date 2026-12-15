'use client'
import { useState, useEffect } from 'react'
import { supabase } from '../../lib/supabase'
import { useRouter } from 'next/navigation'
import { toUTC } from '../../lib/timezone'

const YEAR = 2026

function hexToRgba(hex: string, alpha: number) {
  const clean = hex.replace('#', '')
  const r = parseInt(clean.substring(0, 2), 16)
  const g = parseInt(clean.substring(2, 4), 16)
  const b = parseInt(clean.substring(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

export default function Wrapped() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [step, setStep] = useState(0)
  const [brandColor, setBrandColor] = useState('#E8440C')
  const [gymName, setGymName] = useState('your gym')
  const [firstName, setFirstName] = useState('')
  const [stats, setStats] = useState<any>(null)

  useEffect(() => {
    async function load() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/login'); return }

      const { data: member } = await supabase
        .from('gym_members')
        .select('gym_id, gyms(name, timezone, gym_branding(primary_color))')
        .eq('user_id', user.id)
        .limit(1)
        .single()
      const gym = member?.gyms as any
      const tz = gym?.timezone || 'America/New_York'
      if (gym?.name) setGymName(gym.name)
      const branding = Array.isArray(gym?.gym_branding) ? gym.gym_branding[0] : gym?.gym_branding
      if (branding?.primary_color) setBrandColor(branding.primary_color)

      let gymMachineCount = 0
      if (member?.gym_id) {
        const { count } = await supabase
          .from('machines')
          .select('id', { count: 'exact', head: true })
          .eq('gym_id', member.gym_id)
        gymMachineCount = count || 0
      }

      const { data: profile } = await supabase.from('profiles').select('full_name').eq('id', user.id).single()
      setFirstName((profile?.full_name || user.user_metadata?.full_name || '').split(' ')[0])

      let rows: any[] = []
      for (let from = 0; ; from += 1000) {
        const { data } = await supabase
          .from('workouts')
          .select('created_at, weight, reps, exercise_name, machine_id, is_bodyweight, notes, machines!workouts_machine_id_fkey(name, gym_id)')
          .eq('user_id', user.id)
          .gte('created_at', `${YEAR}-01-01`)
          .order('created_at', { ascending: true })
          .range(from, from + 999)
        if (!data || data.length === 0) break
        rows = rows.concat(data)
        if (data.length < 1000) break
      }

      let total = 0
      const days = new Set<string>()
      const weekCounts: Record<string, Set<string>> = {}
      const machineDays: Record<string, { name: string; days: Set<string> }> = {}
      const exercises: Record<string, { name: string; byDay: Record<string, number> }> = {}
      const startHours: number[] = []
      const dayVolume: Record<string, number> = {}
      const noteList: string[] = []

      rows.forEach((w: any) => {
        const d = toUTC(w.created_at)
        if (d.getFullYear() !== YEAR) return
        if (member?.gym_id && w.machines?.gym_id !== member.gym_id) return
        const day = d.toLocaleDateString('en-CA', { timeZone: tz })
        if (!days.has(day)) startHours.push(parseInt(d.toLocaleString('en-US', { hour: 'numeric', hour12: false, timeZone: tz })) % 24)
        days.add(day)
        if (w.notes && w.notes.trim().length >= 8) noteList.push(w.notes.trim())
        const local = new Date(day + 'T12:00:00')
        const monday = new Date(local)
        monday.setDate(local.getDate() - ((local.getDay() + 6) % 7))
        const wk = monday.toISOString().slice(0, 10)
        if (!weekCounts[wk]) weekCounts[wk] = new Set()
        weekCounts[wk].add(day)
        const mName = w.machines?.name || 'Machine'
        if (w.machine_id) {
          if (!machineDays[w.machine_id]) machineDays[w.machine_id] = { name: mName, days: new Set() }
          machineDays[w.machine_id].days.add(day)
        }
        const wt = parseFloat(w.weight) || 0
        const rp = parseInt(w.reps) || 0
        if (!w.is_bodyweight && wt > 0) {
          if (rp > 0) { total += wt * rp; dayVolume[day] = (dayVolume[day] || 0) + wt * rp }
          const key = (w.machine_id || '') + '|' + (w.exercise_name || mName)
          if (!exercises[key]) exercises[key] = { name: w.exercise_name || mName, byDay: {} }
          exercises[key].byDay[day] = Math.max(exercises[key].byDay[day] || 0, wt)
        }
      })

      let prs = 0
      let jump: any = null
      Object.values(exercises).forEach(ex => {
        const exDays = Object.keys(ex.byDay).sort()
        if (exDays.length < 2) return
        const first = ex.byDay[exDays[0]]
        let bestW = first
        exDays.slice(1).forEach(d => {
          if (ex.byDay[d] > bestW) { prs++; bestW = ex.byDay[d] }
        })
        const gain = bestW - first
        if (gain > 0 && (!jump || gain > jump.gain)) jump = { name: ex.name, from: first, to: bestW, gain }
      })

      const favorites = Object.values(machineDays)
        .map(m => ({ name: m.name, count: m.days.size }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 3)

      let bestWeek = { start: '', count: 0 }
      Object.entries(weekCounts).forEach(([wk, s]) => {
        if (s.size > bestWeek.count) bestWeek = { start: wk, count: s.size }
      })

      const sortedDays = Array.from(days).sort()
      const grid: boolean[][] = []
      if (sortedDays.length) {
        const start = new Date(sortedDays[0] + 'T12:00:00')
        start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
        const end = new Date()
        for (const wkStart = new Date(start); wkStart <= end && grid.length < 30; wkStart.setDate(wkStart.getDate() + 7)) {
          const col: boolean[] = []
          for (let i = 0; i < 7; i++) {
            const d = new Date(wkStart)
            d.setDate(wkStart.getDate() + i)
            col.push(days.has(d.toISOString().slice(0, 10)))
          }
          grid.push(col)
        }
      }

      const hourCounts: Record<number, number> = {}
      startHours.forEach(h => { hourCounts[h] = (hourCounts[h] || 0) + 1 })
      const topHour = Object.keys(hourCounts).length
        ? Number(Object.entries(hourCounts).sort((a, b) => b[1] - a[1])[0][0])
        : null
      const persona = topHour === null ? null
        : topHour >= 4 && topHour < 8 ? { title: 'Early Bird', line: 'You train before most people wake up.' }
        : topHour >= 8 && topHour < 11 ? { title: 'Morning Crew', line: 'Coffee, then iron.' }
        : topHour >= 11 && topHour < 14 ? { title: 'Lunch Breaker', line: 'Who needs lunch when you have a bench?' }
        : topHour >= 14 && topHour < 18 ? { title: 'Afternoon Lifter', line: 'You own the afternoon shift.' }
        : topHour >= 18 && topHour < 21 ? { title: 'After-Work Warrior', line: 'Work hard, then lift harder.' }
        : { title: 'Night Owl', line: 'The gym is quiet. You are not.' }
      const hourLabel = topHour === null ? '' : `${topHour % 12 === 0 ? 12 : topHour % 12}${topHour < 12 ? 'am' : 'pm'}`

      let monster = { day: '', lbs: 0 }
      Object.entries(dayVolume).forEach(([d, v]) => { if (v > monster.lbs) monster = { day: d, lbs: Math.round(v) } })

      const quote = noteList.filter(n => n.length <= 120).sort((a, b) => b.length - a.length)[0] || null

      const weeksActive = sortedDays.length
        ? Math.max(1, (Date.now() - new Date(sortedDays[0] + 'T12:00:00').getTime()) / (7 * 86400000))
        : 1
      const pace2027 = Math.max(10, Math.round(((days.size / weeksActive) * 52) / 5) * 5)

      setStats({
        total: Math.round(total), sessions: days.size, bestWeek, favorites, jump, prs, grid, since: sortedDays[0],
        persona, hourLabel, monster, quote, explored: Object.keys(machineDays).length, gymMachineCount, pace2027
      })
      setLoading(false)
    }
    load()
  }, [])

  if (loading) return (
    <main className="min-h-screen flex items-center justify-center" style={{background: '#080808'}}>
      <p style={{color: '#6B5E55'}}>Wrapping up your year...</p>
    </main>
  )

  const s = stats
  const short = gymName.replace(/\s+gym$/i, '')
  const screens: string[] = !s || s.sessions === 0
    ? ['empty']
    : ['total', 'consistency',
       ...(s.persona && s.sessions >= 3 ? ['persona'] : []),
       ...(s.sessions >= 5 && s.favorites.length ? ['favorite'] : []),
       ...(s.monster.lbs > 0 && s.sessions >= 2 ? ['monster'] : []),
       ...(s.jump ? ['pr'] : []),
       ...(s.quote ? ['words'] : []),
       'challenge', 'share']
  const cur = screens[Math.min(step, screens.length - 1)]
  const elephants = s ? s.total / 9000 : 0
  const eleText = elephants >= 10 ? String(Math.round(elephants)) : elephants.toFixed(1)
  const fmtDate = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

  function tap(e: any) {
    if (e.clientX / window.innerWidth < 0.33) setStep(p => Math.max(0, p - 1))
    else setStep(p => Math.min(screens.length - 1, p + 1))
  }

  async function share() {
    const text = `My 2026 at ${short}: ${s.total.toLocaleString()} lbs lifted across ${s.sessions} sessions. Tracked with ScanSet.`
    try {
      if (navigator.share) await navigator.share({ title: `My 2026 at ${short}`, text, url: 'https://scanset.app' })
      else { await navigator.clipboard.writeText(text); alert('Copied. Paste it anywhere.') }
    } catch {}
  }

  const bg = cur === 'consistency' || cur === 'words' ? 'linear-gradient(170deg, rgba(107,75,201,0.38) 0%, #080808 70%)'
    : cur === 'pr' || cur === 'persona' ? 'linear-gradient(170deg, rgba(0,196,180,0.28) 0%, #080808 70%)'
    : cur === 'share' ? `linear-gradient(150deg, ${brandColor} 0%, ${hexToRgba(brandColor, 0.8)} 50%, #6B4BC9 100%)`
    : `linear-gradient(170deg, ${hexToRgba(brandColor, 0.3)} 0%, #080808 70%)`
  const label = { fontSize: '12px', fontWeight: 700, letterSpacing: '2px', textTransform: 'uppercase' as const, opacity: 0.75 }

  return (
    <main className="min-h-screen flex flex-col select-none" onClick={tap}
      style={{background: bg, color: '#F0EBE6', transition: 'background 0.4s ease', cursor: 'pointer'}}>
      <div className="max-w-lg w-full mx-auto flex-1 flex flex-col p-6 pt-8">
        <div className="flex gap-1.5 mb-4">
          {screens.map((_, i) => (
            <span key={i} className="flex-1 rounded-full" style={{height: '3px', background: i <= step ? '#FFFFFF' : 'rgba(255,255,255,0.25)'}} />
          ))}
        </div>
        <div className="flex justify-between items-center mb-10">
          <p style={label}>{gymName}</p>
          <button onClick={e => { e.stopPropagation(); router.push('/dashboard') }}
            style={{background: 'transparent', border: 'none', color: '#F0EBE6', fontSize: '22px', cursor: 'pointer'}}>✕</button>
        </div>

        {cur === 'empty' && (
          <div className="flex-1">
            <p style={label}>Your 2026</p>
            <p className="text-2xl font-bold mt-4">No workouts logged this year yet.</p>
            <p className="text-base mt-3" style={{opacity: 0.8}}>Scan a machine and start 2027 strong.</p>
          </div>
        )}

        {cur === 'total' && (
          <div className="flex-1">
            <p style={label}>Your 2026</p>
            <p className="font-black mt-4" style={{fontSize: '64px', lineHeight: 1, letterSpacing: '-2px', color: brandColor}}>{s.total.toLocaleString()}</p>
            <p className="text-lg mt-2" style={{opacity: 0.85}}>pounds lifted at {short}</p>
            <p className="mt-12" style={{fontSize: '56px', lineHeight: 1}}>🐘 × {eleText}</p>
            <p className="text-base mt-3" style={{opacity: 0.8}}>That's {eleText} elephants. Or {Math.round(s.total / 4000)} cars.</p>
            <p className="text-sm mt-8" style={{opacity: 0.6}}>Since {fmtDate(s.since)}</p>
          </div>
        )}

        {cur === 'consistency' && (
          <div className="flex-1">
            <p style={label}>You showed up</p>
            <p className="font-black mt-4" style={{fontSize: '64px', lineHeight: 1, color: '#9B6DFF'}}>{s.sessions}</p>
            <p className="text-lg mt-2" style={{opacity: 0.85}}>sessions logged</p>
            <div className="flex gap-1 mt-10">
              {s.grid.map((col: boolean[], ci: number) => (
                <div key={ci} className="flex flex-col gap-1" style={{flex: 1, maxWidth: '18px'}}>
                  {col.map((on, ri) => (
                    <span key={ri} style={{display: 'block', aspectRatio: '1', borderRadius: '3px', background: '#9B6DFF', opacity: on ? 1 : 0.12}} />
                  ))}
                </div>
              ))}
            </div>
            {s.bestWeek.count > 1 && (
              <p className="text-base mt-6" style={{opacity: 0.85}}>
                Best week: <b>{s.bestWeek.count} sessions</b>, week of {fmtDate(s.bestWeek.start)}
              </p>
            )}
          </div>
        )}

        {cur === 'persona' && (
          <div className="flex-1">
            <p style={label}>Your gym personality</p>
            <p className="font-black mt-6" style={{fontSize: '48px', lineHeight: 1.05, color: '#00C4B4'}}>{s.persona.title}</p>
            <p className="text-lg mt-4" style={{opacity: 0.85}}>{s.persona.line}</p>
            <p className="text-base mt-10" style={{opacity: 0.8}}>Most of your sessions started around <b>{s.hourLabel}</b>.</p>
          </div>
        )}

        {cur === 'favorite' && (
          <div className="flex-1">
            <p style={label}>Your ride or die</p>
            <p className="font-black mt-6" style={{fontSize: '36px', lineHeight: 1.1}}>{s.favorites[0].name}</p>
            <p className="text-lg mt-3" style={{opacity: 0.85}}>
              You hit it <b style={{color: brandColor}}>{s.favorites[0].count} times</b>. It knows your name.
            </p>
            <div className="flex flex-col gap-3 mt-10">
              {s.favorites.slice(1).map((f: any, i: number) => (
                <div key={i} className="flex justify-between text-base" style={{opacity: 0.8 - i * 0.15}}>
                  <span>{i + 2}. {f.name}</span><span>{f.count}</span>
                </div>
              ))}
            </div>
            {s.gymMachineCount > 0 && (
              <p className="text-base mt-10" style={{opacity: 0.85}}>
                You used <b style={{color: brandColor}}>{s.explored} of {s.gymMachineCount}</b> machines at {short}.
                {s.gymMachineCount - s.explored > 0 ? ` ${s.gymMachineCount - s.explored} left to try in 2027.` : ' You tried them all.'}
              </p>
            )}
          </div>
        )}

        {cur === 'monster' && (
          <div className="flex-1">
            <p style={label}>Your monster day</p>
            <p className="text-2xl font-bold mt-6">
              {new Date(s.monster.day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })}
            </p>
            <p className="font-black mt-4" style={{fontSize: '64px', lineHeight: 1, letterSpacing: '-2px', color: brandColor}}>{s.monster.lbs.toLocaleString()}</p>
            <p className="text-lg mt-2" style={{opacity: 0.85}}>pounds in one day</p>
            <p className="text-base mt-10" style={{opacity: 0.8}}>That's {(s.monster.lbs / 9000).toFixed(1)} elephants in a single day.</p>
          </div>
        )}

        {cur === 'pr' && (
          <div className="flex-1">
            <p style={label}>Biggest jump</p>
            <p className="font-bold mt-6" style={{fontSize: '28px', lineHeight: 1.15}}>{s.jump.name}</p>
            <div className="flex items-baseline gap-3 mt-4">
              <span style={{fontSize: '32px', opacity: 0.55}}>{s.jump.from}</span>
              <span style={{fontSize: '24px', opacity: 0.6}}>→</span>
              <span className="font-black" style={{fontSize: '64px', lineHeight: 1, color: '#00C4B4'}}>{s.jump.to}</span>
            </div>
            <p className="text-lg mt-3" style={{opacity: 0.85}}>+{s.jump.gain} lbs since your first session</p>
            {s.prs > 0 && (
              <p className="text-base mt-10" style={{opacity: 0.8}}>{s.prs} personal record{s.prs === 1 ? '' : 's'} this year.</p>
            )}
          </div>
        )}

        {cur === 'words' && (
          <div className="flex-1">
            <p style={label}>Your 2026, in your words</p>
            <p className="font-bold mt-10" style={{fontSize: '30px', lineHeight: 1.25}}>“{s.quote}”</p>
            <p className="text-sm mt-6" style={{opacity: 0.6}}>From your workout notes</p>
          </div>
        )}

        {cur === 'challenge' && (
          <div className="flex-1">
            <p style={label}>Your 2027 challenge</p>
            <p className="text-2xl font-bold mt-6">At your 2026 pace, you'd log</p>
            <p className="font-black mt-3" style={{fontSize: '72px', lineHeight: 1, color: brandColor}}>{s.pace2027}</p>
            <p className="text-lg mt-2" style={{opacity: 0.85}}>sessions in 2027.</p>
            <p className="text-xl font-bold mt-10">Think you can beat it?</p>
          </div>
        )}

        {cur === 'share' && (
          <div className="flex-1 flex flex-col">
            <p className="font-bold" style={{fontSize: '30px'}}>{firstName ? `${firstName}'s 2026` : 'My 2026'}</p>
            <p className="text-sm mt-1" style={{opacity: 0.85}}>at {gymName}</p>
            <div className="grid grid-cols-2 gap-6 mt-10">
              {[
                [s.total >= 10000 ? Math.round(s.total / 1000) + 'k' : s.total.toLocaleString(), 'lbs lifted'],
                [String(s.sessions), 'sessions'],
                [String(s.prs), 'PRs'],
                [eleText, 'elephants'],
              ].map(([v, l], i) => (
                <div key={i}>
                  <p className="font-black" style={{fontSize: '40px', lineHeight: 1}}>{v}</p>
                  <p className="text-sm mt-1" style={{opacity: 0.85}}>{l}</p>
                </div>
              ))}
            </div>
            {s.persona && (
              <p className="text-base mt-8" style={{opacity: 0.9}}>Gym personality: <b>{s.persona.title}</b></p>
            )}
            <div className="mt-auto pt-10">
              <button onClick={e => { e.stopPropagation(); share() }}
                className="w-full py-3 rounded-full font-bold"
                style={{background: '#FFFFFF', color: '#111111', border: 'none', cursor: 'pointer'}}>
                Share ↗
              </button>
              <p className="text-xs text-center mt-3" style={{opacity: 0.75}}>tracked with scanset</p>
            </div>
          </div>
        )}

        {step < screens.length - 1 && (
          <p className="text-xs text-center mt-6" style={{opacity: 0.5}}>Tap to continue</p>
        )}
      </div>
    </main>
  )
}