import { useMemo, useState } from 'react'
import { addMonths, format, getDay, getDaysInMonth, startOfMonth, subMonths } from 'date-fns'
import { ChevronLeft, ChevronRight, Flame } from 'lucide-react'
import { useMoneyFmt, useProfile, useTransactions } from '../api'
import TransactionForm from '../components/TransactionForm'
import TxRow from '../components/TxRow'
import { Card, cls } from '../components/ui'
import { compactMoney, friendlyDay } from '../lib/format'
import type { Transaction } from '../types'

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

function heatStyle(expense: number, income: number, maxExpense: number): React.CSSProperties {
  if (expense <= 0) {
    if (income > 0) {
      return {
        backgroundColor: 'rgba(52, 211, 153, 0.14)',
        borderColor: 'rgba(52, 211, 153, 0.35)'
      }
    }
    return {}
  }
  const ratio = expense / Math.max(1, maxExpense)
  if (ratio <= 0.25) {
    return {
      backgroundColor: 'rgba(251, 191, 36, 0.16)',
      borderColor: 'rgba(251, 191, 36, 0.38)'
    }
  }
  if (ratio <= 0.55) {
    return {
      backgroundColor: 'rgba(249, 115, 22, 0.24)',
      borderColor: 'rgba(249, 115, 22, 0.48)'
    }
  }
  if (ratio <= 0.8) {
    return {
      backgroundColor: 'rgba(244, 63, 94, 0.30)',
      borderColor: 'rgba(244, 63, 94, 0.52)'
    }
  }
  return {
    backgroundColor: 'rgba(225, 29, 72, 0.42)',
    borderColor: 'rgba(251, 113, 133, 0.72)'
  }
}

export default function CalendarPage() {
  const { data: txs = [] } = useTransactions()
  const { data: profile } = useProfile()
  const fmt = useMoneyFmt()
  const [month, setMonth] = useState(new Date())
  const [selected, setSelected] = useState<string | null>(null)
  const [editTx, setEditTx] = useState<Transaction | null>(null)

  const monthKey = format(month, 'yyyy-MM')
  const monthTxs = useMemo(() => txs.filter(t => t.date.startsWith(monthKey)), [txs, monthKey])

  const byDay = useMemo(() => {
    const m = new Map<string, { expense: number; income: number }>()
    for (const t of monthTxs) {
      if (!m.has(t.date)) m.set(t.date, { expense: 0, income: 0 })
      const slot = m.get(t.date)!
      if (t.type === 'expense') slot.expense += Number(t.amount)
      if (t.type === 'income') slot.income += Number(t.amount)
    }
    return m
  }, [monthTxs])

  const maxExpense = Math.max(1, ...[...byDay.values()].map(v => v.expense))
  const lead = (getDay(startOfMonth(month)) + 6) % 7
  const daysInMonth = getDaysInMonth(month)
  const cur = profile?.currency || 'INR'
  const loc = profile?.locale || 'en-IN'
  const selectedTxs = selected ? txs.filter(t => t.date === selected) : []

  const monthExpense = monthTxs.filter(t => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0)
  const monthIncome = monthTxs.filter(t => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0)

  const todayIso = format(new Date(), 'yyyy-MM-dd')
  const currentMonthKey = format(new Date(), 'yyyy-MM')
  const elapsedDays = monthKey === currentMonthKey ? new Date().getDate() : monthKey < currentMonthKey ? daysInMonth : 0
  const spendDaysCount = [...byDay.entries()].filter(([d, v]) => v.expense > 0 && d <= todayIso).length
  const noSpendDays = Math.max(0, elapsedDays - spendDaysCount)

  const peakDay = useMemo(() => {
    let bestDate: string | null = null
    let bestAmt = 0
    for (const [date, v] of byDay.entries()) {
      if (v.expense > bestAmt) {
        bestAmt = v.expense
        bestDate = date
      }
    }
    return bestDate ? { date: bestDate, amount: bestAmt } : null
  }, [byDay])

  return (
    <div className="rise space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">Calendar</h1>
          <p className="text-sm text-soft">Daily spending intensity for {format(month, 'MMMM yyyy')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setMonth(m => subMonths(m, 1))
              setSelected(null)
            }}
            aria-label="Previous month"
            className="grid h-9 w-9 place-items-center rounded-xl border border-line bg-surface transition-colors hover:bg-surface2"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="w-32 text-center text-sm font-semibold">{format(month, 'MMMM yyyy')}</span>
          <button
            onClick={() => {
              setMonth(m => addMonths(m, 1))
              setSelected(null)
            }}
            aria-label="Next month"
            className="grid h-9 w-9 place-items-center rounded-xl border border-line bg-surface transition-colors hover:bg-surface2"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Month Quick-Stats Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="surface-card rounded-2xl border border-neg/25 bg-neg/[0.07] px-3.5 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-neg">Total spent</p>
          <p className="mt-0.5 font-display text-lg font-semibold tabular-nums text-neg">{fmt(monthExpense)}</p>
        </div>
        <div className="surface-card rounded-2xl border border-pos/25 bg-pos/[0.07] px-3.5 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-pos">Total income</p>
          <p className="mt-0.5 font-display text-lg font-semibold tabular-nums text-pos">{fmt(monthIncome)}</p>
        </div>
        <div className="surface-card rounded-2xl border border-line bg-surface px-3.5 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-soft">No-spend days</p>
          <p className="mt-0.5 font-display text-lg font-semibold tabular-nums text-ink">{noSpendDays}</p>
        </div>
        <button
          type="button"
          disabled={!peakDay}
          onClick={() => peakDay && setSelected(peakDay.date)}
          className="surface-card rounded-2xl border border-warn/30 bg-warn/[0.08] px-3.5 py-2.5 text-left transition-colors hover:border-warn/60 disabled:opacity-60"
        >
          <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-warn">
            <Flame className="h-3 w-3" /> Peak day
          </p>
          <p className="mt-0.5 font-display text-lg font-semibold tabular-nums text-ink">
            {peakDay ? compactMoney(peakDay.amount, cur, loc) : '—'}
          </p>
        </button>
      </div>

      <Card className="!p-3 sm:!p-5">
        <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
          {WEEKDAYS.map(d => (
            <div key={d} className="pb-1.5 text-center text-[11px] font-semibold uppercase tracking-wider text-soft">
              {d}
            </div>
          ))}
          {Array.from({ length: lead }).map((_, i) => (
            <div key={`b${i}`} />
          ))}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const day = i + 1
            const iso = `${monthKey}-${String(day).padStart(2, '0')}`
            const data = byDay.get(iso)
            const isToday = iso === todayIso
            const isSelected = selected === iso
            const style = heatStyle(data?.expense || 0, data?.income || 0, maxExpense)

            return (
              <button
                key={iso}
                onClick={() => setSelected(s => (s === iso ? null : iso))}
                className={cls(
                  'flex min-h-[62px] flex-col items-center justify-start rounded-xl border p-1 text-xs transition-all sm:min-h-[76px] sm:p-1.5',
                  !data?.expense && !data?.income && 'border-line/60 bg-surface2/55 hover:border-line',
                  isSelected && '!border-accent ring-2 ring-accent/35',
                  isToday && 'font-bold'
                )}
                style={style}
              >
                <span
                  className={cls(
                    'mb-1 text-[11px] sm:text-xs',
                    isToday && 'grid h-5 w-5 place-items-center rounded-full bg-accent font-bold text-accentink shadow-sm'
                  )}
                >
                  {day}
                </span>
                {data && data.expense > 0 && (
                  <span className="max-w-full truncate text-[10px] font-semibold tabular-nums text-neg sm:text-xs">
                    {compactMoney(data.expense, cur, loc)}
                  </span>
                )}
                {data && data.income > 0 && (
                  <span className="max-w-full truncate text-[10px] font-medium tabular-nums text-pos sm:text-[11px]">
                    +{compactMoney(data.income, cur, loc)}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Heat Scale Legend */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[11px] text-soft">
          <span>Tap any date to inspect transactions</span>
          <div className="flex items-center gap-1.5">
            <span>Low</span>
            <span className="h-2.5 w-4 rounded-sm border border-line/60 bg-surface2/60" />
            <span className="h-2.5 w-4 rounded-sm border" style={{ backgroundColor: 'rgba(251, 191, 36, 0.2)', borderColor: 'rgba(251, 191, 36, 0.4)' }} />
            <span className="h-2.5 w-4 rounded-sm border" style={{ backgroundColor: 'rgba(249, 115, 22, 0.28)', borderColor: 'rgba(249, 115, 22, 0.5)' }} />
            <span className="h-2.5 w-4 rounded-sm border" style={{ backgroundColor: 'rgba(244, 63, 94, 0.34)', borderColor: 'rgba(244, 63, 94, 0.55)' }} />
            <span className="h-2.5 w-4 rounded-sm border" style={{ backgroundColor: 'rgba(225, 29, 72, 0.45)', borderColor: 'rgba(251, 113, 133, 0.75)' }} />
            <span>High</span>
          </div>
        </div>
      </Card>

      {selected && (
        <Card className="rise border-accent/30">
          <h2 className="mb-2 font-display text-lg font-semibold">{friendlyDay(selected)}</h2>
          {selectedTxs.length === 0 ? (
            <p className="text-sm text-soft">No transactions on this day.</p>
          ) : (
            <div className="-mx-2">
              {selectedTxs.map(t => (
                <TxRow key={t.id} tx={t} onClick={() => setEditTx(t)} />
              ))}
            </div>
          )}
        </Card>
      )}

      <TransactionForm open={!!editTx} onClose={() => setEditTx(null)} initial={editTx} />
    </div>
  )
}
