import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { endOfMonth, format, startOfMonth, startOfYear, subDays, subMonths } from 'date-fns'
import { ArrowDownLeft, ArrowUpRight, Plus, Search, SlidersHorizontal, X } from 'lucide-react'
import { useAccounts, useCategories, useMoneyFmt, useTransactions } from '../api'
import TransactionForm from '../components/TransactionForm'
import TxRow from '../components/TxRow'
import { Button, Card, EmptyState, Field, Input, Segmented, Select, Skeleton, cls } from '../components/ui'
import { friendlyDay, shortDate } from '../lib/format'
import { useUI } from '../store'
import type { Transaction, TxType } from '../types'
import { useAuth } from '../auth'

type DatePreset = 'all' | 'this_month' | 'last_month' | 'last_30' | 'last_90' | 'this_year' | 'custom'
type SortMode = 'newest' | 'oldest' | 'highest' | 'lowest'

const PAGE_CHUNK = 120

function presetRange(preset: DatePreset): { from: string; to: string } {
  const now = new Date()
  if (preset === 'this_month') {
    return { from: format(startOfMonth(now), 'yyyy-MM-dd'), to: format(now, 'yyyy-MM-dd') }
  }
  if (preset === 'last_month') {
    const prev = subMonths(now, 1)
    return { from: format(startOfMonth(prev), 'yyyy-MM-dd'), to: format(endOfMonth(prev), 'yyyy-MM-dd') }
  }
  if (preset === 'last_30') {
    return { from: format(subDays(now, 29), 'yyyy-MM-dd'), to: format(now, 'yyyy-MM-dd') }
  }
  if (preset === 'last_90') {
    return { from: format(subDays(now, 89), 'yyyy-MM-dd'), to: format(now, 'yyyy-MM-dd') }
  }
  if (preset === 'this_year') {
    return { from: format(startOfYear(now), 'yyyy-MM-dd'), to: format(now, 'yyyy-MM-dd') }
  }
  return { from: '', to: '' }
}

const PRESET_LABELS: Record<DatePreset, string> = {
  all: 'All time',
  this_month: 'This month',
  last_month: 'Last month',
  last_30: 'Last 30 days',
  last_90: 'Last 90 days',
  this_year: 'This year',
  custom: 'Custom range'
}

export default function Transactions() {
  const { isGuest, requireAuth } = useAuth()
  const { data: txs = [], isLoading } = useTransactions()
  const { data: accounts = [] } = useAccounts()
  const { data: categories = [] } = useCategories()
  const fmt = useMoneyFmt()
  const setTxFormOpen = useUI(s => s.setTxFormOpen)
  const [params, setParams] = useSearchParams()

  const [q, setQ] = useState(params.get('q') || '')
  const [type, setType] = useState<'' | TxType>('')
  const [categoryId, setCategoryId] = useState(params.get('category') || '')
  const [accountId, setAccountId] = useState(params.get('account') || '')
  const [datePreset, setDatePreset] = useState<DatePreset>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [minAmt, setMinAmt] = useState('')
  const [maxAmt, setMaxAmt] = useState('')
  const [sort, setSort] = useState<SortMode>('newest')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [visibleLimit, setVisibleLimit] = useState(PAGE_CHUNK)
  const [editTx, setEditTx] = useState<Transaction | null>(null)

  useEffect(() => {
    setVisibleLimit(PAGE_CHUNK)
  }, [q, type, categoryId, accountId, from, to, minAmt, maxAmt, sort])

  const accountMap = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])
  const categoryMap = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories])

  const selectableCategories = useMemo(() => {
    const list = type === 'income' || type === 'expense'
      ? categories.filter(c => c.kind === type)
      : categories
    return [...list].sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort - b.sort)
  }, [categories, type])

  const selectableAccounts = useMemo(
    () => [...accounts].sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name)),
    [accounts]
  )

  function handleTypeChange(nextType: '' | TxType) {
    setType(nextType)
    if (nextType === 'transfer') {
      setCategoryId('')
    } else if (nextType && categoryId) {
      const currentCat = categoryMap.get(categoryId)
      if (currentCat && currentCat.kind !== nextType) setCategoryId('')
    }
  }

  function handleDatePresetChange(next: DatePreset) {
    setDatePreset(next)
    if (next === 'custom') {
      setFiltersOpen(true)
      return
    }
    const r = presetRange(next)
    setFrom(r.from)
    setTo(r.to)
  }

  function clearQParam() {
    setQ('')
    if (params.has('q')) {
      const next = new URLSearchParams(params)
      next.delete('q')
      setParams(next, { replace: true })
    }
  }

  function clearCategoryParam() {
    setCategoryId('')
    if (params.has('category')) {
      const next = new URLSearchParams(params)
      next.delete('category')
      setParams(next, { replace: true })
    }
  }

  function clearAccountParam() {
    setAccountId('')
    if (params.has('account')) {
      const next = new URLSearchParams(params)
      next.delete('account')
      setParams(next, { replace: true })
    }
  }

  function resetAllFilters() {
    setQ('')
    setType('')
    setCategoryId('')
    setAccountId('')
    if (params.has('account') || params.has('category') || params.has('q')) {
      const next = new URLSearchParams(params)
      next.delete('account')
      next.delete('category')
      next.delete('q')
      setParams(next, { replace: true })
    }
    setDatePreset('all')
    setFrom('')
    setTo('')
    setMinAmt('')
    setMaxAmt('')
  }

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const min = minAmt !== '' ? parseFloat(minAmt) : NaN
    const max = maxAmt !== '' ? parseFloat(maxAmt) : NaN

    const list = txs.filter(t => {
      if (type && t.type !== type) return false
      if (categoryId && t.category_id !== categoryId) return false
      if (accountId && t.account_id !== accountId && t.to_account_id !== accountId) return false
      if (from && t.date < from) return false
      if (to && t.date > to) return false
      const amt = Number(t.amount)
      if (!Number.isNaN(min) && amt < min) return false
      if (!Number.isNaN(max) && amt > max) return false
      if (needle) {
        const cat = t.category_id ? categoryMap.get(t.category_id) : undefined
        const acc = accountMap.get(t.account_id)
        const toAcc = t.to_account_id ? accountMap.get(t.to_account_id) : undefined
        const hay = `${t.note || ''} ${cat?.name || ''} ${acc?.name || ''} ${toAcc?.name || ''} ${(t.tags || []).join(' ')} ${amt}`.toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })

    if (sort === 'newest') return list
    const copy = [...list]
    if (sort === 'oldest') {
      copy.sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at))
    } else if (sort === 'highest') {
      copy.sort((a, b) => Number(b.amount) - Number(a.amount) || b.date.localeCompare(a.date))
    } else {
      copy.sort((a, b) => Number(a.amount) - Number(b.amount) || b.date.localeCompare(a.date))
    }
    return copy
  }, [txs, q, type, categoryId, accountId, from, to, minAmt, maxAmt, sort, categoryMap, accountMap])

  const totals = useMemo(() => {
    let income = 0
    let expense = 0
    for (const t of filtered) {
      if (t.type === 'income') income += Number(t.amount)
      if (t.type === 'expense') expense += Number(t.amount)
    }
    return { income, expense, net: income - expense }
  }, [filtered])

  // Render up to visibleLimit, extending slightly to complete the final date group when sorted chronologically
  const { visibleTxs, groups } = useMemo(() => {
    if (sort === 'highest' || sort === 'lowest') {
      return { visibleTxs: filtered.slice(0, visibleLimit), groups: null }
    }
    const sliced: Transaction[] = []
    let lastDay = ''
    for (const t of filtered) {
      if (sliced.length >= visibleLimit && t.date !== lastDay) break
      sliced.push(t)
      lastDay = t.date
    }
    const m = new Map<string, Transaction[]>()
    for (const t of sliced) {
      if (!m.has(t.date)) m.set(t.date, [])
      m.get(t.date)!.push(t)
    }
    return { visibleTxs: sliced, groups: [...m.entries()] }
  }, [filtered, visibleLimit, sort])

  const advancedFilterCount =
    Number(Boolean(categoryId)) +
    Number(Boolean(accountId)) +
    Number(Boolean(minAmt || maxAmt)) +
    Number(datePreset === 'custom' && Boolean(from || to))

  const activeChips = useMemo(() => {
    const chips: { key: string; label: string; onClear: () => void }[] = []
    if (q.trim()) chips.push({ key: 'q', label: `Search: "${q.trim()}"`, onClear: clearQParam })
    if (type) {
      const label = type === 'expense' ? 'Expenses' : type === 'income' ? 'Income' : 'Transfers'
      chips.push({ key: 'type', label: `Type: ${label}`, onClear: () => handleTypeChange('') })
    }
    if (datePreset !== 'all') {
      const rangeLabel = datePreset === 'custom'
        ? `${from ? shortDate(from) : 'Start'} → ${to ? shortDate(to) : 'Today'}`
        : PRESET_LABELS[datePreset]
      chips.push({ key: 'date', label: rangeLabel, onClear: () => handleDatePresetChange('all') })
    }
    if (categoryId) {
      const c = categoryMap.get(categoryId)
      chips.push({ key: 'cat', label: `${c?.icon || ''} ${c?.name || 'Category'}`.trim(), onClear: clearCategoryParam })
    }
    if (accountId) {
      const a = accountMap.get(accountId)
      chips.push({ key: 'acc', label: `${a?.icon || ''} ${a?.name || 'Account'}`.trim(), onClear: clearAccountParam })
    }
    if (minAmt || maxAmt) {
      const amtLabel = minAmt && maxAmt
        ? `${fmt(parseFloat(minAmt))} – ${fmt(parseFloat(maxAmt))}`
        : minAmt
          ? `≥ ${fmt(parseFloat(minAmt))}`
          : `≤ ${fmt(parseFloat(maxAmt))}`
      chips.push({ key: 'amt', label: `Amount: ${amtLabel}`, onClear: () => { setMinAmt(''); setMaxAmt('') } })
    }
    return chips
  }, [q, type, datePreset, from, to, categoryId, accountId, minAmt, maxAmt, categoryMap, accountMap, fmt])

  const hasFilters = activeChips.length > 0
  const dateRangeInvalid = Boolean(from && to && from > to)

  return (
    <div className="rise space-y-5">
      <header className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">Activity</h1>
          <Button
            className="hidden sm:inline-flex"
            onClick={() => {
              if (isGuest) {
                requireAuth()
                return
              }
              setTxFormOpen(true)
            }}
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
            New
          </Button>
        </div>

        {/* High-Contrast Activity Summary Strip */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="surface-card rounded-2xl border border-line bg-surface px-3.5 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-soft">
              {hasFilters ? 'Matching' : 'Transactions'}
            </p>
            <p className="mt-1 font-display text-lg font-semibold tabular-nums text-ink sm:text-xl">
              {filtered.length.toLocaleString()}
              {hasFilters && (
                <span className="ml-1 font-sans text-xs font-medium text-soft">
                  / {txs.length.toLocaleString()}
                </span>
              )}
            </p>
          </div>

          <div className="surface-card rounded-2xl border border-pos/25 bg-pos/[0.07] px-3.5 py-3">
            <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-pos">
              <ArrowDownLeft className="h-3.5 w-3.5" /> Money in
            </p>
            <p className="mt-1 font-display text-lg font-semibold tabular-nums text-pos sm:text-xl">
              +{fmt(totals.income)}
            </p>
          </div>

          <div className="surface-card rounded-2xl border border-neg/25 bg-neg/[0.07] px-3.5 py-3">
            <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-neg">
              <ArrowUpRight className="h-3.5 w-3.5" /> Money out
            </p>
            <p className="mt-1 font-display text-lg font-semibold tabular-nums text-neg sm:text-xl">
              −{fmt(totals.expense)}
            </p>
          </div>

          <div
            className={cls(
              'surface-card rounded-2xl border px-3.5 py-3',
              totals.net >= 0 ? 'border-accent/30 bg-accentsoft/40' : 'border-neg/30 bg-neg/[0.08]'
            )}
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-soft">Net flow</p>
            <p
              className={cls(
                'mt-1 font-display text-lg font-semibold tabular-nums sm:text-xl',
                totals.net >= 0 ? 'text-accent' : 'text-neg'
              )}
            >
              {totals.net >= 0 ? '+' : '−'}
              {fmt(Math.abs(totals.net))}
            </p>
          </div>
        </div>
      </header>

      {/* Filter bar */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-soft" />
            <Input
              placeholder="Search notes, categories, accounts, #tags…"
              value={q}
              onChange={e => setQ(e.target.value)}
              className={cls('pl-10', q && 'pr-9')}
            />
            {q && (
              <button
                type="button"
                onClick={clearQParam}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-soft hover:bg-surface2 hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="w-36 shrink-0 sm:w-40">
            <Select
              aria-label="Date range"
              value={datePreset}
              onChange={e => handleDatePresetChange(e.target.value as DatePreset)}
            >
              {(Object.keys(PRESET_LABELS) as DatePreset[]).map(k => (
                <option key={k} value={k}>{PRESET_LABELS[k]}</option>
              ))}
            </Select>
          </div>

          <Button
            type="button"
            variant={filtersOpen || advancedFilterCount > 0 ? 'soft' : 'ghost'}
            onClick={() => setFiltersOpen(o => !o)}
            className="shrink-0"
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filters
            {advancedFilterCount > 0 && (
              <span className="rounded-full bg-accent px-1.5 py-0.5 text-[11px] font-semibold leading-none text-accentink">
                {advancedFilterCount}
              </span>
            )}
          </Button>
        </div>

        {/* Type segmented pills + Sort */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented
            value={type}
            onChange={handleTypeChange}
            options={[
              { value: '', label: 'All' },
              { value: 'expense', label: 'Expenses' },
              { value: 'income', label: 'Income' },
              { value: 'transfer', label: 'Transfers' }
            ]}
          />
          <div className="w-40">
            <Select aria-label="Sort transactions" value={sort} onChange={e => setSort(e.target.value as SortMode)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="highest">Highest amount</option>
              <option value="lowest">Lowest amount</option>
            </Select>
          </div>
        </div>

        {/* Collapsible Advanced Filters */}
        {filtersOpen && (
          <Card className="!p-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Category" hint={type === 'transfer' ? 'Transfers do not use categories' : undefined}>
                <Select
                  value={categoryId}
                  onChange={e => {
                    const val = e.target.value
                    if (!val) clearCategoryParam()
                    else setCategoryId(val)
                  }}
                  disabled={type === 'transfer'}
                >
                  <option value="">All categories</option>
                  {selectableCategories.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.icon} {c.name}{c.archived ? ' (archived)' : ''}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label="Account">
                <Select
                  value={accountId}
                  onChange={e => {
                    const val = e.target.value
                    if (!val) clearAccountParam()
                    else setAccountId(val)
                  }}
                >
                  <option value="">All accounts</option>
                  {selectableAccounts.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.icon} {a.name}{a.archived ? ' (archived)' : ''}
                    </option>
                  ))}
                </Select>
              </Field>

              <div className="grid grid-cols-2 gap-2">
                <Field label="Min amount">
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0"
                    value={minAmt}
                    onChange={e => setMinAmt(e.target.value)}
                  />
                </Field>
                <Field label="Max amount">
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Any"
                    value={maxAmt}
                    onChange={e => setMaxAmt(e.target.value)}
                  />
                </Field>
              </div>

              <Field label="From date">
                <Input
                  type="date"
                  value={from}
                  onChange={e => {
                    setDatePreset('custom')
                    setFrom(e.target.value)
                  }}
                />
              </Field>

              <Field label="To date">
                <Input
                  type="date"
                  value={to}
                  onChange={e => {
                    setDatePreset('custom')
                    setTo(e.target.value)
                  }}
                />
              </Field>

              <div className="flex items-end justify-end">
                {hasFilters && (
                  <Button type="button" variant="ghost" onClick={resetAllFilters} className="w-full sm:w-auto">
                    Reset all filters
                  </Button>
                )}
              </div>
            </div>
            {dateRangeInvalid && (
              <p className="mt-2 text-xs font-medium text-neg">
                "From date" is after "To date" — swap them to match transactions.
              </p>
            )}
          </Card>
        )}

        {/* Active Filter Chips */}
        {hasFilters && (
          <div className="flex flex-wrap items-center gap-1.5">
            {activeChips.map(chip => (
              <button
                key={chip.key}
                type="button"
                onClick={chip.onClear}
                className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accentsoft/80 px-3 py-1 text-xs font-medium text-accent transition-opacity hover:opacity-80"
              >
                <span>{chip.label}</span>
                <span aria-hidden className="text-[11px] opacity-75">✕</span>
              </button>
            ))}
            <button
              type="button"
              onClick={resetAllFilters}
              className="px-2 py-1 text-xs text-soft underline-offset-4 hover:text-ink hover:underline"
            >
              Clear all
            </button>
          </div>
        )}
      </div>

      {/* List */}
      {isLoading ? (
        <div className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
      ) : filtered.length === 0 ? (
        hasFilters ? (
          <EmptyState
            icon="🔍"
            title="Nothing matches"
            body="Try loosening your filters or clearing the search query."
            action={<Button variant="soft" onClick={resetAllFilters}>Clear filters</Button>}
          />
        ) : (
          <EmptyState
            icon="✍️"
            title="No transactions yet"
            body="Everything you log will appear here, grouped by day."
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
                Add your first
              </Button>
            }
          />
        )
      ) : (
        <div className="space-y-5">
          {groups ? (
            groups.map(([date, list]) => {
              const dayNet = list.reduce(
                (s, t) => s + (t.type === 'income' ? Number(t.amount) : t.type === 'expense' ? -Number(t.amount) : 0),
                0
              )
              return (
                <section key={date}>
                  <div className="mb-1 flex items-baseline justify-between px-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-soft">{friendlyDay(date)}</h3>
                    <span className={cls('text-xs tabular-nums', dayNet > 0 ? 'text-pos' : dayNet < 0 ? 'text-soft' : 'text-soft')}>
                      {dayNet >= 0 ? '+' : '−'}{fmt(Math.abs(dayNet))}
                    </span>
                  </div>
                  <div className="rounded-2xl border border-line bg-surface p-1.5">
                    {list.map(t => <TxRow key={t.id} tx={t} onClick={() => setEditTx(t)} />)}
                  </div>
                </section>
              )
            })
          ) : (
            <div className="rounded-2xl border border-line bg-surface p-1.5">
              {visibleTxs.map(t => (
                <div key={t.id} className="border-b border-line/60 last:border-0">
                  <div className="px-2 pt-1.5 text-[11px] font-medium text-soft">{friendlyDay(t.date)}</div>
                  <TxRow tx={t} onClick={() => setEditTx(t)} />
                </div>
              ))}
            </div>
          )}

          {visibleTxs.length < filtered.length && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-sm">
              <span className="text-soft tabular-nums">
                Showing {visibleTxs.length.toLocaleString()} of {filtered.length.toLocaleString()} transactions
              </span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="soft"
                  className="!px-3 !py-1.5 text-xs"
                  onClick={() => setVisibleLimit(v => v + PAGE_CHUNK)}
                >
                  Load {Math.min(PAGE_CHUNK, filtered.length - visibleTxs.length)} more
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="!px-3 !py-1.5 text-xs"
                  onClick={() => setVisibleLimit(filtered.length)}
                >
                  Show all
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <TransactionForm open={!!editTx} onClose={() => setEditTx(null)} initial={editTx} />
    </div>
  )
}
