import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { addDays, format, parseISO, startOfMonth, subMonths } from 'date-fns'
import { ArrowDownLeft, ArrowUpRight, Sparkles, TrendingDown, TrendingUp } from 'lucide-react'
import { Area, AreaChart, ResponsiveContainer, Tooltip } from 'recharts'
import { useAccounts, useBudgets, useCategories, useMoneyFmt, useProfile, useRecurringRules, useSplits, useTransactions } from '../api'
import { useAuth } from '../auth'
import TransactionForm from '../components/TransactionForm'
import TxRow from '../components/TxRow'
import { Button, Card, EmptyState, Money, Progress, Skeleton, cls } from '../components/ui'
import { categoryInvestmentsTotal, isInvestmentCategory, totalNetWorthBreakdown } from '../lib/finance'
import { compactMoney } from '../lib/format'
import { buildInsights, periodTotals } from '../lib/insights'
import { upcomingOccurrences } from '../lib/recurring'
import { useUI } from '../store'
import type { Transaction } from '../types'

export default function Dashboard() {
  const { isGuest, requireAuth } = useAuth()
  const { data: accounts = [], isLoading: la } = useAccounts()
  const { data: txs = [], isLoading: lt } = useTransactions()
  const { data: categories = [] } = useCategories()
  const { data: budgets = [] } = useBudgets()
  const { data: rules = [] } = useRecurringRules()
  const { data: splits = [] } = useSplits()
  const { data: profile } = useProfile()
  const fmt = useMoneyFmt()
  const setTxFormOpen = useUI(s => s.setTxFormOpen)
  const [editTx, setEditTx] = useState<Transaction | null>(null)

  const cur = profile?.currency || 'INR'
  const loc = profile?.locale || 'en-IN'
  const now = new Date()
  const monthKey = format(now, 'yyyy-MM')
  const prevKey = format(subMonths(now, 1), 'yyyy-MM')

  const monthTxs = useMemo(() => txs.filter(t => t.date.startsWith(monthKey)), [txs, monthKey])
  const prevTxs = useMemo(() => txs.filter(t => t.date.startsWith(prevKey)), [txs, prevKey])
  const totals = periodTotals(monthTxs)
  const prevTotals = periodTotals(prevTxs)
  const worthBreakdown = useMemo(
    () => totalNetWorthBreakdown(accounts, txs, categories),
    [accounts, txs, categories]
  )
  const worth = worthBreakdown.totalNetWorth
  const monthInvested = useMemo(
    () => categoryInvestmentsTotal(monthTxs, categories),
    [monthTxs, categories]
  )
  const totalOwedSplits = useMemo(() => {
    let sum = 0
    for (const s of splits) {
      for (const sh of s.shares || []) {
        if (!sh.settled && Number(sh.amount) > 0) sum += Number(sh.amount)
      }
    }
    return sum
  }, [splits])
  const insights = useMemo(() => buildInsights(monthTxs, prevTxs, categories, fmt).slice(0, 2), [monthTxs, prevTxs, categories, fmt])
  const upcoming = useMemo(() => upcomingOccurrences(rules, 14).slice(0, 4), [rules])

  const savingsRate = totals.income > 0 ? Math.round((totals.net / totals.income) * 100) : null
  const spendRatio = totals.income > 0 ? Math.min(1, totals.expense / totals.income) : totals.expense > 0 ? 1 : 0
  const daysElapsed = Math.max(1, now.getDate())
  const dailyAvg = totals.expense / daysElapsed
  const netDelta = prevTxs.length > 0 ? totals.net - prevTotals.net : null

  // Cumulative month-to-date cashflow sparkline
  const sparkline = useMemo(() => {
    const start = startOfMonth(now)
    const todayStr = format(now, 'yyyy-MM-dd')
    const byDay = new Map<string, number>()
    let d = start
    while (format(d, 'yyyy-MM-dd') <= todayStr) {
      byDay.set(format(d, 'yyyy-MM-dd'), 0)
      d = addDays(d, 1)
    }
    for (const t of monthTxs) {
      if (!byDay.has(t.date)) continue
      const delta = t.type === 'income' ? Number(t.amount) : t.type === 'expense' ? -Number(t.amount) : 0
      byDay.set(t.date, (byDay.get(t.date) || 0) + delta)
    }
    let running = 0
    return [...byDay.entries()].map(([date, delta]) => {
      running += delta
      return {
        label: format(parseISO(date), 'd MMM'),
        net: Math.round(running * 100) / 100
      }
    })
  }, [monthTxs])

  const budgetRows = useMemo(() => {
    return budgets
      .map(b => {
        const cat = categories.find(c => c.id === b.category_id)
        const spent = monthTxs
          .filter(t => t.type === 'expense' && t.category_id === b.category_id && !isInvestmentCategory(cat))
          .reduce((s, t) => s + Number(t.amount), 0)
        return { b, cat, spent, usage: spent / Number(b.amount) }
      })
      .sort((a, b) => b.usage - a.usage)
  }, [budgets, categories, monthTxs])

  const totalBudget = budgets.reduce((s, b) => s + Number(b.amount), 0)
  const totalBudgetSpent = budgetRows.reduce((s, r) => s + r.spent, 0)
  const budgetPct = totalBudget > 0 ? Math.round((totalBudgetSpent / totalBudget) * 100) : null

  const hour = now.getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  if (la || lt) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-44" />
        <Skeleton className="h-24" />
        <Skeleton className="h-64" />
      </div>
    )
  }

  return (
    <div className="rise space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-medium text-soft sm:text-sm">
            {greeting}
            {profile?.display_name ? `, ${profile.display_name}` : ''} · {format(now, 'EEEE, d MMMM')}
          </p>
          <h1 className="mt-0.5 font-display text-2xl font-semibold tracking-tight sm:text-3xl">Your money at a glance</h1>
        </div>
        <Link
          to="/analytics"
          className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accentsoft/70 px-3 py-1 text-xs font-semibold text-accent transition-opacity hover:opacity-85"
        >
          <Sparkles className="h-3.5 w-3.5" />
          AI Briefing
        </Link>
      </header>

      {/* Compact 2-Column Bento Hero */}
      <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
        {/* Left: Monthly Savings & Cashflow Split */}
        <Card className="border-line bg-gradient-to-br from-surface via-surface to-accent/[0.035]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-soft">Saved this month</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {monthInvested > 0 && (
                <span className="rounded-full bg-accentsoft px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-accent">
                  Invested {compactMoney(monthInvested, cur, loc)}
                </span>
              )}
              {savingsRate !== null && (
                <span
                  className={cls(
                    'rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums',
                    savingsRate >= 20
                      ? 'bg-accentsoft text-pos'
                      : savingsRate >= 0
                        ? 'bg-surface2 text-ink'
                        : 'bg-neg/15 text-neg'
                  )}
                >
                  {savingsRate >= 0 ? `${savingsRate}% saved` : 'Overspent'}
                </span>
              )}
              {netDelta !== null && (
                <span
                  className={cls(
                    'inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums',
                    netDelta >= 0 ? 'bg-pos/10 text-pos' : 'bg-neg/10 text-neg'
                  )}
                >
                  {netDelta >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                  {netDelta >= 0 ? '+' : '−'}
                  {compactMoney(Math.abs(netDelta), cur, loc)} vs last mo
                </span>
              )}
            </div>
          </div>

          <p
            className={cls(
              'mt-2 font-display text-4xl font-semibold tracking-tight tabular-nums sm:text-[42px]',
              totals.net < 0 ? 'text-neg' : 'text-ink'
            )}
          >
            <Money n={totals.net} />
          </p>

          {/* Income vs Spent proportion meter */}
          <div className="mt-4">
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface2">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.round(spendRatio * 100)}%`,
                  background: totals.expense > totals.income && totals.income > 0 ? 'var(--negative)' : 'var(--accent)'
                }}
              />
            </div>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3.5 text-sm">
            <div>
              <p className="flex items-center gap-1 text-[11px] text-soft">
                <ArrowDownLeft className="h-3 w-3 text-pos" /> Income
              </p>
              <p className="mt-0.5 font-semibold tabular-nums text-pos">
                <Money n={totals.income} />
              </p>
            </div>
            <div>
              <p className="flex items-center gap-1 text-[11px] text-soft">
                <ArrowUpRight className="h-3 w-3 text-neg" /> Spent
              </p>
              <p className="mt-0.5 font-semibold tabular-nums text-neg">
                <Money n={totals.expense} />
              </p>
            </div>
            <div>
              <p className="text-[11px] text-soft">Daily pace</p>
              <p className="mt-0.5 font-semibold tabular-nums text-ink">
                <Money n={dailyAvg} />
              </p>
            </div>
          </div>
        </Card>

        {/* Right: Net Worth + Month-to-Date Sparkline + Budget Pulse */}
        <Card className="flex flex-col justify-between">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-widest text-soft">Net worth</p>
              <p className={cls('mt-1 font-display text-2xl font-semibold tabular-nums', worth < 0 ? 'text-neg' : 'text-ink')}>
                <Money n={worth} />
              </p>
              {(worthBreakdown.categoryInvestments > 0 || monthInvested > 0 || totalOwedSplits > 0) && (
                <p className="mt-0.5 text-[11px] tabular-nums text-soft">
                  {worthBreakdown.categoryInvestments > 0 && (
                    <>Accounts {compactMoney(worthBreakdown.accountsNetWorth, cur, loc)} + Invested {compactMoney(worthBreakdown.categoryInvestments, cur, loc)}</>
                  )}
                  {worthBreakdown.categoryInvestments > 0 && totalOwedSplits > 0 && ' · '}
                  {totalOwedSplits > 0 && (
                    <Link to="/splits" className="text-pos hover:underline">
                      +{compactMoney(totalOwedSplits, cur, loc)} owed
                    </Link>
                  )}
                </p>
              )}
            </div>
            <Link to="/accounts" className="shrink-0 text-xs font-medium text-accent hover:underline">
              {accounts.filter(a => !a.archived).length} accounts →
            </Link>
          </div>

          {/* Mini cumulative MTD sparkline */}
          <div className="my-2 h-16 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={sparkline} margin={{ top: 4, right: 2, bottom: 0, left: 2 }}>
                <defs>
                  <linearGradient id="dashSpark" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.32} />
                    <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <Tooltip
                  formatter={(v: unknown) => [fmt(Number(v)), 'MTD Net']}
                  labelStyle={{ fontSize: 11, color: 'var(--ink-soft)' }}
                  itemStyle={{ color: 'var(--ink)' }}
                  contentStyle={{
                    background: 'var(--surface)',
                    color: 'var(--ink)',
                    border: '1px solid var(--line)',
                    borderRadius: 10,
                    fontSize: 12,
                    padding: '6px 10px'
                  }}
                />
                <Area type="monotone" dataKey="net" stroke="var(--accent)" strokeWidth={2} fill="url(#dashSpark)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          <div className="border-t border-line pt-3">
            {budgetPct !== null ? (
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="text-soft">Monthly budgets</span>
                  <span className={cls('font-semibold tabular-nums', budgetPct > 100 ? 'text-neg' : 'text-ink')}>
                    {fmt(totalBudgetSpent)} / {fmt(totalBudget)} ({budgetPct}%)
                  </span>
                </div>
                <Progress
                  value={totalBudgetSpent / Math.max(1, totalBudget)}
                  color={budgetPct > 100 ? 'var(--negative)' : budgetPct >= 80 ? 'var(--warn)' : 'var(--positive)'}
                />
              </div>
            ) : (
              <div className="flex items-center justify-between text-xs">
                <span className="text-soft">Logged this month</span>
                <Link to="/transactions" className="font-semibold text-accent hover:underline">
                  {monthTxs.length} transaction{monthTxs.length === 1 ? '' : 's'} →
                </Link>
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Insights strip */}
      {insights.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {insights.map((ins, i) => (
            <Card key={i} className={cls('!p-4', ins.tone === 'neg' && 'border-neg/30', ins.tone === 'pos' && 'border-accent/30')}>
              <div className="flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-surface2 text-lg">{ins.icon}</span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{ins.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-soft sm:text-sm">{ins.body}</p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Recent activity */}
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold">Recent activity</h2>
            <Link to="/transactions" className="text-xs font-medium text-accent hover:underline sm:text-sm">
              See all →
            </Link>
          </div>
          {txs.length === 0 ? (
            <EmptyState
              icon="✍️"
              title="No transactions yet"
              body="Log your first income or expense to bring Tally to life."
              action={
                <Button
                  onClick={() => {
                    if (isGuest) {
                      requireAuth()
                      return
                    }
                    setTxFormOpen(true)
                  }}
                >
                  Add transaction
                </Button>
              }
            />
          ) : (
            <div className="-mx-2">{txs.slice(0, 6).map(t => <TxRow key={t.id} tx={t} onClick={() => setEditTx(t)} />)}</div>
          )}
        </Card>

        <div className="space-y-5">
          {/* Budget snapshot */}
          <Card>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">Budgets this month</h2>
              <Link to="/budgets" className="text-xs font-medium text-accent hover:underline sm:text-sm">
                Manage →
              </Link>
            </div>
            {budgetRows.length === 0 ? (
              <p className="text-sm text-soft">No budgets yet. Set limits per category to keep spending honest.</p>
            ) : (
              budgetRows.slice(0, 3).map(({ b, cat, spent, usage }) => {
                const barColor =
                  usage > 1 ? 'var(--negative)' : usage >= 0.8 ? 'var(--warn)' : cat?.color || 'var(--positive)'
                return (
                  <div key={b.id} className="mb-3.5 last:mb-0">
                    <div className="mb-1.5 flex items-center justify-between text-sm">
                      <span className="font-medium">
                        {cat?.icon} {cat?.name}
                      </span>
                      <span className={cls('tabular-nums text-xs sm:text-sm', usage > 1 ? 'font-semibold text-neg' : 'text-soft')}>
                        {fmt(spent)} / {fmt(Number(b.amount))}
                      </span>
                    </div>
                    <Progress value={usage} color={barColor} />
                  </div>
                )
              })
            )}
          </Card>

          {/* Upcoming */}
          <Card>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold">Coming up</h2>
              <Link to="/recurring" className="text-xs font-medium text-accent hover:underline sm:text-sm">
                Recurring →
              </Link>
            </div>
            {upcoming.length === 0 ? (
              <p className="text-sm text-soft">Nothing scheduled in the next two weeks.</p>
            ) : (
              upcoming.map(({ rule, date }, i) => (
                <div key={`${rule.id}-${i}`} className="flex items-center justify-between border-b border-line/60 py-2 text-sm last:border-0">
                  <span className="truncate">
                    {rule.note || (rule.type === 'transfer' ? 'Transfer' : 'Scheduled')} <span className="text-xs text-soft">· {date}</span>
                  </span>
                  <span className={cls('shrink-0 font-semibold tabular-nums', rule.type === 'income' ? 'text-pos' : 'text-neg')}>
                    {rule.type === 'income' ? '+' : '−'}
                    {fmt(Number(rule.amount))}
                  </span>
                </div>
              ))
            )}
          </Card>
        </div>
      </div>

      <TransactionForm open={!!editTx} onClose={() => setEditTx(null)} initial={editTx} />
    </div>
  )
}
