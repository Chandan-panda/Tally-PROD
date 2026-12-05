import { format, subDays } from 'date-fns'
import type { Account, Category, Transaction, TxType } from '../types'

export interface ParsedTransactionDraft {
  type: TxType
  amount: number | null
  categoryId: string | null
  accountId: string | null
  toAccountId: string | null
  date: string
  note: string
  confidence: 'high' | 'medium' | 'low'
  matchedBy: string[]
}

const CATEGORY_ALIASES: {
  targetNames: string[]
  kind: 'expense' | 'income'
  categoryWords: string[]
  itemHints: string[]
}[] = [
  {
    targetNames: ['groceries', 'grocery'],
    kind: 'expense',
    categoryWords: ['groceries', 'grocery'],
    itemHints: ['milk', 'vegetables', 'veggies', 'fruits', 'bread', 'eggs', 'supermarket', 'blinkit', 'zepto', 'instamart', 'bigbasket', 'dmart']
  },
  {
    targetNames: ['dining out', 'food', 'dining', 'food & dining', 'restaurants'],
    kind: 'expense',
    categoryWords: ['food', 'dining', 'dining out', 'restaurant', 'restaurants', 'meal', 'meals', 'eat', 'eating'],
    itemHints: ['biryani', 'coffee', 'tea', 'chai', 'lunch', 'dinner', 'breakfast', 'snacks', 'pizza', 'burger', 'swiggy', 'zomato', 'cafe', 'hotel', 'tiffin', 'dosa', 'thali']
  },
  {
    targetNames: ['transport', 'transportation', 'commute'],
    kind: 'expense',
    categoryWords: ['transport', 'transportation', 'commute', 'cab', 'auto'],
    itemHints: ['uber', 'ola', 'rapido', 'metro', 'bus', 'train', 'rickshaw', 'petrol', 'diesel', 'fuel', 'parking', 'toll', 'ticket']
  },
  {
    targetNames: ['shopping', 'shop'],
    kind: 'expense',
    categoryWords: ['shopping', 'shop'],
    itemHints: ['amazon', 'flipkart', 'myntra', 'clothes', 'shoes', 'shirt', 'gadget', 'electronics', 'gift']
  },
  {
    targetNames: ['entertainment', 'fun', 'leisure'],
    kind: 'expense',
    categoryWords: ['entertainment', 'fun', 'leisure'],
    itemHints: ['movie', 'movies', 'cinema', 'pvr', 'inox', 'game', 'games', 'concert', 'bowling']
  },
  {
    targetNames: ['health', 'medical', 'healthcare'],
    kind: 'expense',
    categoryWords: ['health', 'medical', 'healthcare', 'medicine'],
    itemHints: ['pharmacy', 'doctor', 'hospital', 'clinic', 'tablets', 'checkup', 'apollo', 'pharmeasy', '1mg', 'gym']
  },
  {
    targetNames: ['bills & utilities', 'bills', 'utilities'],
    kind: 'expense',
    categoryWords: ['bills', 'bill', 'utilities', 'utility'],
    itemHints: ['electricity', 'water', 'gas', 'wifi', 'broadband', 'internet', 'recharge', 'mobile', 'phone', 'jio', 'airtel', 'postpaid']
  },
  {
    targetNames: ['rent & housing', 'rent', 'housing'],
    kind: 'expense',
    categoryWords: ['rent', 'housing'],
    itemHints: ['landlord', 'maintenance', 'society', 'maid', 'plumber', 'electrician']
  },
  {
    targetNames: ['subscriptions', 'subscription'],
    kind: 'expense',
    categoryWords: ['subscriptions', 'subscription'],
    itemHints: ['netflix', 'spotify', 'youtube', 'prime', 'hotstar', 'icloud', 'chatgpt', 'apple']
  },
  {
    targetNames: ['travel', 'trip', 'trips'],
    kind: 'expense',
    categoryWords: ['travel', 'trip', 'trips', 'vacation'],
    itemHints: ['flight', 'hotel', 'stay', 'airbnb', 'makemytrip', 'goibibo', 'irctc']
  },
  {
    targetNames: ['education', 'learning', 'study'],
    kind: 'expense',
    categoryWords: ['education', 'study', 'learning'],
    itemHints: ['books', 'book', 'course', 'udemy', 'tuition', 'fees', 'exam']
  },
  {
    targetNames: ['personal care', 'grooming', 'salon'],
    kind: 'expense',
    categoryWords: ['personal care', 'grooming'],
    itemHints: ['haircut', 'salon', 'barber', 'skincare', 'cosmetics', 'soap', 'shampoo']
  },
  {
    targetNames: ['investments', 'investment', 'invest', 'sip', 'mutual funds', 'stocks'],
    kind: 'expense',
    categoryWords: ['investments', 'investment', 'invest'],
    itemHints: ['sip', 'mutual', 'nifty', 'zerodha', 'groww', 'ppf', 'nps', 'etf', 'stocks', 'stock']
  },
  {
    targetNames: ['miscellaneous', 'misc', 'other'],
    kind: 'expense',
    categoryWords: ['miscellaneous', 'misc'],
    itemHints: []
  },
  {
    targetNames: ['salary', 'paycheck', 'wages'],
    kind: 'income',
    categoryWords: ['salary', 'paycheck'],
    itemHints: ['stipend', 'bonus', 'payroll']
  },
  {
    targetNames: ['freelance', 'consulting'],
    kind: 'income',
    categoryWords: ['freelance', 'consulting'],
    itemHints: ['client', 'gig', 'project', 'invoice']
  },
  {
    targetNames: ['investments', 'dividend', 'interest'],
    kind: 'income',
    categoryWords: ['dividend', 'interest'],
    itemHints: ['returns', 'profit']
  },
  {
    targetNames: ['gifts', 'gift'],
    kind: 'income',
    categoryWords: ['gifts', 'gift'],
    itemHints: ['present', 'pocket money']
  },
  {
    targetNames: ['refunds', 'refund', 'cashback'],
    kind: 'income',
    categoryWords: ['refunds', 'refund', 'cashback'],
    itemHints: ['reimbursement', 'reimbursed', 'returned']
  }
]

const SMALL_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90
}

const SCALE_WORDS: Record<string, number> = {
  hundred: 100,
  thousand: 1000,
  lakh: 100000,
  lac: 100000
}

const FILLER_WORDS = new Set([
  'i', 'spent', 'paid', 'pay', 'spend', 'for', 'on', 'at', 'in', 'to', 'from', 'by', 'via',
  'using', 'with', 'of', 'the', 'a', 'an', 'rupees', 'rupee', 'rs', 'inr', 'bucks', 'dollars',
  'usd', 'eur', 'received', 'earned', 'got', 'added', 'log', 'add', 'category', 'note', 'account',
  'today', 'yesterday', 'transfer', 'transferred', 'moved'
])

function parseSpokenNumberSpan(tokens: string[]): { amount: number; start: number; end: number } | null {
  for (let i = 0; i < tokens.length; i++) {
    const clean = tokens[i].replace(/,/g, '')
    // Numeric token like 200, 1250.50, ₹200, 2.5k, rs200
    const numMatch = clean.match(/^(?:₹|\$|€|£|rs\.?)?(\d+(?:\.\d+)?)(k)?$/i)
    if (numMatch) {
      let val = parseFloat(numMatch[1])
      if (numMatch[2]?.toLowerCase() === 'k') val *= 1000
      if (!Number.isNaN(val) && val > 0) {
        return { amount: val, start: i, end: i + 1 }
      }
    }

    // Word-form numbers e.g. "two hundred fifty"
    const lower = clean.toLowerCase()
    if (lower in SMALL_WORDS || lower in SCALE_WORDS) {
      let total = 0
      let current = 0
      let j = i
      while (j < tokens.length) {
        const w = tokens[j].toLowerCase()
        if (w === 'and' && j + 1 < tokens.length && (tokens[j + 1].toLowerCase() in SMALL_WORDS || tokens[j + 1].toLowerCase() in SCALE_WORDS)) {
          j++
          continue
        }
        if (w in SMALL_WORDS) {
          current += SMALL_WORDS[w]
          j++
        } else if (w === 'hundred') {
          current = (current || 1) * 100
          j++
        } else if (w in SCALE_WORDS) {
          total += (current || 1) * SCALE_WORDS[w]
          current = 0
          j++
        } else {
          break
        }
      }
      const combined = total + current
      if (combined > 0 && j > i) {
        return { amount: combined, start: i, end: j }
      }
    }
  }
  return null
}

function titleCase(s: string): string {
  return s
    .split(/\s+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

export function findDefaultCashAccount(accounts: Account[]): Account | undefined {
  const active = accounts.filter(a => !a.archived)
  return (
    active.find(a => a.type === 'cash' && a.name.trim().toLowerCase() === 'cash') ||
    active.find(a => a.type === 'cash') ||
    active.find(a => a.name.trim().toLowerCase().includes('cash')) ||
    active[0]
  )
}

export function parseNaturalTransaction(
  rawInput: string,
  params: {
    accounts: Account[]
    categories: Category[]
    history: Transaction[]
  }
): ParsedTransactionDraft {
  const { accounts, categories, history } = params
  const activeAccounts = accounts.filter(a => !a.archived)
  const activeCategories = categories.filter(c => !c.archived)
  const cashDefault = findDefaultCashAccount(accounts)

  const trimmed = rawInput.trim()
  const today = format(new Date(), 'yyyy-MM-dd')
  if (!trimmed) {
    return {
      type: 'expense',
      amount: null,
      categoryId: null,
      accountId: cashDefault?.id || null,
      toAccountId: null,
      date: today,
      note: '',
      confidence: 'low',
      matchedBy: []
    }
  }

  const matchedBy: string[] = []
  const tokens = trimmed.replace(/[₹]/g, ' ₹').split(/\s+/).filter(Boolean)
  const consumedIndices = new Set<number>()

  // 1. Date cues
  let date = today
  tokens.forEach((tok, idx) => {
    const low = tok.toLowerCase().replace(/[^a-z]/g, '')
    if (low === 'yesterday') {
      date = format(subDays(new Date(), 1), 'yyyy-MM-dd')
      consumedIndices.add(idx)
      matchedBy.push('yesterday')
    } else if (low === 'today') {
      date = today
      consumedIndices.add(idx)
    }
  })

  // 2. Amount extraction
  const numSpan = parseSpokenNumberSpan(tokens)
  const amount = numSpan ? numSpan.amount : null
  if (numSpan) {
    for (let i = numSpan.start; i < numSpan.end; i++) consumedIndices.add(i)
    matchedBy.push('amount')
  }

  const lowerText = trimmed.toLowerCase()

  // 3. Transaction Type cues
  let type: TxType = 'expense'
  const hasIncomeCue = /\b(received|earned|salary|paycheck|refund|refunded|cashback|stipend|bonus|freelance|income)\b/i.test(lowerText)
  const hasTransferCue = /\b(transfer|transferred|moved)\b/i.test(lowerText)
  if (hasTransferCue) {
    type = 'transfer'
    matchedBy.push('transfer')
  } else if (hasIncomeCue) {
    type = 'income'
    matchedBy.push('income')
  }

  // 4. Account detection (default to Cash!)
  let accountId: string | null = cashDefault?.id || null
  let toAccountId: string | null = null

  if (type === 'transfer') {
    const matchedAccs: { acc: Account; pos: number; wordCount: number }[] = []
    for (const acc of activeAccounts) {
      const nameLow = acc.name.toLowerCase()
      const idx = lowerText.indexOf(nameLow)
      if (idx >= 0) {
        matchedAccs.push({ acc, pos: idx, wordCount: nameLow.split(/\s+/).length })
      }
    }
    matchedAccs.sort((a, b) => a.pos - b.pos)
    if (matchedAccs[0]) {
      accountId = matchedAccs[0].acc.id
      const words = matchedAccs[0].acc.name.toLowerCase().split(/\s+/)
      tokens.forEach((t, idx) => {
        if (words.includes(t.toLowerCase().replace(/[^a-z0-9]/g, ''))) consumedIndices.add(idx)
      })
    }
    if (matchedAccs[1]) {
      toAccountId = matchedAccs[1].acc.id
      const words = matchedAccs[1].acc.name.toLowerCase().split(/\s+/)
      tokens.forEach((t, idx) => {
        if (words.includes(t.toLowerCase().replace(/[^a-z0-9]/g, ''))) consumedIndices.add(idx)
      })
    }
  } else {
    // Match explicit account name or shorthand ("card", "bank", "upi", "wallet", "cash")
    let foundAccount: Account | undefined
    const sortedAccs = [...activeAccounts].sort((a, b) => b.name.length - a.name.length)
    for (const acc of sortedAccs) {
      const accWords = acc.name.toLowerCase().split(/\s+/).filter(w => w.length >= 2)
      const fullLow = acc.name.toLowerCase()
      if (new RegExp(`\\b${fullLow.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lowerText)) {
        foundAccount = acc
        tokens.forEach((t, idx) => {
          if (accWords.includes(t.toLowerCase().replace(/[^a-z0-9]/g, ''))) consumedIndices.add(idx)
        })
        break
      }
      // Match distinctive first word (e.g., "hdfc" for "HDFC Savings") if >= 3 chars
      const firstWord = accWords[0]
      if (firstWord && firstWord.length >= 3 && new RegExp(`\\b${firstWord}\\b`, 'i').test(lowerText)) {
        foundAccount = acc
        tokens.forEach((t, idx) => {
          if (t.toLowerCase().replace(/[^a-z0-9]/g, '') === firstWord) consumedIndices.add(idx)
        })
        break
      }
    }
    if (!foundAccount) {
      if (/\b(credit card|card)\b/i.test(lowerText)) {
        foundAccount = activeAccounts.find(a => a.type === 'credit_card')
      } else if (/\b(upi|gpay|phonepe|paytm|wallet)\b/i.test(lowerText)) {
        foundAccount = activeAccounts.find(a => a.type === 'upi_wallet')
      } else if (/\bbank\b/i.test(lowerText)) {
        foundAccount = activeAccounts.find(a => a.type === 'bank')
      }
    }
    if (foundAccount) {
      accountId = foundAccount.id
      matchedBy.push(`account:${foundAccount.name}`)
    } else if (cashDefault) {
      matchedBy.push(`default:${cashDefault.name}`)
    }
  }

  // 5. Category matching (exact category name -> alias categoryWord -> alias itemHint -> history note match)
  let categoryId: string | null = null
  if (type !== 'transfer') {
    const candidateCats = activeCategories.filter(c => c.kind === (type === 'income' ? 'income' : 'expense'))

    // 5a. Direct user category name match (e.g. "Dining out", "Transport", "Groceries", or custom "Food")
    const sortedCats = [...activeCategories].sort((a, b) => b.name.length - a.name.length)
    for (const cat of sortedCats) {
      const catLow = cat.name.toLowerCase()
      const catWords = catLow.split(/[\s&]+/).filter(w => w.length >= 3)
      if (new RegExp(`\\b${catLow.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lowerText)) {
        categoryId = cat.id
        type = cat.kind
        tokens.forEach((t, idx) => {
          const w = t.toLowerCase().replace(/[^a-z]/g, '')
          if (catWords.includes(w)) consumedIndices.add(idx)
        })
        matchedBy.push(`cat:${cat.name}`)
        break
      }
    }

    // 5b. Synonym category-word match (consumes generic word like "food" from note)
    if (!categoryId) {
      for (const alias of CATEGORY_ALIASES) {
        const hitWord = alias.categoryWords.find(w => new RegExp(`\\b${w}\\b`, 'i').test(lowerText))
        if (!hitWord) continue
        const target =
          activeCategories.find(c => c.kind === alias.kind && alias.targetNames.includes(c.name.toLowerCase())) ||
          candidateCats.find(c => alias.targetNames.some(t => c.name.toLowerCase().includes(t)))
        if (target) {
          categoryId = target.id
          type = target.kind
          const hitWords = hitWord.split(/\s+/)
          tokens.forEach((t, idx) => {
            const w = t.toLowerCase().replace(/[^a-z]/g, '')
            if (hitWords.includes(w)) consumedIndices.add(idx)
          })
          matchedBy.push(`alias:${target.name}`)
          break
        }
      }
    }

    // 5c. Item-hint match (e.g., "biryani" -> Dining out, WITHOUT removing "biryani" from note!)
    if (!categoryId) {
      for (const alias of CATEGORY_ALIASES) {
        const hitHint = alias.itemHints.find(w => new RegExp(`\\b${w}\\b`, 'i').test(lowerText))
        if (!hitHint) continue
        const target =
          activeCategories.find(c => c.kind === alias.kind && alias.targetNames.includes(c.name.toLowerCase())) ||
          candidateCats.find(c => alias.targetNames.some(t => c.name.toLowerCase().includes(t)))
        if (target) {
          categoryId = target.id
          type = target.kind
          matchedBy.push(`hint:${target.name}`)
          break
        }
      }
    }
  }

  // 6. Build Note from remaining unconsumed, non-filler tokens
  const remaining = tokens
    .map((tok, idx) => ({ tok, idx }))
    .filter(({ tok, idx }) => {
      if (consumedIndices.has(idx)) return false
      const clean = tok.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (!clean) return false
      if (FILLER_WORDS.has(clean)) return false
      return true
    })
    .map(({ tok }) => tok.replace(/^[,.;:]+|[,.;:]+$/g, ''))
    .filter(Boolean)

  let note = remaining.length > 0 ? titleCase(remaining.join(' ')) : ''

  // 6b. If still no category, infer from historical transactions matching the note (e.g. "Tukandor" -> Transport!)
  if (type !== 'transfer' && !categoryId && note) {
    const needle = note.toLowerCase()
    const counts = new Map<string, number>()
    for (const h of history) {
      if (h.type !== type || !h.category_id || !h.note) continue
      const hn = h.note.trim().toLowerCase()
      if (hn === needle || hn.includes(needle) || needle.includes(hn)) {
        counts.set(h.category_id, (counts.get(h.category_id) || 0) + 1)
      }
    }
    const bestHistCat = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([cid]) => activeCategories.find(c => c.id === cid))
      .find(Boolean)
    if (bestHistCat) {
      categoryId = bestHistCat.id
      matchedBy.push(`history:${bestHistCat.name}`)
    }
  }

  // Fallback note if user only said category (e.g. "50000 salary")
  if (!note && categoryId) {
    const cat = activeCategories.find(c => c.id === categoryId)
    if (cat) note = cat.name
  }

  const confidence: ParsedTransactionDraft['confidence'] =
    amount && (categoryId || type === 'transfer') && note
      ? 'high'
      : amount && (categoryId || note)
        ? 'medium'
        : 'low'

  return {
    type,
    amount,
    categoryId,
    accountId,
    toAccountId,
    date,
    note,
    confidence,
    matchedBy
  }
}
