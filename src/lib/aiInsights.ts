import { differenceInDays, format, parseISO } from 'date-fns'
import type { Account, Budget, Category, RecurringRule, Transaction } from '../types'
import { isInvestmentCategory, totalNetWorthBreakdown } from './finance'
import { periodTotals } from './insights'

export interface AIInsightItem {
  id: string
  category: 'spending' | 'saving' | 'trend' | 'budget' | 'anomaly' | 'habit'
  tone: 'pos' | 'neg' | 'neutral' | 'warn'
  title: string
  detail: string
  action: string
}

export interface AIWatchoutItem {
  title: string
  detail: string
  impact: string
}

export interface AIInsightsReport {
  model: string
  generatedAt: string
  headline: string
  healthScore: {
    score: number
    label: string
    summary: string
  }
  insights: AIInsightItem[]
  watchouts: AIWatchoutItem[]
  forecast: string
  isDemoPreview?: boolean
}

export interface FinancialDigest {
  period: {
    label: string
    start: string
    end: string
    days: number
    comparisonStart: string | null
    comparisonEnd: string | null
    currency: string
    locale: string
    transactionCount: number
    expenseCount: number
    incomeCount: number
    transferCount: number
  }
  summary: {
    income: number
    expense: number
    trueConsumptionExpense: number
    investedThisPeriod: number
    net: number
    savingsRatePct: number | null
    effectiveSavingsAndInvestRatePct: number | null
    transfersTotal: number
    avgDailySpend: number
    medianDailySpend: number
    noSpendDays: number
    longestNoSpendStreak: number
    projectedMonthEndSpend: number | null
    prevIncome: number | null
    prevExpense: number | null
    prevNet: number | null
    incomeChangePct: number | null
    expenseChangePct: number | null
  }
  netWorthBreakdown: {
    accountsNetWorth: number
    categoryInvestmentsTotal: number
    totalNetWorth: number
  }
  categories: {
    name: string
    kind: 'expense' | 'income'
    isInvestment: boolean
    total: number
    prevTotal: number | null
    changePct: number | null
    sharePct: number | null
    txCount: number
    avgTicket: number
    monthlyBudget: number | null
    budgetUsagePct: number | null
  }[]
  frequentNotesByCategory: {
    note: string
    category: string
    isInvestment: boolean
    count: number
    total: number
    avgAmount: number
  }[]
  keywordClusters: {
    keyword: string
    count: number
    total: number
    sampleNotes: string[]
  }[]
  monthlySeries: {
    month: string
    income: number
    expense: number
    net: number
    savingsRatePct: number | null
  }[]
  weekdayPattern: {
    day: string
    total: number
    txCount: number
  }[]
  weekendSpendSharePct: number | null
  topMerchants: {
    name: string
    total: number
    count: number
    avgAmount: number
    shareOfExpensePct: number | null
    topCategory: string | null
  }[]
  largestExpenses: {
    date: string
    amount: number
    category: string
    account: string
    note: string | null
    tags: string[]
  }[]
  anomalousDays: {
    date: string
    total: number
    txCount: number
    topNote: string | null
  }[]
  topTags: {
    tag: string
    total: number
    count: number
  }[]
  recurringCommitments: {
    activeRules: number
    estimatedMonthlyExpense: number
    estimatedMonthlyIncome: number
    topItems: { note: string; amount: number; frequency: string }[]
  }
  accountsSummary: {
    name: string
    type: string
    inflow: number
    outflow: number
  }[]
  notableTransactions: {
    date: string
    type: string
    amount: number
    category: string | null
    note: string | null
  }[]
}

const r2 = (n: number) => Math.round(n * 100) / 100

function monthlyFactor(freq: RecurringRule['frequency'], interval: number): number {
  const step = Math.max(1, interval || 1)
  if (freq === 'daily') return 30 / step
  if (freq === 'weekly') return 4.33 / step
  if (freq === 'monthly') return 1 / step
  return 1 / (12 * step)
}

export function buildFinancialDigest(params: {
  rangeLabel: string
  start: string
  end: string
  effectiveEnd: string
  prevStart: string | null
  prevEnd: string | null
  curTxs: Transaction[]
  prevTxs: Transaction[]
  allTxs?: Transaction[]
  categories: Category[]
  accounts: Account[]
  budgets: Budget[]
  recurringRules: RecurringRule[]
  currency: string
  locale: string
  projectedMonthEndSpend: number | null
}): FinancialDigest {
  const {
    rangeLabel,
    start,
    end,
    effectiveEnd,
    prevStart,
    prevEnd,
    curTxs,
    prevTxs,
    allTxs,
    categories,
    accounts,
    budgets,
    recurringRules,
    currency,
    locale,
    projectedMonthEndSpend
  } = params

  const catMap = new Map(categories.map(c => [c.id, c]))
  const accMap = new Map(accounts.map(a => [a.id, a]))
  const budgetMap = new Map(budgets.map(b => [b.category_id, Number(b.amount)]))
  const nw = totalNetWorthBreakdown(accounts, allTxs || curTxs, categories)

  const days = Math.max(1, differenceInDays(parseISO(effectiveEnd), parseISO(start)) + 1)
  const curTotals = periodTotals(curTxs)
  const hasPrev = Boolean(prevStart && prevEnd && prevTxs.length > 0)
  const prevTotals = periodTotals(prevTxs)

  const allOutflows = curTxs.filter(t => t.type === 'expense')
  const investmentOutflows = allOutflows.filter(t => isInvestmentCategory(t.category_id ? catMap.get(t.category_id) : null))
  const expenses = allOutflows.filter(t => !isInvestmentCategory(t.category_id ? catMap.get(t.category_id) : null))
  const investedThisPeriod = investmentOutflows.reduce((s, t) => s + Number(t.amount), 0)
  const trueConsumptionExpense = expenses.reduce((s, t) => s + Number(t.amount), 0)
  const incomes = curTxs.filter(t => t.type === 'income')
  const transfers = curTxs.filter(t => t.type === 'transfer')
  const transfersTotal = transfers.reduce((s, t) => s + Number(t.amount), 0)

  // Daily expense map for median, anomalies, and no-spend streaks
  const byDay = new Map<string, { total: number; count: number; topAmt: number; topNote: string | null }>()
  for (const t of expenses) {
    const amt = Number(t.amount)
    const slot = byDay.get(t.date) || { total: 0, count: 0, topAmt: 0, topNote: null }
    slot.total += amt
    slot.count += 1
    if (amt >= slot.topAmt) {
      slot.topAmt = amt
      slot.topNote = t.note || (t.category_id ? catMap.get(t.category_id)?.name || null : null)
    }
    byDay.set(t.date, slot)
  }

  const dailyTotals = [...byDay.values()].map(v => v.total).sort((a, b) => a - b)
  const medianDailySpend = dailyTotals.length
    ? dailyTotals[Math.floor(dailyTotals.length / 2)]
    : 0

  // Longest no-spend streak in period
  let longestNoSpendStreak = 0
  let curStreak = 0
  const startDate = parseISO(start)
  for (let i = 0; i < days && i < 1500; i++) {
    const d = new Date(startDate)
    d.setDate(startDate.getDate() + i)
    const iso = format(d, 'yyyy-MM-dd')
    if (!byDay.has(iso)) {
      curStreak += 1
      if (curStreak > longestNoSpendStreak) longestNoSpendStreak = curStreak
    } else {
      curStreak = 0
    }
  }
  const noSpendDays = Math.max(0, days - byDay.size)

  // Anomalous spending days (> mean + 1.8 SD)
  let anomalousDays: FinancialDigest['anomalousDays'] = []
  if (dailyTotals.length >= 6) {
    const mean = dailyTotals.reduce((a, b) => a + b, 0) / dailyTotals.length
    const sd = Math.sqrt(dailyTotals.reduce((a, b) => a + (b - mean) ** 2, 0) / dailyTotals.length)
    if (sd > 0) {
      anomalousDays = [...byDay.entries()]
        .filter(([, v]) => v.total > mean + 1.8 * sd)
        .sort((a, b) => b[1].total - a[1].total)
        .slice(0, 6)
        .map(([date, v]) => ({ date, total: r2(v.total), txCount: v.count, topNote: v.topNote }))
    }
  }

  // Category aggregation (both expense and income, distinguishing investment categories)
  const curCatStats = new Map<
    string,
    { kind: 'expense' | 'income'; name: string; isInvestment: boolean; total: number; count: number; budget: number | null }
  >()
  for (const t of curTxs) {
    if (t.type === 'transfer') continue
    const cat = t.category_id ? catMap.get(t.category_id) : undefined
    const isInvest = t.type === 'expense' && isInvestmentCategory(cat)
    const key = `${t.type}:${t.category_id || 'uncategorized'}`
    const slot = curCatStats.get(key) || {
      kind: t.type,
      name: cat?.name || 'Uncategorized',
      isInvestment: isInvest,
      total: 0,
      count: 0,
      budget: t.category_id && t.type === 'expense' ? (budgetMap.get(t.category_id) ?? null) : null
    }
    slot.total += Number(t.amount)
    slot.count += 1
    curCatStats.set(key, slot)
  }

  const prevCatTotals = new Map<string, number>()
  for (const t of prevTxs) {
    if (t.type === 'transfer') continue
    const key = `${t.type}:${t.category_id || 'uncategorized'}`
    prevCatTotals.set(key, (prevCatTotals.get(key) || 0) + Number(t.amount))
  }

  const categoriesOut = [...curCatStats.entries()]
    .map(([key, v]) => {
      const prevTotal = hasPrev ? r2(prevCatTotals.get(key) || 0) : null
      const changePct = prevTotal !== null && prevTotal > 0 ? Math.round(((v.total - prevTotal) / prevTotal) * 100) : null
      const denom = v.kind === 'expense' ? (v.isInvestment ? curTotals.expense : trueConsumptionExpense) : curTotals.income
      const sharePct = denom > 0 ? Math.round((v.total / denom) * 1000) / 10 : null
      const budgetUsagePct = v.budget && v.budget > 0 ? Math.round((v.total / v.budget) * 100) : null
      return {
        name: v.name,
        kind: v.kind,
        isInvestment: v.isInvestment,
        total: r2(v.total),
        prevTotal,
        changePct,
        sharePct,
        txCount: v.count,
        avgTicket: r2(v.total / Math.max(1, v.count)),
        monthlyBudget: v.budget ? r2(v.budget) : null,
        budgetUsagePct
      }
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 20)

  // Frequent (note, category) habits across period
  const noteCatMap = new Map<
    string,
    { note: string; category: string; isInvestment: boolean; count: number; total: number }
  >()
  for (const t of allOutflows) {
    const raw = (t.note || '').trim()
    if (!raw) continue
    const cat = t.category_id ? catMap.get(t.category_id) : undefined
    const catName = cat?.name || 'Uncategorized'
    const isInvest = isInvestmentCategory(cat)
    const key = `${catName.toLowerCase()}::${raw.toLowerCase()}`
    const slot = noteCatMap.get(key) || {
      note: raw,
      category: catName,
      isInvestment: isInvest,
      count: 0,
      total: 0
    }
    slot.count += 1
    slot.total += Number(t.amount)
    noteCatMap.set(key, slot)
  }
  const frequentNotesByCategory = [...noteCatMap.values()]
    .sort((a, b) => b.count - a.count || b.total - a.total)
    .slice(0, 20)
    .map(n => ({
      note: n.note,
      category: n.category,
      isInvestment: n.isInvestment,
      count: n.count,
      total: r2(n.total),
      avgAmount: r2(n.total / n.count)
    }))

  // Token-level keyword clusters across all notes (e.g. groups "Biryani", "Chicken Biryani", "Veg Biryani")
  const NOTE_STOP_WORDS = new Set([
    'for', 'and', 'the', 'from', 'with', 'via', 'paid', 'payment', 'bill', 'order', 'online', 'cash', 'card', 'upi', 'to', 'at', 'in', 'of', 'on'
  ])
  const kwMap = new Map<string, { count: number; total: number; samples: Set<string> }>()
  for (const t of allOutflows) {
    const raw = (t.note || '').trim()
    if (!raw) continue
    const tokens = [...new Set(raw.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !NOTE_STOP_WORDS.has(w) && !/^\d+$/.test(w)))]
    const amt = Number(t.amount)
    for (const tok of tokens) {
      const slot = kwMap.get(tok) || { count: 0, total: 0, samples: new Set<string>() }
      slot.count += 1
      slot.total += amt
      if (slot.samples.size < 4) slot.samples.add(raw)
      kwMap.set(tok, slot)
    }
  }
  const keywordClusters = [...kwMap.entries()]
    .filter(([, v]) => v.count >= 2)
    .sort((a, b) => b[1].total - a[1].total || b[1].count - a[1].count)
    .slice(0, 18)
    .map(([keyword, v]) => ({
      keyword,
      count: v.count,
      total: r2(v.total),
      sampleNotes: [...v.samples]
    }))

  // Monthly series
  const monthBuckets = new Map<string, { income: number; expense: number }>()
  for (const t of curTxs) {
    const m = t.date.slice(0, 7)
    const slot = monthBuckets.get(m) || { income: 0, expense: 0 }
    if (t.type === 'income') slot.income += Number(t.amount)
    if (t.type === 'expense') slot.expense += Number(t.amount)
    monthBuckets.set(m, slot)
  }
  const monthlySeries = [...monthBuckets.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-24)
    .map(([month, v]) => ({
      month,
      income: r2(v.income),
      expense: r2(v.expense),
      net: r2(v.income - v.expense),
      savingsRatePct: v.income > 0 ? Math.round(((v.income - v.expense) / v.income) * 100) : null
    }))

  // Weekday pattern
  const weekdayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const weekdaySums = [0, 0, 0, 0, 0, 0, 0]
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0]
  for (const t of expenses) {
    const idx = (parseISO(t.date).getDay() + 6) % 7
    weekdaySums[idx] += Number(t.amount)
    weekdayCounts[idx] += 1
  }
  const weekendSpend = weekdaySums[5] + weekdaySums[6]
  const weekendSpendSharePct = trueConsumptionExpense > 0 ? Math.round((weekendSpend / trueConsumptionExpense) * 100) : null

  // Top merchants (case-insensitive grouping, excluding investment outflows so merchants reflect real spending)
  const merchantMap = new Map<string, { display: string; total: number; count: number; cats: Map<string, number> }>()
  for (const t of expenses) {
    const raw = (t.note || '').trim()
    if (!raw) continue
    const key = raw.toLowerCase()
    const slot = merchantMap.get(key) || { display: raw, total: 0, count: 0, cats: new Map() }
    const amt = Number(t.amount)
    slot.total += amt
    slot.count += 1
    const catName = t.category_id ? catMap.get(t.category_id)?.name || 'Uncategorized' : 'Uncategorized'
    slot.cats.set(catName, (slot.cats.get(catName) || 0) + amt)
    merchantMap.set(key, slot)
  }
  const topMerchants = [...merchantMap.values()]
    .sort((a, b) => b.total - a.total)
    .slice(0, 15)
    .map(m => {
      const topCategory = [...m.cats.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null
      return {
        name: m.display,
        total: r2(m.total),
        count: m.count,
        avgAmount: r2(m.total / m.count),
        shareOfExpensePct: trueConsumptionExpense > 0 ? Math.round((m.total / trueConsumptionExpense) * 1000) / 10 : null,
        topCategory
      }
    })

  // Largest expenses
  const largestExpenses = [...expenses]
    .sort((a, b) => Number(b.amount) - Number(a.amount))
    .slice(0, 10)
    .map(t => ({
      date: t.date,
      amount: r2(Number(t.amount)),
      category: t.category_id ? catMap.get(t.category_id)?.name || 'Uncategorized' : 'Uncategorized',
      account: accMap.get(t.account_id)?.name || 'Account',
      note: t.note,
      tags: t.tags || []
    }))

  // Tags
  const tagMap = new Map<string, { total: number; count: number }>()
  for (const t of expenses) {
    for (const rawTag of t.tags || []) {
      const tag = rawTag.trim().toLowerCase()
      if (!tag) continue
      const slot = tagMap.get(tag) || { total: 0, count: 0 }
      slot.total += Number(t.amount)
      slot.count += 1
      tagMap.set(tag, slot)
    }
  }
  const topTags = [...tagMap.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 10)
    .map(([tag, v]) => ({ tag, total: r2(v.total), count: v.count }))

  // Recurring rules
  const activeRules = recurringRules.filter(r => r.active)
  let estMonthlyExpense = 0
  let estMonthlyIncome = 0
  for (const r of activeRules) {
    const monthly = Number(r.amount) * monthlyFactor(r.frequency, r.interval)
    if (r.type === 'expense') estMonthlyExpense += monthly
    if (r.type === 'income') estMonthlyIncome += monthly
  }
  const topRecurring = activeRules
    .filter(r => r.type === 'expense')
    .sort((a, b) => Number(b.amount) * monthlyFactor(b.frequency, b.interval) - Number(a.amount) * monthlyFactor(a.frequency, a.interval))
    .slice(0, 6)
    .map(r => ({
      note: r.note || (r.category_id ? catMap.get(r.category_id)?.name || 'Recurring' : 'Recurring'),
      amount: r2(Number(r.amount)),
      frequency: r.interval === 1 ? r.frequency : `every ${r.interval} ${r.frequency}`
    }))

  // Accounts activity
  const accStats = new Map<string, { name: string; type: string; inflow: number; outflow: number }>()
  for (const t of curTxs) {
    const acc = accMap.get(t.account_id)
    if (!acc) continue
    const slot = accStats.get(acc.id) || { name: acc.name, type: acc.type, inflow: 0, outflow: 0 }
    if (t.type === 'income') slot.inflow += Number(t.amount)
    if (t.type === 'expense') slot.outflow += Number(t.amount)
    accStats.set(acc.id, slot)
  }

  // Notable transactions sample (latest + top items capped at 30)
  const notableMap = new Map<string, Transaction>()
  for (const t of curTxs.slice(0, 15)) notableMap.set(t.id, t)
  for (const t of [...curTxs].sort((a, b) => Number(b.amount) - Number(a.amount)).slice(0, 15)) notableMap.set(t.id, t)
  const notableTransactions = [...notableMap.values()]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 30)
    .map(t => ({
      date: t.date,
      type: t.type,
      amount: r2(Number(t.amount)),
      category: t.category_id ? catMap.get(t.category_id)?.name || null : null,
      note: t.note
    }))

  return {
    period: {
      label: rangeLabel,
      start,
      end,
      days,
      comparisonStart: hasPrev ? prevStart : null,
      comparisonEnd: hasPrev ? prevEnd : null,
      currency,
      locale,
      transactionCount: curTxs.length,
      expenseCount: expenses.length,
      incomeCount: incomes.length,
      transferCount: transfers.length
    },
    summary: {
      income: r2(curTotals.income),
      expense: r2(curTotals.expense),
      trueConsumptionExpense: r2(trueConsumptionExpense),
      investedThisPeriod: r2(investedThisPeriod),
      net: r2(curTotals.net),
      savingsRatePct: curTotals.income > 0 ? Math.round((curTotals.net / curTotals.income) * 100) : null,
      effectiveSavingsAndInvestRatePct:
        curTotals.income > 0 ? Math.round(((curTotals.income - trueConsumptionExpense) / curTotals.income) * 100) : null,
      transfersTotal: r2(transfersTotal),
      avgDailySpend: r2(trueConsumptionExpense / days),
      medianDailySpend: r2(medianDailySpend),
      noSpendDays,
      longestNoSpendStreak,
      projectedMonthEndSpend: projectedMonthEndSpend !== null ? r2(projectedMonthEndSpend) : null,
      prevIncome: hasPrev ? r2(prevTotals.income) : null,
      prevExpense: hasPrev ? r2(prevTotals.expense) : null,
      prevNet: hasPrev ? r2(prevTotals.net) : null,
      incomeChangePct: hasPrev && prevTotals.income > 0 ? Math.round(((curTotals.income - prevTotals.income) / prevTotals.income) * 100) : null,
      expenseChangePct: hasPrev && prevTotals.expense > 0 ? Math.round(((curTotals.expense - prevTotals.expense) / prevTotals.expense) * 100) : null
    },
    netWorthBreakdown: {
      accountsNetWorth: r2(nw.accountsNetWorth),
      categoryInvestmentsTotal: r2(nw.categoryInvestments),
      totalNetWorth: r2(nw.totalNetWorth)
    },
    categories: categoriesOut,
    frequentNotesByCategory,
    keywordClusters,
    monthlySeries,
    weekdayPattern: weekdayLabels.map((day, i) => ({
      day,
      total: r2(weekdaySums[i]),
      txCount: weekdayCounts[i]
    })),
    weekendSpendSharePct,
    topMerchants,
    largestExpenses,
    anomalousDays,
    topTags,
    recurringCommitments: {
      activeRules: activeRules.length,
      estimatedMonthlyExpense: r2(estMonthlyExpense),
      estimatedMonthlyIncome: r2(estMonthlyIncome),
      topItems: topRecurring
    },
    accountsSummary: [...accStats.values()].map(a => ({
      name: a.name,
      type: a.type,
      inflow: r2(a.inflow),
      outflow: r2(a.outflow)
    })),
    notableTransactions
  }
}

export function buildDigestFingerprint(uid: string | undefined, digest: FinancialDigest, deepThinking: boolean): string {
  const bKey = digest.categories.map(c => `${c.name}:${c.monthlyBudget || 0}`).join(',')
  return [
    uid || 'guest',
    digest.period.start,
    digest.period.end,
    digest.period.transactionCount,
    digest.summary.income,
    digest.summary.expense,
    digest.summary.investedThisPeriod,
    digest.netWorthBreakdown.totalNetWorth,
    bKey.length,
    deepThinking ? 'deep' : 'fast'
  ].join('|')
}

const CACHE_INDEX_KEY = 'tally_ai_insights_index_v1'
const CACHE_PREFIX = 'tally_ai_report_v1_'

export function readCachedAIReport(fingerprint: string): AIInsightsReport | null {
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + fingerprint)
    if (!raw) return null
    return JSON.parse(raw) as AIInsightsReport
  } catch {
    return null
  }
}

export function writeCachedAIReport(fingerprint: string, report: AIInsightsReport) {
  try {
    window.localStorage.setItem(CACHE_PREFIX + fingerprint, JSON.stringify(report))
    const rawIdx = window.localStorage.getItem(CACHE_INDEX_KEY)
    const idx = rawIdx ? (JSON.parse(rawIdx) as string[]) : []
    const next = [fingerprint, ...idx.filter(x => x !== fingerprint)]
    for (const stale of next.slice(12)) {
      window.localStorage.removeItem(CACHE_PREFIX + stale)
    }
    window.localStorage.setItem(CACHE_INDEX_KEY, JSON.stringify(next.slice(0, 12)))
  } catch {
    // Ignore storage quota errors
  }
}

export async function fetchAIInsights(
  digest: FinancialDigest,
  accessToken: string,
  deepThinking: boolean,
  signal?: AbortSignal
): Promise<AIInsightsReport> {
  const res = await fetch('/api/insights', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify({
      mode: 'analyze',
      deepThinking,
      digest
    }),
    signal
  })
  const data = (await res.json()) as AIInsightsReport & { error?: string }
  if (!res.ok) {
    throw new Error(data.error || `AI request failed (${res.status})`)
  }
  return data
}

const QUERY_STOP_WORDS = new Set([
  'how', 'much', 'have', 'i', 'spent', 'spend', 'spending', 'did', 'do', 'does', 'total', 'sum', 'all', 'the',
  'my', 'me', 'on', 'for', 'in', 'at', 'to', 'of', 'from', 'with', 'about', 'what', 'which', 'when', 'where',
  'many', 'times', 'often', 'count', 'transactions', 'transaction', 'entries', 'entry', 'notes', 'note',
  'money', 'amount', 'cost', 'price', 'average', 'avg', 'show', 'tell', 'give', 'break', 'down', 'breakdown',
  'analyze', 'analysis', 'between', 'and', 'or', 'is', 'are', 'was', 'were', 'this', 'that', 'period', 'month',
  'year', 'quarter', 'last', 'past', 'ever', 'across', 'any', 'everything', 'anything', 'rupees', 'inr', 'rs', 'usd'
])

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
    } else {
      edits++
      if (edits > 1) return false
      if (a.length > b.length) i++
      else if (b.length > a.length) j++
      else {
        i++
        j++
      }
    }
  }
  if (i < a.length || j < b.length) edits++
  return edits <= 1
}

export interface QueryMatchesSummary {
  searchedKeywords: string[]
  totalMatchesCount: number
  totalExpenseAmount: number
  totalIncomeAmount: number
  byNoteVariant: { note: string; count: number; total: number }[]
  byCategory: { category: string; count: number; total: number }[]
  byMonth: { month: string; count: number; total: number }[]
  matchingTransactions: { date: string; type: string; amount: number; category: string; account: string; note: string | null }[]
}

/** Scans 100% of transactions in the selected period for any question keywords (including partial substrings & 1-typo spelling variants like biriyani/biryani). */
export function buildQueryMatches(
  question: string,
  curTxs: Transaction[],
  categories: Category[],
  accounts: Account[]
): QueryMatchesSummary | null {
  const terms = [
    ...new Set(
      question
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(w => w.length >= 3 && !QUERY_STOP_WORDS.has(w) && !/^\d+$/.test(w))
    )
  ]
  if (terms.length === 0) return null

  const catMap = new Map(categories.map(c => [c.id, c]))
  const accMap = new Map(accounts.map(a => [a.id, a]))

  const matches: Transaction[] = []
  for (const t of curTxs) {
    const catName = t.category_id ? catMap.get(t.category_id)?.name || '' : ''
    const accName = accMap.get(t.account_id)?.name || ''
    const hay = `${t.note || ''} ${catName} ${accName} ${(t.tags || []).join(' ')}`.toLowerCase()
    if (!hay.trim()) continue

    const hayWords = hay.split(/[^a-z0-9]+/).filter(Boolean)
    const hit = terms.some(term => {
      if (hay.includes(term)) return true
      if (term.length >= 5) {
        return hayWords.some(hw => hw.length >= 5 && editDistanceAtMostOne(term, hw))
      }
      return false
    })
    if (hit) matches.push(t)
  }

  if (matches.length === 0) {
    return {
      searchedKeywords: terms,
      totalMatchesCount: 0,
      totalExpenseAmount: 0,
      totalIncomeAmount: 0,
      byNoteVariant: [],
      byCategory: [],
      byMonth: [],
      matchingTransactions: []
    }
  }

  let totalExpense = 0
  let totalIncome = 0
  const noteVariants = new Map<string, { note: string; count: number; total: number }>()
  const byCat = new Map<string, { count: number; total: number }>()
  const byMonth = new Map<string, { count: number; total: number }>()

  for (const t of matches) {
    const amt = Number(t.amount)
    if (t.type === 'expense') totalExpense += amt
    else if (t.type === 'income') totalIncome += amt

    const rawNote = (t.note || '(No note)').trim()
    const nKey = rawNote.toLowerCase()
    const nSlot = noteVariants.get(nKey) || { note: rawNote, count: 0, total: 0 }
    nSlot.count += 1
    nSlot.total += amt
    noteVariants.set(nKey, nSlot)

    const catName = t.category_id ? catMap.get(t.category_id)?.name || 'Uncategorized' : 'Uncategorized'
    const cSlot = byCat.get(catName) || { count: 0, total: 0 }
    cSlot.count += 1
    cSlot.total += amt
    byCat.set(catName, cSlot)

    const m = t.date.slice(0, 7)
    const mSlot = byMonth.get(m) || { count: 0, total: 0 }
    mSlot.count += 1
    mSlot.total += amt
    byMonth.set(m, mSlot)
  }

  return {
    searchedKeywords: terms,
    totalMatchesCount: matches.length,
    totalExpenseAmount: r2(totalExpense),
    totalIncomeAmount: r2(totalIncome),
    byNoteVariant: [...noteVariants.values()]
      .sort((a, b) => b.total - a.total || b.count - a.count)
      .slice(0, 25)
      .map(v => ({ note: v.note, count: v.count, total: r2(v.total) })),
    byCategory: [...byCat.entries()]
      .sort((a, b) => b[1].total - a[1].total)
      .map(([category, v]) => ({ category, count: v.count, total: r2(v.total) })),
    byMonth: [...byMonth.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 24)
      .map(([month, v]) => ({ month, count: v.count, total: r2(v.total) })),
    matchingTransactions: matches.slice(0, 50).map(t => ({
      date: t.date,
      type: t.type,
      amount: r2(Number(t.amount)),
      category: t.category_id ? catMap.get(t.category_id)?.name || 'Uncategorized' : 'Uncategorized',
      account: accMap.get(t.account_id)?.name || 'Account',
      note: t.note
    }))
  }
}

export async function askAIInsights(
  digest: FinancialDigest,
  question: string,
  history: { role: 'user' | 'assistant'; content: string }[],
  accessToken: string,
  deepThinking: boolean,
  queryMatches?: QueryMatchesSummary | null,
  signal?: AbortSignal
): Promise<{ answer: string; model: string }> {
  const res = await fetch('/api/insights', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`
    },
    body: JSON.stringify({
      mode: 'ask',
      question,
      history,
      deepThinking,
      digest,
      queryMatches: queryMatches || null
    }),
    signal
  })
  const data = (await res.json()) as { answer?: string; model?: string; error?: string }
  if (!res.ok || !data.answer) {
    throw new Error(data.error || `AI request failed (${res.status})`)
  }
  return { answer: data.answer, model: data.model || 'nvidia/nemotron-3.5-super-vl-120b-a12b' }
}

/** Sample AI-style report generated locally for Guest demo mode so guests see the UI without calling the server key. */
export function buildDemoAIReport(digest: FinancialDigest, fmt: (n: number) => string): AIInsightsReport {
  const topCat = digest.categories.find(c => c.kind === 'expense')
  const secondCat = digest.categories.filter(c => c.kind === 'expense')[1]
  const sr = digest.summary.savingsRatePct
  const overBudget = digest.categories.filter(c => c.budgetUsagePct && c.budgetUsagePct > 90)
  const topMerchant = digest.topMerchants[0]

  const score = sr === null ? 65 : Math.max(25, Math.min(95, 50 + Math.round(sr * 0.9) - overBudget.length * 8))
  const label = score >= 80 ? 'Strong discipline' : score >= 60 ? 'Healthy balance' : 'Needs tightening'

  const insights: AIInsightItem[] = []
  if (topCat) {
    insights.push({
      id: 'top-driver',
      category: 'spending',
      tone: (topCat.sharePct || 0) > 35 ? 'warn' : 'neutral',
      title: `${topCat.name} leads ${digest.period.label} outflows`,
      detail: `${topCat.name} accounts for ${fmt(topCat.total)} (${topCat.sharePct ?? 0}% of total spending across ${topCat.txCount} transactions, averaging ${fmt(topCat.avgTicket)} per entry).${secondCat ? ` ${secondCat.name} follows at ${fmt(secondCat.total)}.` : ''}`,
      action: `Trimming ${topCat.name} by 12% would free up roughly ${fmt(topCat.total * 0.12)} this period.`
    })
  }
  if (sr !== null) {
    insights.push({
      id: 'savings-velocity',
      category: 'saving',
      tone: sr >= 20 ? 'pos' : sr >= 0 ? 'neutral' : 'neg',
      title: `Savings rate sits at ${sr}%`,
      detail: `You retained ${fmt(digest.summary.net)} out of ${fmt(digest.summary.income)} earned over ${digest.period.days} days.${digest.summary.expenseChangePct !== null ? ` Overall spending shifted ${digest.summary.expenseChangePct > 0 ? '+' : ''}${digest.summary.expenseChangePct}% vs the prior period.` : ''}`,
      action: sr >= 20 ? 'Automate moving part of this surplus into a dedicated goal before month-end.' : 'Aim to widen the gap toward 20% by capping discretionary weekend orders.'
    })
  }
  if (topMerchant) {
    insights.push({
      id: 'merchant-habit',
      category: 'habit',
      tone: 'neutral',
      title: `${topMerchant.name} is your #1 repeat payee`,
      detail: `You logged ${topMerchant.count} expenses for ${topMerchant.name} totaling ${fmt(topMerchant.total)} (${fmt(topMerchant.avgAmount)} avg).${digest.weekendSpendSharePct !== null ? ` Weekends account for ${digest.weekendSpendSharePct}% of your period spend.` : ''}`,
      action: `Batching smaller purchases or setting a weekly cap on ${topMerchant.name} keeps frequency creep in check.`
    })
  }
  if (digest.summary.noSpendDays > 0) {
    insights.push({
      id: 'nospend-streak',
      category: 'trend',
      tone: 'pos',
      title: `${digest.summary.noSpendDays} no-spend days logged`,
      detail: `Your longest zero-expense streak was ${digest.summary.longestNoSpendStreak} day(s), keeping median spending day at ${fmt(digest.summary.medianDailySpend)} vs daily average ${fmt(digest.summary.avgDailySpend)}.`,
      action: 'Try scheduling 2 intentional zero-spend weekdays each week to lower your baseline.'
    })
  }

  return {
    model: 'demo-preview (Sign in for live Nemotron-3-Ultra)',
    generatedAt: new Date().toISOString(),
    headline: `In ${digest.period.label}, you spent ${fmt(digest.summary.expense)} across ${digest.period.expenseCount} expenses${sr !== null ? ` with a ${sr}% savings rate` : ''}.`,
    healthScore: {
      score,
      label,
      summary: 'Sample AI preview on demo data. Sign in to run live NVIDIA Nemotron-3-Ultra analysis on your real transactions.'
    },
    insights,
    watchouts: overBudget.slice(0, 2).map(b => ({
      title: `${b.name} at ${b.budgetUsagePct}% of budget`,
      detail: `${fmt(b.total)} spent against a ${fmt(b.monthlyBudget || 0)} monthly cap.`,
      impact: `${b.budgetUsagePct}% utilized`
    })),
    forecast: `At your current pace of ${fmt(digest.summary.avgDailySpend)}/day, maintaining your zero-spend streaks is the fastest lever to finish ${digest.period.label} ahead of plan.`,
    isDemoPreview: true
  }
}
