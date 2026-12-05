import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  addDays,
  addMonths,
  differenceInDays,
  endOfMonth,
  format,
  parseISO,
  startOfMonth,
  startOfQuarter,
  startOfYear,
  subDays,
  subMonths
} from 'date-fns'
import { ChevronRight, Sparkles, TrendingDown, TrendingUp, Users, X } from 'lucide-react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useAccounts, useBudgets, useCategories, useMoneyFmt, useProfile, useRecurringRules, useSplits, useTransactions, useUid } from '../api'
import { useAuth } from '../auth'
import { Button, Card, EmptyState, Field, Input, Segmented, Select, Skeleton, cls } from '../components/ui'
import {
  askAIInsights,
  buildDemoAIReport,
  buildDigestFingerprint,
  buildFinancialDigest,
  buildQueryMatches,
  fetchAIInsights,
  readCachedAIReport,
  writeCachedAIReport,
  type AIInsightsReport
} from '../lib/aiInsights'
import { isInvestmentCategory } from '../lib/finance'
import { compactMoney, shortDate } from '../lib/format'
import { buildInsights, expenseByCategory, periodTotals } from '../lib/insights'
import type { Category, Transaction } from '../types'

type Range = 'month' | 'quarter' | 'year' | 'all' | 'specific' | 'custom'

interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

const CATEGORY_BADGE: Record<string, string> = {
  spending: 'Spending',
  saving: 'Saving',
  trend: 'Trend',
  budget: 'Budget',
  anomaly: 'Anomaly',
  habit: 'Habit'
}

const SUGGESTED_QUESTIONS = [
  'Where can I cut 15% without feeling restricted?',
  'What drove my biggest spending spikes in this period?',
  'Analyze my repeat merchants and small leaks',
  'How healthy is my savings pace right now?'
]

function renderFormattedText(text: string): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  if (parts.length === 1) return text
  return parts.map((part, idx) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <strong key={idx} className="font-semibold text-ink">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <Fragment key={idx}>{part}</Fragment>
    )
  )
}

export default function Analytics() {
  const { session, isGuest, requireAuth } = useAuth()
  const uid = useUid()
  const { data: txs = [] } = useTransactions()
  const { data: categories = [] } = useCategories()
  const { data: accounts = [] } = useAccounts()
  const { data: budgets = [] } = useBudgets()
  const { data: recurringRules = [] } = useRecurringRules()
  const { data: splits = [] } = useSplits()
  const { data: profile } = useProfile()

  const fmt = useMoneyFmt()
  const cur = profile?.currency || 'INR'
  const loc = profile?.locale || 'en-IN'

  const [range, setRange] = useState<Range>('month')
  const [specificMonth, setSpecificMonth] = useState<string>('')
  const [customFrom, setCustomFrom] = useState<string>(() => format(startOfMonth(new Date()), 'yyyy-MM-dd'))
  const [customTo, setCustomTo] = useState<string>(() => format(new Date(), 'yyyy-MM-dd'))
  const [drillCatId, setDrillCatId] = useState<string | null>(null)
  const [cashflowMode, setCashflowMode] = useState<'flow' | 'net'>('flow')
  const [activeSliceIdx, setActiveSliceIdx] = useState<number | null>(null)
  const [flowTab, setFlowTab] = useState<'accounts' | 'budgets'>('accounts')

  // AI state
  const [deepThinking, setDeepThinking] = useState(false)
  const [aiReport, setAiReport] = useState<AIInsightsReport | null>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [question, setQuestion] = useState('')
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([])
  const [askBusy, setAskBusy] = useState(false)
  const [askError, setAskError] = useState<string | null>(null)
  const aiAbortRef = useRef<AbortController | null>(null)

  // Months that contain data (desc)
  const availableMonths = useMemo(() => {
    const set = new Set<string>()
    for (const t of txs) set.add(t.date.slice(0, 7))
    return [...set].sort((a, b) => b.localeCompare(a))
  }, [txs])

  const { start, end, effectiveEnd, prevStart, prevEnd, rangeLabel } = useMemo(() => {
    const now = new Date()
    const todayStr = format(now, 'yyyy-MM-dd')
    let s: Date
    let e: Date = now
    let label = 'This month'

    if (range === 'specific' && specificMonth) {
      s = parseISO(specificMonth + '-01')
      e = endOfMonth(s)
      label = format(s, 'MMMM yyyy')
    } else if (range === 'custom' && customFrom && customTo) {
      const a = customFrom <= customTo ? customFrom : customTo
      const b = customFrom <= customTo ? customTo : customFrom
      s = parseISO(a)
      e = parseISO(b)
      label = `${shortDate(a)} – ${shortDate(b)}`
    } else if (range === 'month') {
      s = startOfMonth(now)
      label = format(now, 'MMMM yyyy')
    } else if (range === 'quarter') {
      s = startOfQuarter(now)
      label = 'This quarter'
    } else if (range === 'year') {
      s = startOfYear(now)
      label = format(now, 'yyyy')
    } else {
      const sortedDates = txs.map(t => t.date).sort()
      s = sortedDates.length ? parseISO(sortedDates[0]) : now
      label = 'All time'
    }

    const startStr = format(s, 'yyyy-MM-dd')
    const endStr = format(e, 'yyyy-MM-dd')
    const effEndStr = endStr < todayStr ? endStr : todayStr
    const effEndDate = parseISO(effEndStr)
    const span = Math.max(1, differenceInDays(effEndDate >= s ? effEndDate : s, s) + 1)

    return {
      start: startStr,
      end: endStr,
      effectiveEnd: effEndStr >= startStr ? effEndStr : startStr,
      prevEnd: format(subDays(s, 1), 'yyyy-MM-dd'),
      prevStart: format(subDays(s, span), 'yyyy-MM-dd'),
      rangeLabel: label
    }
  }, [range, specificMonth, customFrom, customTo, txs])

  const curTxs = useMemo(() => txs.filter(t => t.date >= start && t.date <= end), [txs, start, end])
  const prevTxs = useMemo(
    () => (range === 'all' ? [] : txs.filter(t => t.date >= prevStart && t.date <= prevEnd)),
    [txs, prevStart, prevEnd, range]
  )

  const totals = periodTotals(curTxs)
  const prevTotals = periodTotals(prevTxs)
  const savingsRate = totals.income > 0 ? Math.round((totals.net / totals.income) * 100) : null
  const ruleInsights = useMemo(() => buildInsights(curTxs, prevTxs, categories, fmt), [curTxs, prevTxs, categories, fmt])

  const incomeDelta = prevTotals.income > 0 && range !== 'all'
    ? Math.round(((totals.income - prevTotals.income) / prevTotals.income) * 100)
    : null
  const expenseDelta = prevTotals.expense > 0 && range !== 'all'
    ? Math.round(((totals.expense - prevTotals.expense) / prevTotals.expense) * 100)
    : null

  // Daily/period trend
  const trend = useMemo(() => {
    const daySpan = differenceInDays(parseISO(effectiveEnd), parseISO(start))
    const byDay = range === 'month' || range === 'specific' || (range === 'custom' && daySpan <= 62)
    const map = new Map<string, { income: number; expense: number }>()
    const endDate = parseISO(end)
    if (byDay) {
      let d = parseISO(start)
      while (d <= endDate) {
        map.set(format(d, 'yyyy-MM-dd'), { income: 0, expense: 0 })
        d = addDays(d, 1)
      }
    } else {
      let d = startOfMonth(parseISO(start))
      while (d <= endDate) {
        map.set(format(d, 'yyyy-MM'), { income: 0, expense: 0 })
        d = addMonths(d, 1)
      }
    }
    for (const t of curTxs) {
      const key = byDay ? t.date : t.date.slice(0, 7)
      const slot = map.get(key)
      if (!slot) continue
      if (t.type === 'income') slot.income += Number(t.amount)
      if (t.type === 'expense') slot.expense += Number(t.amount)
    }
    let runningNet = 0
    return [...map.entries()].map(([k, v]) => {
      runningNet += v.income - v.expense
      return {
        label: byDay ? format(parseISO(k), 'd MMM') : format(parseISO(k + '-01'), 'MMM yy'),
        income: Math.round(v.income * 100) / 100,
        expense: Math.round(v.expense * 100) / 100,
        netCumulative: Math.round(runningNet * 100) / 100
      }
    })
  }, [curTxs, range, start, end, effectiveEnd])

  const catMap = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories])
  const accMap = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])

  const periodSpendExclInvest = useMemo(
    () =>
      curTxs
        .filter(t => t.type === 'expense' && !isInvestmentCategory(t.category_id ? catMap.get(t.category_id) : null))
        .reduce((s, t) => s + Number(t.amount), 0),
    [curTxs, catMap]
  )

  const periodInvested = useMemo(
    () =>
      curTxs
        .filter(t => t.type === 'expense' && isInvestmentCategory(t.category_id ? catMap.get(t.category_id) : null))
        .reduce((s, t) => s + Number(t.amount), 0),
    [curTxs, catMap]
  )

  const effectiveSavingsRate =
    totals.income > 0 ? Math.round(((totals.income - periodSpendExclInvest) / totals.income) * 100) : null

  // Category donut for current period (excluding investment categories so it reflects true spending)
  const donut = useMemo(() => {
    const m = expenseByCategory(
      curTxs.filter(t => t.type === 'expense' && !isInvestmentCategory(t.category_id ? catMap.get(t.category_id) : null))
    )
    return [...m.entries()]
      .map(([id, value]) => {
        const c = catMap.get(id)
        return {
          id,
          name: c?.name || 'Uncategorized',
          value: Math.round(value * 100) / 100,
          color: c?.color || '#9b937f',
          icon: c?.icon || '✨'
        }
      })
      .sort((a, b) => b.value - a.value)
  }, [curTxs, catMap])

  const donutDisplay = useMemo(() => {
    if (donut.length <= 8) return donut
    const rest = donut.slice(7).reduce((s, r) => s + r.value, 0)
    return [...donut.slice(0, 7), { id: '__other__', name: 'Other', value: rest, color: '#9b937f', icon: '✨' }]
  }, [donut])

  // Spending Pace (single month / <=45d) OR Monthly Cashflow (Q/Y/All)
  const daySpanAll = Math.max(1, differenceInDays(parseISO(end), parseISO(start)) + 1)
  const isShortPaceView = range === 'month' || range === 'specific' || (range === 'custom' && daySpanAll <= 45)

  const totalMonthlyBudget = useMemo(
    () => budgets.reduce((s, b) => s + Number(b.amount), 0),
    [budgets]
  )

  const budgetedCategoryIds = useMemo(
    () => new Set(budgets.map(b => b.category_id)),
    [budgets]
  )

  const budgetedPeriodSpend = useMemo(
    () =>
      budgetedCategoryIds.size === 0
        ? periodSpendExclInvest
        : curTxs
            .filter(t => t.type === 'expense' && t.category_id && budgetedCategoryIds.has(t.category_id))
            .reduce((s, t) => s + Number(t.amount), 0),
    [budgetedCategoryIds, curTxs, periodSpendExclInvest]
  )

  const paceSeries = useMemo(() => {
    if (!isShortPaceView) return []
    const byDay = new Map<string, number>()
    let d = parseISO(start)
    const endDate = range === 'month' || range === 'specific' ? endOfMonth(d) : parseISO(end)
    while (d <= endDate) {
      byDay.set(format(d, 'yyyy-MM-dd'), 0)
      d = addDays(d, 1)
    }
    const restrictToBudgets = totalMonthlyBudget > 0 && budgetedCategoryIds.size > 0
    for (const t of curTxs) {
      if (t.type !== 'expense') continue
      if (restrictToBudgets) {
        if (!t.category_id || !budgetedCategoryIds.has(t.category_id)) continue
      } else if (isInvestmentCategory(t.category_id ? catMap.get(t.category_id) : null)) {
        continue
      }
      if (byDay.has(t.date)) byDay.set(t.date, (byDay.get(t.date) || 0) + Number(t.amount))
    }
    const totalDays = Math.max(1, byDay.size)
    const targetTotal = totalMonthlyBudget > 0 ? totalMonthlyBudget : prevTotals.expense > 0 ? prevTotals.expense : periodSpendExclInvest
    let running = 0
    return [...byDay.entries()].map(([date, val], i) => {
      running += val
      const isFuture = date > effectiveEnd
      return {
        date,
        label: format(parseISO(date), 'd MMM'),
        actual: isFuture ? null : Math.round(running * 100) / 100,
        target: Math.round(((targetTotal * (i + 1)) / totalDays) * 100) / 100
      }
    })
  }, [isShortPaceView, range, start, end, effectiveEnd, curTxs, catMap, totalMonthlyBudget, budgetedCategoryIds, prevTotals.expense, periodSpendExclInvest])

  const splitsSummary = useMemo(() => {
    const byPerson = new Map<string, number>()
    let totalOwed = 0
    let unsettledSplitsCount = 0
    for (const s of splits) {
      let hasPending = false
      for (const sh of s.shares || []) {
        if (!sh.settled && Number(sh.amount) > 0) {
          hasPending = true
          const amt = Number(sh.amount)
          totalOwed += amt
          byPerson.set(sh.person, (byPerson.get(sh.person) || 0) + amt)
        }
      }
      if (hasPending) unsettledSplitsCount += 1
    }
    return {
      totalOwed: Math.round(totalOwed * 100) / 100,
      unsettledSplitsCount,
      people: [...byPerson.entries()].sort((a, b) => b[1] - a[1])
    }
  }, [splits])

  const paceStats = useMemo(() => {
    if (!isShortPaceView || paceSeries.length === 0) return null
    const targetTotal = paceSeries[paceSeries.length - 1].target
    const todayPoint = [...paceSeries].reverse().find(p => p.actual !== null) || paceSeries[0]
    const targetToday = todayPoint?.target ?? 0
    const actualToday = todayPoint?.actual ?? 0
    const totalDays = paceSeries.length
    const elapsedDays = paceSeries.filter(p => p.actual !== null).length
    const remainingDays = Math.max(1, totalDays - elapsedDays)
    const remainingBudget = targetTotal - actualToday
    return {
      targetTotal,
      targetToday,
      actualToday,
      diff: actualToday - targetToday,
      remainingBudget,
      dailyAllowance: remainingBudget > 0 ? remainingBudget / remainingDays : 0,
      remainingDays
    }
  }, [isShortPaceView, paceSeries])

  const monthlyCashflow = useMemo(() => {
    if (isShortPaceView) return []
    const buckets = new Map<string, { income: number; spending: number; invested: number }>()
    let d = startOfMonth(parseISO(start))
    const endDate = parseISO(end)
    while (d <= endDate) {
      buckets.set(format(d, 'yyyy-MM'), { income: 0, spending: 0, invested: 0 })
      d = addMonths(d, 1)
    }
    for (const t of curTxs) {
      const m = t.date.slice(0, 7)
      const slot = buckets.get(m)
      if (!slot) continue
      const amt = Number(t.amount)
      if (t.type === 'income') slot.income += amt
      else if (t.type === 'expense') {
        if (isInvestmentCategory(t.category_id ? catMap.get(t.category_id) : null)) slot.invested += amt
        else slot.spending += amt
      }
    }
    return [...buckets.entries()].slice(-12).map(([m, v]) => ({
      label: format(parseISO(m + '-01'), 'MMM yy'),
      income: Math.round(v.income * 100) / 100,
      spending: Math.round(v.spending * 100) / 100,
      invested: Math.round(v.invested * 100) / 100
    }))
  }, [isShortPaceView, start, end, curTxs, catMap])

  // Account outflow & inflow breakdown
  const accountFlow = useMemo(() => {
    const m = new Map<string, { id: string; name: string; icon: string; color: string; outflow: number; inflow: number; count: number }>()
    for (const t of curTxs) {
      if (t.type === 'transfer') continue
      const acc = accMap.get(t.account_id)
      if (!acc) continue
      const slot = m.get(acc.id) || {
        id: acc.id,
        name: acc.name,
        icon: acc.icon,
        color: acc.color,
        outflow: 0,
        inflow: 0,
        count: 0
      }
      if (t.type === 'expense') slot.outflow += Number(t.amount)
      if (t.type === 'income') slot.inflow += Number(t.amount)
      slot.count += 1
      m.set(acc.id, slot)
    }
    return [...m.values()].sort((a, b) => b.outflow - a.outflow || b.inflow - a.inflow)
  }, [curTxs, accMap])

  // Budget status in selected period
  const budgetComparison = useMemo(() => {
    return budgets
      .map(b => {
        const cat = catMap.get(b.category_id)
        const spent = curTxs
          .filter(t => t.type === 'expense' && t.category_id === b.category_id)
          .reduce((s, t) => s + Number(t.amount), 0)
        return {
          id: b.id,
          name: cat?.name || 'Category',
          icon: cat?.icon || '✨',
          color: cat?.color || 'var(--accent)',
          spent: Math.round(spent * 100) / 100,
          limit: Number(b.amount),
          usage: spent / Math.max(1, Number(b.amount))
        }
      })
      .sort((a, b) => b.usage - a.usage)
  }, [budgets, catMap, curTxs])

  // Top payees (case-insensitive grouping with primary category + concentration, excluding investment transfers)
  const topMerchants = useMemo(() => {
    const m = new Map<string, { name: string; total: number; count: number; cats: Map<string, number> }>()
    for (const t of curTxs) {
      if (t.type !== 'expense') continue
      if (isInvestmentCategory(t.category_id ? catMap.get(t.category_id) : null)) continue
      const raw = (t.note || '').trim()
      if (!raw) continue
      const key = raw.toLowerCase()
      const curSlot = m.get(key) || { name: raw, total: 0, count: 0, cats: new Map() }
      const amt = Number(t.amount)
      curSlot.total += amt
      curSlot.count += 1
      const cId = t.category_id || '__none__'
      curSlot.cats.set(cId, (curSlot.cats.get(cId) || 0) + amt)
      m.set(key, curSlot)
    }
    return [...m.values()]
      .sort((a, b) => b.total - a.total)
      .slice(0, 6)
      .map(item => {
        const topCatId = [...item.cats.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
        const cat = topCatId && topCatId !== '__none__' ? catMap.get(topCatId) : undefined
        return {
          name: item.name,
          total: Math.round(item.total * 100) / 100,
          count: item.count,
          avg: item.total / item.count,
          categoryName: cat?.name || 'Uncategorized',
          categoryIcon: cat?.icon || '✨',
          categoryColor: cat?.color || '#64748b'
        }
      })
  }, [curTxs, catMap])

  const topPayeesSharePct = useMemo(() => {
    if (periodSpendExclInvest <= 0 || topMerchants.length === 0) return 0
    const sum = topMerchants.slice(0, 5).reduce((s, m) => s + m.total, 0)
    return Math.round((sum / periodSpendExclInvest) * 100)
  }, [topMerchants, periodSpendExclInvest])

  // Average daily spend & pace (fixed to use effectiveEnd)
  const periodDays = Math.max(1, differenceInDays(parseISO(effectiveEnd), parseISO(start)) + 1)
  const avgDaily = periodSpendExclInvest / periodDays
  const monthPace = useMemo(() => {
    if (range !== 'month') return null
    const monthStart = startOfMonth(new Date())
    const daysIntoMonth = differenceInDays(new Date(), monthStart) + 1
    const daysInMonth = differenceInDays(addMonths(monthStart, 1), monthStart)
    const projected = (periodSpendExclInvest / Math.max(1, daysIntoMonth)) * daysInMonth
    return {
      projected,
      vsPrev: prevTotals.expense > 0 ? ((projected - prevTotals.expense) / prevTotals.expense) * 100 : null
    }
  }, [range, periodSpendExclInvest, prevTotals.expense])

  // Build financial digest for Nemotron AI
  const digest = useMemo(
    () =>
      buildFinancialDigest({
        rangeLabel,
        start,
        end,
        effectiveEnd,
        prevStart: range === 'all' ? null : prevStart,
        prevEnd: range === 'all' ? null : prevEnd,
        curTxs,
        prevTxs,
        allTxs: txs,
        categories,
        accounts,
        budgets,
        recurringRules,
        currency: cur,
        locale: loc,
        projectedMonthEndSpend: monthPace ? monthPace.projected : null
      }),
    [
      rangeLabel,
      start,
      end,
      effectiveEnd,
      range,
      prevStart,
      prevEnd,
      txs,
      curTxs,
      prevTxs,
      categories,
      accounts,
      budgets,
      recurringRules,
      cur,
      loc,
      monthPace
    ]
  )

  const fingerprint = useMemo(() => buildDigestFingerprint(uid, digest, deepThinking), [uid, digest, deepThinking])

  const runAIAnalysis = useCallback(
    async (force = false) => {
      if (curTxs.length === 0) {
        setAiReport(null)
        setAiError(null)
        return
      }

      if (isGuest) {
        setAiReport(buildDemoAIReport(digest, fmt))
        setAiError(null)
        return
      }

      if (!force) {
        const cached = readCachedAIReport(fingerprint)
        if (cached) {
          setAiReport(cached)
          setAiError(null)
          return
        }
      }

      const token = session?.access_token
      if (!token) {
        setAiError('Sign in to generate live AI insights.')
        return
      }

      aiAbortRef.current?.abort()
      const controller = new AbortController()
      aiAbortRef.current = controller

      setAiLoading(true)
      setAiError(null)

      try {
        const report = await fetchAIInsights(digest, token, deepThinking, controller.signal)
        if (!controller.signal.aborted) {
          setAiReport(report)
          writeCachedAIReport(fingerprint, report)
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return
        setAiError(err instanceof Error ? err.message : 'Could not reach AI insights service.')
      } finally {
        if (!controller.signal.aborted) {
          setAiLoading(false)
        }
      }
    },
    [curTxs.length, isGuest, digest, fmt, fingerprint, session?.access_token, deepThinking]
  )

  useEffect(() => {
    setChatHistory([])
    setAskError(null)

    if (curTxs.length === 0) {
      setAiReport(null)
      return
    }

    if (isGuest) {
      setAiReport(buildDemoAIReport(digest, fmt))
      return
    }

    const cached = readCachedAIReport(fingerprint)
    if (cached) {
      setAiReport(cached)
      setAiError(null)
      return
    }

    const timer = setTimeout(() => {
      void runAIAnalysis(false)
    }, 450)

    return () => {
      clearTimeout(timer)
      aiAbortRef.current?.abort()
    }
  }, [fingerprint, curTxs.length, isGuest, Boolean(session?.access_token)])

  async function submitQuestion(qText: string) {
    const trimmed = qText.trim()
    if (!trimmed || askBusy) return

    if (isGuest) {
      requireAuth()
      return
    }

    const token = session?.access_token
    if (!token) {
      setAskError('Please sign in to ask AI questions.')
      return
    }

    setQuestion('')
    setAskError(null)
    setAskBusy(true)
    const nextHistory: ChatTurn[] = [...chatHistory, { role: 'user', content: trimmed }]
    setChatHistory(nextHistory)

    try {
      const queryMatches = buildQueryMatches(trimmed, curTxs, categories, accounts)
      const res = await askAIInsights(digest, trimmed, chatHistory, token, deepThinking, queryMatches)
      setChatHistory([...nextHistory, { role: 'assistant', content: res.answer }])
    } catch (err) {
      setAskError(err instanceof Error ? err.message : 'Could not get a response from Nemotron.')
    } finally {
      setAskBusy(false)
    }
  }

  const money = (v: unknown) => fmt(Number(v))
  const axisMoney = (v: unknown) => compactMoney(Number(v), cur, loc)

  if (txs.length === 0) {
    return (
      <div className="rise space-y-5">
        <h1 className="font-display text-2xl font-semibold">Insights</h1>
        <EmptyState
          icon="📊"
          title="Nothing to analyze yet"
          body="Once you log a few transactions, this page turns your data into real financial self-awareness."
        />
      </div>
    )
  }

  const drillCat = drillCatId ? categories.find(c => c.id === drillCatId) || null : null

  return (
    <div className="rise space-y-6">
      {/* Header + Date Filters */}
      <header className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold">Insights</h1>
            <p className="text-sm text-soft">
              {rangeLabel} · {curTxs.length.toLocaleString()} transaction{curTxs.length === 1 ? '' : 's'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              value={range === 'specific' ? 'month' : range}
              onChange={v => {
                setRange(v)
                setSpecificMonth('')
              }}
              options={[
                { value: 'month', label: 'M' },
                { value: 'quarter', label: 'Q' },
                { value: 'year', label: 'Y' },
                { value: 'all', label: 'All' },
                { value: 'custom', label: 'Custom' }
              ]}
            />
            {availableMonths.length > 0 && (
              <Select
                value={range === 'specific' ? specificMonth : ''}
                onChange={e => {
                  const v = e.target.value
                  if (v) {
                    setSpecificMonth(v)
                    setRange('specific')
                  } else {
                    setSpecificMonth('')
                    setRange('month')
                  }
                }}
                aria-label="Pick a month"
                className="!w-auto min-w-[140px]"
              >
                <option value="">Pick a month…</option>
                {availableMonths.map(m => (
                  <option key={m} value={m}>
                    {format(parseISO(m + '-01'), 'MMM yyyy')}
                  </option>
                ))}
              </Select>
            )}
          </div>
        </div>

        {range === 'custom' && (
          <Card className="!p-3.5">
            <div className="grid gap-3 sm:grid-cols-2 sm:max-w-md">
              <Field label="From date">
                <Input type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)} />
              </Field>
              <Field label="To date">
                <Input type="date" value={customTo} onChange={e => setCustomTo(e.target.value)} />
              </Field>
            </div>
          </Card>
        )}
      </header>

      {/* Compact Unified KPI Strip */}
      <Card className="!p-0 overflow-hidden">
        <div className="grid grid-cols-2 divide-y divide-line lg:grid-cols-4 lg:divide-x lg:divide-y-0">
          <div className="px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-soft">Income</span>
              {incomeDelta !== null && (
                <span className={cls('inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums', incomeDelta >= 0 ? 'text-pos' : 'text-neg')}>
                  {incomeDelta >= 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                  {Math.abs(incomeDelta)}%
                </span>
              )}
            </div>
            <p className="mt-1 font-display text-lg font-semibold tabular-nums text-pos sm:text-xl">{fmt(totals.income)}</p>
          </div>

          <div className="border-l border-line px-4 py-3.5 lg:border-l-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-soft">
                {periodInvested > 0 ? 'Spending (excl. invest)' : 'Spending'}
              </span>
              {expenseDelta !== null && (
                <span className={cls('inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums', expenseDelta <= 0 ? 'text-pos' : 'text-neg')}>
                  {expenseDelta > 0 ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                  {Math.abs(expenseDelta)}%
                </span>
              )}
            </div>
            <p className="mt-1 font-display text-lg font-semibold tabular-nums text-neg sm:text-xl">{fmt(periodSpendExclInvest)}</p>
          </div>

          <div className="px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-soft">
                {periodInvested > 0 ? 'Invested' : 'Net'}
              </span>
              {periodInvested > 0 ? (
                <span className="text-[11px] font-semibold text-accent">Added to net worth</span>
              ) : (
                range !== 'all' && prevTotals.net !== 0 && (
                  <span className="text-[11px] tabular-nums text-soft">Prev {compactMoney(prevTotals.net, cur, loc)}</span>
                )
              )}
            </div>
            <p className={cls('mt-1 font-display text-lg font-semibold tabular-nums sm:text-xl', periodInvested > 0 ? 'text-accent' : totals.net >= 0 ? 'text-ink' : 'text-neg')}>
              {fmt(periodInvested > 0 ? periodInvested : totals.net)}
            </p>
          </div>

          <div className="border-l border-line px-4 py-3.5 lg:border-l-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-soft">
                {periodInvested > 0 ? 'Save + invest rate' : 'Savings rate'}
              </span>
              <span className="text-[11px] text-soft">20%+ target</span>
            </div>
            <p className={cls('mt-1 font-display text-lg font-semibold tabular-nums sm:text-xl', effectiveSavingsRate !== null && effectiveSavingsRate >= 20 ? 'text-pos' : 'text-ink')}>
              {effectiveSavingsRate === null ? '—' : `${effectiveSavingsRate}%`}
            </p>
          </div>
        </div>

        {/* Compact Pace Micro-Strip */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line bg-surface2/45 px-4 py-2 text-xs text-soft">
          {periodInvested > 0 && (
            <span>
              Net cash <strong className={cls('font-semibold tabular-nums', totals.net >= 0 ? 'text-pos' : 'text-neg')}>{fmt(totals.net)}</strong>
            </span>
          )}
          <span>
            Daily avg <strong className="font-semibold tabular-nums text-ink">{fmt(avgDaily)}</strong>
            <span className="hidden sm:inline"> · median {fmt(digest.summary.medianDailySpend)}</span>
          </span>
          {monthPace ? (
            <span>
              Projected month-end <strong className="font-semibold tabular-nums text-ink">{fmt(monthPace.projected)}</strong>
              {monthPace.vsPrev !== null && (
                <span className={cls('ml-1 font-medium tabular-nums', monthPace.vsPrev > 0 ? 'text-neg' : 'text-pos')}>
                  ({monthPace.vsPrev > 0 ? '+' : ''}{Math.round(monthPace.vsPrev)}%)
                </span>
              )}
            </span>
          ) : (
            <span>
              No-spend days <strong className="font-semibold tabular-nums text-ink">{digest.summary.noSpendDays}</strong>
              {digest.summary.longestNoSpendStreak > 1 && ` (${digest.summary.longestNoSpendStreak}d streak)`}
            </span>
          )}
          <span className="tabular-nums">
            <strong className="font-semibold text-ink">{curTxs.length.toLocaleString()}</strong> entries ({digest.period.expenseCount} out · {digest.period.incomeCount} in)
          </span>
        </div>
      </Card>

      {/* AI Financial Intelligence (NVIDIA Nemotron 3.5 Super) */}
      <Card className="overflow-hidden border-line bg-gradient-to-br from-surface via-surface to-accent/[0.03]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-accentsoft px-2.5 py-0.5 text-xs font-semibold text-accent">
                <Sparkles className="h-3.5 w-3.5" />
                Nemotron 3.5 Super AI
              </span>
              <span className="text-xs text-soft">
                {rangeLabel} · {curTxs.length.toLocaleString()} tx analyzed
              </span>
              {aiReport?.isDemoPreview && (
                <span className="rounded-full border border-warn/40 bg-warn/10 px-2 py-0.5 text-[11px] font-medium text-warn">
                  Demo preview
                </span>
              )}
            </div>
            <h2 className="mt-1.5 font-display text-xl font-semibold">AI Financial Briefing</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isGuest && (
              <Segmented
                value={deepThinking ? 'deep' : 'fast'}
                onChange={v => setDeepThinking(v === 'deep')}
                options={[
                  { value: 'fast', label: 'Fast' },
                  { value: 'deep', label: 'Deep Think' }
                ]}
              />
            )}
            {isGuest ? (
              <Button type="button" variant="soft" className="!px-3.5 !py-2 text-xs" onClick={requireAuth}>
                Sign in for live AI
              </Button>
            ) : (
              <Button
                type="button"
                variant="soft"
                className="!px-3.5 !py-2 text-xs"
                disabled={aiLoading || curTxs.length === 0}
                onClick={() => void runAIAnalysis(true)}
              >
                {aiLoading ? 'Analyzing…' : aiReport ? '↻ Regenerate' : 'Analyze period'}
              </Button>
            )}
          </div>
        </div>

        {curTxs.length === 0 ? (
          <p className="mt-4 text-sm text-soft">
            No transactions fall inside this date filter. Pick another range to generate AI insights.
          </p>
        ) : aiLoading ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-center gap-3 rounded-xl border border-accent/25 bg-accentsoft/50 px-4 py-3 text-sm text-accent">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-accent/30 border-t-accent" />
              <span>
                Nemotron 3.5 Super is analyzing {curTxs.length.toLocaleString()} transactions for {rangeLabel}
                {deepThinking ? ' (Deep Think enabled)' : ''}…
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
              <Skeleton className="h-32" />
            </div>
          </div>
        ) : aiError ? (
          <div className="mt-4 rounded-xl border border-neg/30 bg-neg/5 p-4">
            <p className="break-words text-sm font-medium text-neg [overflow-wrap:anywhere]">{aiError}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button type="button" variant="soft" className="!px-3 !py-1.5 text-xs" onClick={() => void runAIAnalysis(true)}>
                Retry AI analysis
              </Button>
              <span className="text-xs text-soft">Showing deterministic metrics below in the meantime.</span>
            </div>
          </div>
        ) : aiReport ? (
          <div className="mt-5 space-y-5">
            {/* Headline + Score */}
            <div className="grid gap-4 rounded-2xl border border-line bg-surface2/60 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-soft">Period Summary</p>
                <p className="mt-1 break-words text-base font-medium leading-snug">{renderFormattedText(aiReport.headline)}</p>
                {aiReport.healthScore?.summary && (
                  <p className="mt-1.5 break-words text-xs text-soft">{renderFormattedText(aiReport.healthScore.summary)}</p>
                )}
              </div>
              {aiReport.healthScore && (
                <div className="flex min-w-0 items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 sm:min-w-[170px]">
                  <div
                    className={cls(
                      'grid h-12 w-12 shrink-0 place-items-center rounded-full font-display text-xl font-semibold',
                      aiReport.healthScore.score >= 75
                        ? 'bg-accentsoft text-pos'
                        : aiReport.healthScore.score >= 50
                          ? 'bg-warn/15 text-warn'
                          : 'bg-neg/15 text-neg'
                    )}
                  >
                    {aiReport.healthScore.score}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-soft">Health score</p>
                    <p className="break-words text-sm font-semibold">{aiReport.healthScore.label}</p>
                  </div>
                </div>
              )}
            </div>

            {/* Structured Insight Cards */}
            {aiReport.insights?.length > 0 && (
              <div className="grid gap-3 md:grid-cols-2">
                {aiReport.insights.map((item, idx) => (
                  <div
                    key={item.id || idx}
                    className={cls(
                      'flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border bg-surface p-4',
                      item.tone === 'neg'
                        ? 'border-neg/35'
                        : item.tone === 'warn'
                          ? 'border-warn/40'
                          : item.tone === 'pos'
                            ? 'border-accent/35'
                            : 'border-line'
                    )}
                  >
                    <div className="min-w-0">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span
                          className={cls(
                            'rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider',
                            item.tone === 'neg'
                              ? 'bg-neg/10 text-neg'
                              : item.tone === 'warn'
                                ? 'bg-warn/15 text-warn'
                                : item.tone === 'pos'
                                  ? 'bg-accentsoft text-pos'
                                  : 'bg-surface2 text-soft'
                          )}
                        >
                          {CATEGORY_BADGE[item.category] || item.category}
                        </span>
                      </div>
                      <h3 className="break-words text-sm font-semibold leading-snug">{item.title}</h3>
                      <p className="mt-1.5 break-words text-sm leading-relaxed text-soft">{renderFormattedText(item.detail)}</p>
                    </div>
                    {item.action && (
                      <div className="mt-3 min-w-0 break-words rounded-xl bg-surface2/70 px-3 py-2 text-xs">
                        <span className="font-semibold text-accent">Next step: </span>
                        <span className="text-ink">{renderFormattedText(item.action)}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Watchouts & Forecast */}
            {(aiReport.watchouts?.length > 0 || aiReport.forecast) && (
              <div className="grid gap-3 lg:grid-cols-2">
                {aiReport.watchouts?.length > 0 && (
                  <div className="min-w-0 overflow-hidden rounded-2xl border border-warn/30 bg-warn/5 p-4">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-warn">Watchouts & Leaks</p>
                    <ul className="space-y-2.5">
                      {aiReport.watchouts.map((w, i) => (
                        <li key={i} className="min-w-0 text-sm">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                            <span className="min-w-0 break-words font-semibold">{w.title}</span>
                            {w.impact && <span className="max-w-full break-words text-xs font-medium text-warn">{w.impact}</span>}
                          </div>
                          <p className="mt-0.5 break-words text-xs text-soft">{renderFormattedText(w.detail)}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {aiReport.forecast && (
                  <div className="min-w-0 overflow-hidden rounded-2xl border border-accent/25 bg-accentsoft/35 p-4">
                    <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-accent">Outlook & Target</p>
                    <p className="break-words text-sm leading-relaxed">{renderFormattedText(aiReport.forecast)}</p>
                  </div>
                )}
              </div>
            )}

            {/* Interactive Follow-Up Q&A */}
            <div className="border-t border-line pt-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-soft">
                Ask Tally AI about {rangeLabel}
              </p>
              <div className="mb-3 flex flex-wrap gap-1.5">
                {SUGGESTED_QUESTIONS.map(sq => (
                  <button
                    key={sq}
                    type="button"
                    disabled={askBusy}
                    onClick={() => void submitQuestion(sq)}
                    className="max-w-full rounded-full border border-line bg-surface2/70 px-3 py-1 text-left text-xs text-soft transition-colors hover:border-accent hover:text-ink disabled:opacity-50"
                  >
                    {sq}
                  </button>
                ))}
              </div>

              {chatHistory.length > 0 && (
                <div className="mb-3 space-y-2.5">
                  {chatHistory.map((turn, idx) => (
                    <div
                      key={idx}
                      className={cls(
                        'min-w-0 overflow-hidden rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-line break-words [overflow-wrap:anywhere]',
                        turn.role === 'user'
                          ? 'ml-auto max-w-[85%] bg-accentsoft text-ink'
                          : 'max-w-full border border-line bg-surface2/50 text-ink'
                      )}
                    >
                      <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wider text-soft">
                        {turn.role === 'user' ? 'You' : 'Nemotron AI'}
                      </span>
                      {renderFormattedText(turn.content)}
                    </div>
                  ))}
                  {askBusy && (
                    <div className="flex items-center gap-2 rounded-2xl border border-line bg-surface2/50 px-3.5 py-2.5 text-xs text-soft">
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-line border-t-accent" />
                      Thinking…
                    </div>
                  )}
                </div>
              )}

              {askError && <p className="mb-2 text-xs font-medium text-neg">{askError}</p>}

              <form
                onSubmit={e => {
                  e.preventDefault()
                  void submitQuestion(question)
                }}
                className="flex gap-2"
              >
                <Input
                  placeholder={isGuest ? 'Sign in to ask questions about your spending…' : 'Ask anything about this period’s spending…'}
                  value={question}
                  onChange={e => setQuestion(e.target.value)}
                  disabled={askBusy}
                />
                <Button type="submit" disabled={askBusy || (!question.trim() && !isGuest)} className="shrink-0">
                  {askBusy ? 'Asking…' : 'Ask'}
                </Button>
              </form>
            </div>
          </div>
        ) : null}
      </Card>

      {/* Quick rule-based snapshot cards (kept as lightweight secondary strip) */}
      {ruleInsights.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ruleInsights.slice(0, 3).map((ins, i) => (
            <Card key={i} className={cls('!p-4', ins.tone === 'neg' && 'border-neg/30', ins.tone === 'pos' && 'border-accent/30')}>
              <div className="flex items-start gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-surface2 text-base">{ins.icon}</span>
                <div>
                  <p className="text-sm font-semibold">{ins.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-soft">{ins.body}</p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Cashflow Pulse (Flow vs Cumulative Net) */}
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold">Cashflow pulse</h2>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-soft">
              {cashflowMode === 'flow' ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-pos" />
                    Income <strong className="font-semibold tabular-nums text-ink">{fmt(totals.income)}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-neg" />
                    Spending <strong className="font-semibold tabular-nums text-ink">{fmt(totals.expense)}</strong>
                  </span>
                </>
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-accent" />
                  Cumulative net <strong className="font-semibold tabular-nums text-ink">{fmt(totals.net)}</strong>
                </span>
              )}
            </div>
          </div>
          <Segmented
            value={cashflowMode}
            onChange={setCashflowMode}
            options={[
              { value: 'flow', label: 'Income vs Spend' },
              { value: 'net', label: 'Net Trend' }
            ]}
          />
        </div>

        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={trend} margin={{ left: 0, right: 8, top: 6 }}>
              <defs>
                <linearGradient id="gInc" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--positive)" stopOpacity={0.34} />
                  <stop offset="100%" stopColor="var(--positive)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gExp" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--negative)" stopOpacity={0.32} />
                  <stop offset="100%" stopColor="var(--negative)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gNet" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.38} />
                  <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--ink-soft)' }} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis tickFormatter={axisMoney} tick={{ fontSize: 11, fill: 'var(--ink-soft)' }} tickLine={false} axisLine={false} width={58} />
              <Tooltip content={<ChartTooltip fmt={fmt} />} />
              {cashflowMode === 'flow' ? (
                <>
                  <Area type="monotone" dataKey="income" stroke="var(--positive)" fill="url(#gInc)" strokeWidth={2.25} activeDot={{ r: 4, strokeWidth: 0 }} name="Income" />
                  <Area type="monotone" dataKey="expense" stroke="var(--negative)" fill="url(#gExp)" strokeWidth={2.25} activeDot={{ r: 4, strokeWidth: 0 }} name="Spending" />
                </>
              ) : (
                <>
                  <ReferenceLine y={0} stroke="var(--line)" strokeDasharray="4 4" />
                  <Area type="monotone" dataKey="netCumulative" stroke="var(--accent)" fill="url(#gNet)" strokeWidth={2.5} activeDot={{ r: 4, strokeWidth: 0 }} name="Cumulative Net" />
                </>
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Category breakdown — thin ring with live center readout & proportional bars */}
        <Card>
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="font-display text-lg font-semibold">Where it went</h2>
            <span className="text-xs text-soft">Tap a slice or row to drill in</span>
          </div>
          {donutDisplay.length === 0 ? (
            <p className="text-sm text-soft">No expenses in this period.</p>
          ) : (
            <>
              <div className="relative h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donutDisplay}
                      dataKey="value"
                      nameKey="name"
                      innerRadius="71%"
                      outerRadius="92%"
                      paddingAngle={2.5}
                      cornerRadius={4}
                      strokeWidth={0}
                      onMouseEnter={(_, idx) => setActiveSliceIdx(idx)}
                      onMouseLeave={() => setActiveSliceIdx(null)}
                      onClick={(d: { id?: string }) => d?.id && d.id !== '__other__' && setDrillCatId(d.id)}
                    >
                      {donutDisplay.map((d, i) => (
                        <Cell
                          key={i}
                          fill={d.color}
                          opacity={activeSliceIdx === null || activeSliceIdx === i ? 1 : 0.35}
                          style={{ cursor: d.id !== '__other__' ? 'pointer' : 'default', transition: 'opacity 150ms ease' }}
                        />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltip fmt={fmt} total={periodSpendExclInvest} />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
                  {activeSliceIdx !== null && donutDisplay[activeSliceIdx] ? (
                    <>
                      <span className="max-w-[140px] truncate text-[11px] font-semibold uppercase tracking-wider text-soft">
                        {donutDisplay[activeSliceIdx].name}
                      </span>
                      <span className="mt-0.5 font-display text-xl font-semibold tabular-nums text-ink">
                        {compactMoney(donutDisplay[activeSliceIdx].value, cur, loc)}
                      </span>
                      <span className="text-xs font-medium tabular-nums text-accent">
                        {periodSpendExclInvest ? Math.round((donutDisplay[activeSliceIdx].value / periodSpendExclInvest) * 100) : 0}% of spend
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-soft">Consumption</span>
                      <span className="mt-0.5 font-display text-xl font-semibold tabular-nums text-ink">
                        {compactMoney(periodSpendExclInvest, cur, loc)}
                      </span>
                      <span className="text-xs text-soft">{donut.length} categories</span>
                    </>
                  )}
                </div>
              </div>

              <div className="mt-3 space-y-2">
                {donutDisplay.map((d, i) => {
                  const pct = periodSpendExclInvest ? Math.round((d.value / periodSpendExclInvest) * 100) : 0
                  return (
                    <button
                      key={i}
                      onMouseEnter={() => setActiveSliceIdx(i)}
                      onMouseLeave={() => setActiveSliceIdx(null)}
                      onClick={() => d.id !== '__other__' && setDrillCatId(d.id)}
                      disabled={d.id === '__other__'}
                      className={cls(
                        'block w-full rounded-xl px-2.5 py-2 text-left transition-colors',
                        d.id !== '__other__' && 'cursor-pointer hover:bg-surface2/75',
                        drillCatId === d.id && 'bg-surface2'
                      )}
                    >
                      <div className="mb-1.5 flex items-center gap-2 text-sm">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: d.color }} />
                        <span className="flex-1 truncate font-medium">
                          {d.icon} {d.name}
                        </span>
                        <span className="tabular-nums font-semibold text-ink">{fmt(d.value)}</span>
                        <span className="w-9 text-right text-xs font-medium tabular-nums text-soft">{pct}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface2">
                        <div className="h-full rounded-full transition-all duration-300" style={{ width: `${pct}%`, background: d.color }} />
                      </div>
                    </button>
                  )
                })}
              </div>
            </>
          )}
        </Card>

        {/* Spending Pace (short view) OR Monthly Cashflow Breakdown (multi-month view) */}
        <Card className="flex flex-col">
          <div>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-semibold">
                  {isShortPaceView ? 'Spending pace' : 'Monthly breakdown'}
                </h2>
                <p className="text-xs text-soft">
                  {isShortPaceView
                    ? totalMonthlyBudget > 0
                      ? `${budgets.length} budgeted ${budgets.length === 1 ? 'category' : 'categories'} vs ${fmt(totalMonthlyBudget)} limit`
                      : 'Full-month pace against prior spend'
                    : 'Income, consumption spending, and investments by month'}
                </p>
              </div>
              {isShortPaceView && totalMonthlyBudget > 0 && (
                <span
                  className={cls(
                    'rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums',
                    budgetedPeriodSpend > totalMonthlyBudget ? 'bg-neg/15 text-neg' : 'bg-pos/15 text-pos'
                  )}
                >
                  {Math.round((budgetedPeriodSpend / totalMonthlyBudget) * 100)}% of budget
                </span>
              )}
            </div>
            <div className="mb-3 flex flex-wrap items-center gap-3 text-[11px] text-soft">
              {isShortPaceView ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-neg" />
                    {totalMonthlyBudget > 0 ? `Budgeted spend (${fmt(budgetedPeriodSpend)})` : 'Cumulative spend'}
                  </span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-accent" /> Target pace</span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-pos" /> Income</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-neg" /> Spending</span>
                  {periodInvested > 0 && (
                    <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-accent" /> Invested</span>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="min-h-[250px] flex-1">
            <ResponsiveContainer width="100%" height="100%">
              {isShortPaceView ? (
                <AreaChart data={paceSeries} margin={{ left: 0, right: 8, top: 6 }}>
                  <defs>
                    <linearGradient id="gPace" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--negative)" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="var(--negative)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--ink-soft)' }} tickLine={false} axisLine={false} minTickGap={22} />
                  <YAxis tickFormatter={axisMoney} tick={{ fontSize: 11, fill: 'var(--ink-soft)' }} tickLine={false} axisLine={false} width={58} />
                  <Tooltip content={<ChartTooltip fmt={fmt} />} />
                  <Area type="monotone" dataKey="target" stroke="var(--accent)" strokeDasharray="4 4" fill="transparent" strokeWidth={1.75} name="Pace target" />
                  <Area type="monotone" dataKey="actual" stroke="var(--negative)" fill="url(#gPace)" strokeWidth={2.25} connectNulls={false} name="Cumulative spend" />
                </AreaChart>
              ) : (
                <BarChart data={monthlyCashflow} margin={{ left: 0, right: 8, top: 6 }}>
                  <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--ink-soft)' }} tickLine={false} axisLine={false} />
                  <YAxis tickFormatter={axisMoney} tick={{ fontSize: 11, fill: 'var(--ink-soft)' }} tickLine={false} axisLine={false} width={58} />
                  <Tooltip content={<ChartTooltip fmt={fmt} />} cursor={{ fill: 'var(--surface-2)', opacity: 0.45 }} />
                  <Bar dataKey="income" name="Income" fill="var(--positive)" radius={[5, 5, 0, 0]} />
                  <Bar dataKey="spending" name="Spending" fill="var(--negative)" radius={[5, 5, 0, 0]} />
                  {periodInvested > 0 && (
                    <Bar dataKey="invested" name="Invested" fill="var(--accent)" radius={[5, 5, 0, 0]} />
                  )}
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>

          {isShortPaceView && paceStats && (
            <div className="mt-4 grid grid-cols-3 gap-2 border-t border-line pt-3 text-xs">
              <div>
                <p className="text-[11px] text-soft">Pace to date</p>
                <p className="mt-0.5 font-semibold tabular-nums text-ink">{fmt(paceStats.targetToday)}</p>
              </div>
              <div>
                <p className="text-[11px] text-soft">Status</p>
                <p className={cls('mt-0.5 font-semibold tabular-nums', paceStats.diff > 0 ? 'text-neg' : 'text-pos')}>
                  {paceStats.diff > 0 ? `${fmt(paceStats.diff)} ahead` : `${fmt(-paceStats.diff)} under`}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-soft">Left / day</p>
                <p className="mt-0.5 font-semibold tabular-nums text-ink">
                  {paceStats.remainingBudget > 0 ? fmt(paceStats.dailyAllowance) : fmt(0)}
                </p>
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Drill-in for a selected category */}
      {drillCat && (
        <CategoryDrill
          category={drillCat}
          allTxs={txs}
          onClose={() => setDrillCatId(null)}
          fmt={fmt}
          axisMoney={axisMoney}
        />
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Top Payees & Spend Concentration */}
        <Card>
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold">Top payees</h2>
              <p className="text-xs text-soft">
                {topMerchants.length > 0
                  ? `Top ${Math.min(5, topMerchants.length)} account for ${topPayeesSharePct}% of period spend`
                  : 'Notes and payees from your expenses'}
              </p>
            </div>
            {topMerchants.length > 0 && <span className="text-[11px] text-soft">Tap to view activity</span>}
          </div>
          {topMerchants.length === 0 ? (
            <p className="text-sm text-soft">Add notes to your expenses to see your most-visited payees and spend concentration.</p>
          ) : (
            <div className="space-y-2.5">
              {topMerchants.map((m, i) => {
                const maxMerchant = topMerchants[0]?.total || 1
                const share = periodSpendExclInvest > 0 ? Math.round((m.total / periodSpendExclInvest) * 100) : 0
                const barWidth = Math.max(6, Math.round((m.total / maxMerchant) * 100))
                return (
                  <Link
                    key={i}
                    to={`/transactions?q=${encodeURIComponent(m.name)}`}
                    className="group block rounded-xl border border-line/70 bg-surface2/40 p-3 transition-colors hover:border-accent/40 hover:bg-surface2/80"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-base"
                        style={{ backgroundColor: `${m.categoryColor}22`, border: `1px solid ${m.categoryColor}40` }}
                      >
                        {m.categoryIcon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-semibold text-ink">{m.name}</p>
                          <span className="shrink-0 rounded-md bg-surface px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-soft">
                            {m.count}×
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-soft">
                          {m.categoryName} · avg {fmt(m.avg)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 text-right">
                        <div>
                          <span className="block text-sm font-semibold tabular-nums text-ink">{fmt(m.total)}</span>
                          <span className="text-[11px] font-medium tabular-nums text-soft">{share}%</span>
                        </div>
                        <ChevronRight className="h-4 w-4 text-soft opacity-60 transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
                      </div>
                    </div>
                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-surface">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${barWidth}%`, backgroundColor: m.categoryColor }}
                      />
                    </div>
                  </Link>
                )
              })}
            </div>
          )}
        </Card>

        {/* Account Flow & Budgets */}
        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold">
                {flowTab === 'accounts' ? 'Where money flows' : 'Budget status'}
              </h2>
              <p className="text-xs text-soft">
                {flowTab === 'accounts'
                  ? 'Outflows and inflows by account · tap to inspect'
                  : 'Category spending vs monthly limits'}
              </p>
            </div>
            {budgetComparison.length > 0 && (
              <Segmented
                value={flowTab}
                onChange={setFlowTab}
                options={[
                  { value: 'accounts', label: 'Accounts' },
                  { value: 'budgets', label: 'Budgets' }
                ]}
              />
            )}
          </div>

          {flowTab === 'budgets' && budgetComparison.length > 0 ? (
            <div className="space-y-3">
              {budgetComparison.slice(0, 6).map(b => {
                const pct = Math.round(b.usage * 100)
                const barColor = b.usage > 1 ? 'var(--negative)' : b.usage >= 0.8 ? 'var(--warn)' : b.color
                return (
                  <div key={b.id} className="rounded-xl border border-line/70 bg-surface2/40 p-3">
                    <div className="mb-1.5 flex items-center justify-between text-sm">
                      <span className="font-medium">
                        {b.icon} {b.name}
                      </span>
                      <span className={cls('tabular-nums text-xs font-semibold', b.usage > 1 ? 'text-neg' : 'text-ink')}>
                        {fmt(b.spent)} / {fmt(b.limit)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${Math.min(100, pct)}%`, backgroundColor: barColor }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          ) : accountFlow.length === 0 ? (
            <p className="text-sm text-soft">No account activity in this period.</p>
          ) : (
            <div className="space-y-2.5">
              {accountFlow.map(a => {
                const maxOut = Math.max(1, ...accountFlow.map(x => x.outflow))
                const barPct = a.outflow > 0 ? Math.max(6, Math.round((a.outflow / maxOut) * 100)) : 0
                const share = totals.expense > 0 ? Math.round((a.outflow / totals.expense) * 100) : 0
                return (
                  <Link
                    key={a.id}
                    to={`/transactions?account=${a.id}`}
                    className="group block rounded-xl border border-line/70 bg-surface2/40 p-3 transition-colors hover:border-accent/40 hover:bg-surface2/80"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-base"
                        style={{ backgroundColor: `${a.color}22`, border: `1px solid ${a.color}40` }}
                      >
                        {a.icon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-ink">{a.name}</p>
                        <p className="text-xs text-soft">
                          {a.count} tx{a.inflow > 0 ? ` · +${fmt(a.inflow)} in` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 text-right">
                        <div>
                          <span className="block text-sm font-semibold tabular-nums text-ink">{fmt(a.outflow)}</span>
                          <span className="text-[11px] font-medium tabular-nums text-soft">{share}% out</span>
                        </div>
                        <ChevronRight className="h-4 w-4 text-soft opacity-60 transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
                      </div>
                    </div>
                    {barPct > 0 && (
                      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-surface">
                        <div className="h-full rounded-full transition-all duration-300" style={{ width: `${barPct}%`, backgroundColor: a.color }} />
                      </div>
                    )}
                  </Link>
                )
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Money Owed to You (Pending Splits Summary) */}
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-surface2 text-accent">
              <Users className="h-5 w-5" />
            </span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-soft">Money owed to you (Splits)</p>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-2.5">
                <p className={cls('font-display text-2xl font-semibold tabular-nums', splitsSummary.totalOwed > 0 ? 'text-pos' : 'text-ink')}>
                  {fmt(splitsSummary.totalOwed)}
                </p>
                <span className="text-xs text-soft">
                  {splitsSummary.totalOwed > 0
                    ? `across ${splitsSummary.people.length} ${splitsSummary.people.length === 1 ? 'person' : 'people'} · ${splitsSummary.unsettledSplitsCount} pending ${splitsSummary.unsettledSplitsCount === 1 ? 'split' : 'splits'}`
                    : splits.length > 0
                      ? 'All splits settled'
                      : 'No shared expenses logged yet'}
                </span>
              </div>
            </div>
          </div>
          <Link to="/splits" className="text-xs font-semibold text-accent hover:underline sm:text-sm">
            {splitsSummary.totalOwed > 0 ? 'Settle up →' : 'Open Splits →'}
          </Link>
        </div>

        {splitsSummary.people.length > 0 && (
          <div className="mt-3.5 flex flex-wrap gap-2 border-t border-line pt-3">
            {splitsSummary.people.map(([person, amt]) => (
              <Link
                key={person}
                to="/splits"
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface2/80 px-3 py-1 text-xs font-medium text-ink transition-colors hover:border-accent/40"
              >
                <span>{person}</span>
                <span className="font-semibold tabular-nums text-pos">{fmt(amt)}</span>
              </Link>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}

function ChartTooltip({
  active,
  payload,
  label,
  fmt,
  total
}: {
  active?: boolean
  payload?: { name?: string; value?: number; color?: string; payload?: { color?: string; count?: number } }[]
  label?: string
  fmt: (n: number) => string
  total?: number
}) {
  if (!active || !payload || payload.length === 0) return null
  return (
    <div className="rounded-xl border border-line bg-surface/95 px-3 py-2.5 text-xs shadow-2xl backdrop-blur-xl">
      {(label || payload[0]?.name) && (
        <p className="mb-1.5 font-semibold text-soft">{label || payload[0]?.name}</p>
      )}
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const val = Number(entry.value || 0)
          const dotColor = entry.color || entry.payload?.color || 'var(--accent)'
          const pct = total && total > 0 ? Math.round((val / total) * 100) : null
          return (
            <div key={idx} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-soft">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dotColor }} />
                {entry.name}
              </span>
              <span className="font-semibold tabular-nums text-ink">
                {fmt(val)}
                {pct !== null && <span className="ml-1 text-[11px] font-normal text-soft">({pct}%)</span>}
                {typeof entry.payload?.count === 'number' && (
                  <span className="ml-1 text-[11px] font-normal text-soft">· {entry.payload.count} tx</span>
                )}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function CategoryDrill({
  category,
  allTxs,
  onClose,
  fmt,
  axisMoney
}: {
  category: Category
  allTxs: Transaction[]
  onClose: () => void
  fmt: (n: number) => string
  axisMoney: (v: unknown) => string
}) {
  const months = 12
  const matchingTxs = useMemo(
    () => allTxs.filter(t => t.category_id === category.id && t.type === category.kind),
    [allTxs, category.id, category.kind]
  )

  const monthly = useMemo(() => {
    const map = new Map<string, number>()
    const now = new Date()
    for (let i = months - 1; i >= 0; i--) {
      const d = subMonths(startOfMonth(now), i)
      map.set(format(d, 'yyyy-MM'), 0)
    }
    for (const t of matchingTxs) {
      const key = t.date.slice(0, 7)
      if (map.has(key)) map.set(key, (map.get(key) || 0) + Number(t.amount))
    }
    return [...map.entries()].map(([k, v]) => ({
      label: format(parseISO(k + '-01'), 'MMM'),
      value: Math.round(v * 100) / 100
    }))
  }, [matchingTxs])

  const total = monthly.reduce((s, m) => s + m.value, 0)
  const avg = total / months
  const last = monthly[monthly.length - 1].value
  const prev = monthly[monthly.length - 2]?.value ?? 0
  const momChange = prev > 0 ? ((last - prev) / prev) * 100 : null

  const recent = useMemo(() => matchingTxs.slice(0, 6), [matchingTxs])

  return (
    <Card className="border-accent/30">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl text-2xl" style={{ background: category.color + '22' }}>
            {category.icon}
          </span>
          <div>
            <h2 className="font-display text-lg font-semibold">{category.name}</h2>
            <p className="text-xs text-soft">
              Last 12 months · <Link to={`/transactions?category=${category.id}`} className="text-accent hover:underline">View in Activity →</Link>
            </p>
          </div>
        </div>
        <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-full text-soft hover:bg-surface2 hover:text-ink" aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <p className="text-xs text-soft">12-mo total</p>
          <p className="mt-0.5 font-display text-lg font-semibold tabular-nums">{fmt(total)}</p>
        </div>
        <div>
          <p className="text-xs text-soft">Monthly avg</p>
          <p className="mt-0.5 font-display text-lg font-semibold tabular-nums">{fmt(avg)}</p>
        </div>
        <div>
          <p className="text-xs text-soft">This month</p>
          <p className="mt-0.5 font-display text-lg font-semibold tabular-nums">{fmt(last)}</p>
        </div>
        <div>
          <p className="text-xs text-soft">vs last month</p>
          <p className={cls('mt-0.5 font-display text-lg font-semibold tabular-nums', momChange === null ? '' : momChange > 0 ? 'text-neg' : 'text-pos')}>
            {momChange === null ? '—' : `${momChange > 0 ? '+' : ''}${Math.round(momChange)}%`}
          </p>
        </div>
      </div>

      <div className="h-52">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={monthly} margin={{ left: 0, right: 8 }}>
            <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--ink-soft)' }} tickLine={false} axisLine={false} />
            <YAxis tickFormatter={axisMoney} tick={{ fontSize: 11, fill: 'var(--ink-soft)' }} tickLine={false} axisLine={false} width={60} />
            <Tooltip content={<ChartTooltip fmt={fmt} />} cursor={{ fill: 'var(--surface-2)', opacity: 0.45 }} />
            <Bar dataKey="value" fill={category.color} radius={[6, 6, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {recent.length > 0 && (
        <div className="mt-5">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-soft">Recent transactions</p>
          <ul className="divide-y divide-line">
            {recent.map(t => (
              <li key={t.id} className="flex items-center justify-between py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm">{t.note || category.name}</p>
                  <p className="text-xs text-soft">{format(parseISO(t.date), 'd MMM yyyy')}</p>
                </div>
                <span className={cls('tabular-nums text-sm font-semibold', t.type === 'income' ? 'text-pos' : 'text-neg')}>
                  {fmt(Number(t.amount))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
