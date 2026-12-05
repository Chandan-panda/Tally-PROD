import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Mic, MicOff, Sparkles, Wand2 } from 'lucide-react'
import { useAccounts, useCategories, useDeleteTransaction, useProfile, useSaveTransaction, useTransactions } from '../api'
import { useAuth } from '../auth'
import { todayISO } from '../lib/format'
import { findDefaultCashAccount, parseNaturalTransaction } from '../lib/nlTxParser'
import { useUI } from '../store'
import type { Transaction, TxType } from '../types'
import { Button, Field, Input, Modal, Segmented, Select, cls } from './ui'

interface NoteSuggestion {
  key: string
  note: string
  count: number
  categoryId: string | null
  categoryIcon: string
  categoryName: string
  accountId: string | null
}

interface SpeechRecognitionInstance {
  lang: string
  interimResults: boolean
  continuous: boolean
  maxAlternatives: number
  onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onerror: ((ev: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionInstance) | null {
  if (typeof window === 'undefined') return null
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance
  }
  return win.SpeechRecognition || win.webkitSpeechRecognition || null
}

export default function TransactionForm({
  open,
  onClose,
  initial
}: {
  open: boolean
  onClose: () => void
  initial?: Transaction | null
}) {
  const { session, isGuest, requireAuth } = useAuth()
  const { data: accounts = [] } = useAccounts()
  const { data: categories = [] } = useCategories()
  const { data: txs = [] } = useTransactions()
  const { data: profile } = useProfile()
  const save = useSaveTransaction()
  const del = useDeleteTransaction()
  const toast = useUI(s => s.toast)

  const amountRef = useRef<HTMLInputElement>(null)
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null)

  const [type, setType] = useState<TxType>('expense')
  const [amount, setAmount] = useState('')
  const [accountId, setAccountId] = useState('')
  const [accountTouched, setAccountTouched] = useState(false)
  const [toAccountId, setToAccountId] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [date, setDate] = useState(todayISO())
  const [note, setNote] = useState('')
  const [tags, setTags] = useState('')
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  // Voice & Natural-language quick input state
  const [nlText, setNlText] = useState('')
  const [listening, setListening] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const [aiParsing, setAiParsing] = useState(false)
  const [parsedSummary, setParsedSummary] = useState('')

  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), [])
  const activeAccounts = useMemo(() => accounts.filter(a => !a.archived), [accounts])
  const activeAccountIds = useMemo(() => new Set(activeAccounts.map(a => a.id)), [activeAccounts])
  const defaultCash = useMemo(() => findDefaultCashAccount(accounts), [accounts])
  const cats = useMemo(
    () => categories.filter(c => !c.archived && c.kind === (type === 'income' ? 'income' : 'expense')),
    [categories, type]
  )
  const catMap = useMemo(() => new Map(categories.map(c => [c.id, c])), [categories])
  const accMap = useMemo(() => new Map(accounts.map(a => [a.id, a])), [accounts])

  useEffect(() => {
    if (!open) {
      try {
        recognitionRef.current?.stop()
      } catch {
        // Ignore stop errors
      }
      setListening(false)
      return
    }
    setConfirmDelete(false)
    setAccountTouched(false)
    setNlText('')
    setVoiceError('')
    setParsedSummary('')
    if (initial) {
      setType(initial.type)
      setAmount(String(initial.amount))
      setAccountId(initial.account_id)
      setToAccountId(initial.to_account_id || '')
      setCategoryId(initial.category_id || '')
      setDate(initial.date)
      setNote(initial.note || '')
      setTags((initial.tags || []).join(', '))
    } else {
      setType('expense')
      setAmount('')
      setToAccountId('')
      setCategoryId('')
      setDate(todayISO())
      setNote('')
      setTags('')
      setAccountId(defaultCash?.id || activeAccounts[0]?.id || '')
    }
    setError('')
  }, [open, initial])

  useEffect(() => {
    if (open && !initial && !accountId && (defaultCash?.id || activeAccounts[0]?.id)) {
      setAccountId(defaultCash?.id || activeAccounts[0]?.id || '')
    }
  }, [open, initial, accountId, defaultCash, activeAccounts])

  function applyParsedDraft(text: string) {
    setNlText(text)
    if (!text.trim()) {
      setParsedSummary('')
      return
    }
    const draft = parseNaturalTransaction(text, {
      accounts,
      categories,
      history: txs
    })
    setType(draft.type)
    if (draft.amount !== null) setAmount(String(draft.amount))
    if (draft.categoryId) setCategoryId(draft.categoryId)
    if (draft.accountId && !accountTouched) setAccountId(draft.accountId)
    if (draft.toAccountId) setToAccountId(draft.toAccountId)
    if (draft.date) setDate(draft.date)
    if (draft.note) setNote(draft.note)

    const catObj = draft.categoryId ? catMap.get(draft.categoryId) : undefined
    const accObj = draft.accountId ? accMap.get(draft.accountId) : undefined
    const parts = [
      draft.amount !== null ? `${draft.amount}` : null,
      catObj ? `${catObj.icon} ${catObj.name}` : null,
      draft.note ? `"${draft.note}"` : null,
      accObj ? `${accObj.icon} ${accObj.name}` : null
    ].filter(Boolean)
    setParsedSummary(parts.length ? `Parsed: ${parts.join(' · ')}` : '')
    setError('')
  }

  function toggleVoice() {
    setVoiceError('')
    if (listening) {
      try {
        recognitionRef.current?.stop()
      } catch {
        // Ignore
      }
      setListening(false)
      return
    }
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      setVoiceError('Browser speech recognition unavailable — type or use your keyboard mic.')
      return
    }
    try {
      const rec = new Ctor()
      recognitionRef.current = rec
      rec.lang = profile?.locale || 'en-IN'
      rec.interimResults = true
      rec.continuous = false
      rec.maxAlternatives = 1

      rec.onresult = ev => {
        let transcript = ''
        for (let i = 0; i < ev.results.length; i++) {
          transcript += ev.results[i][0]?.transcript || ''
        }
        applyParsedDraft(transcript.trim())
      }
      rec.onerror = ev => {
        if (ev.error === 'not-allowed') {
          setVoiceError('Microphone permission denied. Enable mic access or type below.')
        } else if (ev.error === 'no-speech') {
          setVoiceError('No speech detected — tap mic and try again.')
        } else if (ev.error !== 'aborted') {
          setVoiceError(`Voice error (${ev.error}). You can type naturally instead.`)
        }
        setListening(false)
      }
      rec.onend = () => {
        setListening(false)
      }

      setListening(true)
      rec.start()
    } catch {
      setListening(false)
      setVoiceError('Could not start microphone.')
    }
  }

  async function runAIParse() {
    const raw = nlText.trim()
    if (!raw || aiParsing) return
    if (isGuest || !session?.access_token) {
      applyParsedDraft(raw)
      return
    }
    setAiParsing(true)
    setVoiceError('')
    try {
      const res = await fetch('/api/insights', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          mode: 'parse',
          text: raw,
          today: todayISO(),
          categories: categories.filter(c => !c.archived).map(c => ({ name: c.name, kind: c.kind })),
          accounts: activeAccounts.map(a => ({ name: a.name, type: a.type }))
        })
      })
      const data = (await res.json()) as {
        type?: TxType
        amount?: number | null
        categoryName?: string | null
        accountName?: string | null
        toAccountName?: string | null
        date?: string
        note?: string
        error?: string
      }
      if (!res.ok) throw new Error(data.error || 'AI parse failed')

      const nextType: TxType = data.type === 'income' || data.type === 'transfer' ? data.type : 'expense'
      setType(nextType)
      if (data.amount && data.amount > 0) setAmount(String(data.amount))
      if (data.date) setDate(data.date)
      if (data.note) setNote(data.note)

      let matchedCatId = ''
      if (data.categoryName && nextType !== 'transfer') {
        const hit = categories.find(
          c => !c.archived && c.kind === nextType && c.name.toLowerCase() === data.categoryName!.toLowerCase()
        )
        if (hit) matchedCatId = hit.id
      }
      if (matchedCatId) setCategoryId(matchedCatId)

      let matchedAccId = defaultCash?.id || activeAccounts[0]?.id || ''
      if (data.accountName) {
        const accHit = activeAccounts.find(a => a.name.toLowerCase() === data.accountName!.toLowerCase())
        if (accHit) matchedAccId = accHit.id
      }
      setAccountId(matchedAccId)

      if (nextType === 'transfer' && data.toAccountName) {
        const toHit = activeAccounts.find(a => a.name.toLowerCase() === data.toAccountName!.toLowerCase())
        if (toHit) setToAccountId(toHit.id)
      }

      const cObj = matchedCatId ? catMap.get(matchedCatId) : undefined
      const aObj = matchedAccId ? accMap.get(matchedAccId) : undefined
      setParsedSummary(
        `AI parsed: ${data.amount ?? ''} ${cObj ? `· ${cObj.icon} ${cObj.name}` : ''} ${data.note ? `· "${data.note}"` : ''} ${aObj ? `· ${aObj.icon} ${aObj.name}` : ''}`.trim()
      )
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'AI parse failed')
    } finally {
      setAiParsing(false)
    }
  }

  // Analyze transaction history to build quick-fill note pills + note autocomplete
  const suggestions = useMemo<NoteSuggestion[]>(() => {
    if (type === 'transfer' || txs.length === 0) return []
    const nowMs = Date.now()
    const buckets = new Map<
      string,
      {
        note: string
        count: number
        score: number
        cats: Map<string, number>
        accs: Map<string, number>
      }
    >()

    for (const t of txs) {
      if (t.type !== type) continue
      const raw = (t.note || '').trim()
      if (!raw || raw.length < 2) continue
      const key = raw.toLowerCase()
      const slot = buckets.get(key) || {
        note: raw,
        count: 0,
        score: 0,
        cats: new Map(),
        accs: new Map()
      }
      slot.count += 1
      const ageDays = Math.max(0, (nowMs - new Date(t.date).getTime()) / 86_400_000)
      slot.score += 1 + (ageDays <= 30 ? 0.6 : ageDays <= 90 ? 0.25 : 0)
      if (t.category_id) slot.cats.set(t.category_id, (slot.cats.get(t.category_id) || 0) + 1)
      if (t.account_id) slot.accs.set(t.account_id, (slot.accs.get(t.account_id) || 0) + 1)
      buckets.set(key, slot)
    }

    return [...buckets.entries()]
      .filter(([, v]) => v.count >= 2 || buckets.size <= 6)
      .sort((a, b) => b[1].score - a[1].score || b[1].count - a[1].count)
      .slice(0, 24)
      .map(([key, v]) => {
        const bestCatId =
          [...v.cats.entries()]
            .sort((a, b) => b[1] - a[1])
            .find(([cid]) => {
              const c = catMap.get(cid)
              return c && !c.archived && c.kind === (type === 'income' ? 'income' : 'expense')
            })?.[0] || null
        const bestAccId =
          [...v.accs.entries()]
            .sort((a, b) => b[1] - a[1])
            .find(([aid]) => activeAccountIds.has(aid))?.[0] || null
        const cat = bestCatId ? catMap.get(bestCatId) : undefined
        return {
          key,
          note: v.note,
          count: v.count,
          categoryId: bestCatId,
          categoryIcon: cat?.icon || '✨',
          categoryName: cat?.name || '',
          accountId: bestAccId
        }
      })
  }, [txs, type, catMap, activeAccountIds])

  const quickPills = useMemo(() => suggestions.slice(0, 4), [suggestions])

  const liveMatches = useMemo(() => {
    const needle = note.trim().toLowerCase()
    if (!needle) return []
    return suggestions.filter(s => s.key.includes(needle) && s.key !== needle).slice(0, 4)
  }, [suggestions, note])

  function applySuggestion(s: NoteSuggestion) {
    setNote(s.note)
    if (s.categoryId) setCategoryId(s.categoryId)
    if (s.accountId && !accountTouched) setAccountId(s.accountId)
    setError('')
    if (!amount) {
      setTimeout(() => amountRef.current?.focus(), 0)
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (isGuest) {
      requireAuth()
      return
    }
    const amt = parseFloat(amount)
    if (!amt || amt <= 0) return setError('Enter an amount greater than zero.')
    if (!accountId) return setError('Choose an account.')
    if (type === 'transfer' && (!toAccountId || toAccountId === accountId)) return setError('Choose a different destination account.')
    if (type !== 'transfer' && !categoryId) return setError('Pick a category.')
    try {
      await save.mutateAsync({
        id: initial?.id,
        type,
        amount: amt,
        account_id: accountId,
        to_account_id: type === 'transfer' ? toAccountId : null,
        category_id: type === 'transfer' ? null : categoryId,
        date,
        note: note.trim() || null,
        tags: tags.trim() ? tags.split(',').map(s => s.trim()).filter(Boolean) : null
      })
      toast(initial ? 'Transaction updated' : 'Transaction added', 'pos')
      onClose()
    } catch {
      setError('Could not save. Check your connection and try again.')
    }
  }

  async function duplicateForToday() {
    if (isGuest) {
      requireAuth()
      return
    }
    const amt = parseFloat(amount)
    if (!amt || amt <= 0 || !accountId || (type !== 'transfer' && !categoryId)) {
      return setError('Fill valid fields before duplicating.')
    }
    try {
      await save.mutateAsync({
        type,
        amount: amt,
        account_id: accountId,
        to_account_id: type === 'transfer' ? toAccountId : null,
        category_id: type === 'transfer' ? null : categoryId,
        date: todayISO(),
        note: note.trim() || null,
        tags: tags.trim() ? tags.split(',').map(s => s.trim()).filter(Boolean) : null
      })
      toast('Duplicated for today', 'pos')
      onClose()
    } catch {
      setError('Could not duplicate transaction.')
    }
  }

  async function remove() {
    if (!initial) return
    if (isGuest) {
      requireAuth()
      return
    }
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    try {
      await del.mutateAsync(initial.id)
      toast('Transaction deleted', 'neutral')
      onClose()
    } catch {
      setError('Could not delete transaction.')
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={initial ? 'Edit transaction' : 'New transaction'}>
      <form onSubmit={submit} className="space-y-4">
        {/* Voice & Natural-Language Quick Input */}
        {!initial && (
          <div className="rounded-2xl border border-accent/25 bg-accentsoft/35 p-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Input
                  placeholder='Say or type: "200 food biryani"'
                  value={nlText}
                  onChange={e => applyParsedDraft(e.target.value)}
                  className="!bg-surface pr-9 text-xs sm:text-sm"
                />
                {nlText.trim() && !isGuest && (
                  <button
                    type="button"
                    onClick={() => void runAIParse()}
                    disabled={aiParsing}
                    title="Refine with AI"
                    className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-accent hover:bg-accentsoft disabled:opacity-50"
                  >
                    <Wand2 className={cls('h-3.5 w-3.5', aiParsing && 'animate-spin')} />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={toggleVoice}
                aria-label={listening ? 'Stop voice input' : 'Start voice input'}
                title={speechSupported ? 'Tap and speak e.g. "200 food biryani"' : 'Use keyboard dictation'}
                className={cls(
                  'grid h-10 w-10 shrink-0 place-items-center rounded-xl border transition-all active:scale-95',
                  listening
                    ? 'animate-pulse border-neg bg-neg text-white shadow-lg'
                    : 'border-accent/40 bg-accent text-accentink hover:brightness-110'
                )}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
            </div>
            {listening && (
              <p className="mt-1.5 text-xs font-medium text-accent">
                Listening… say e.g. “200 food biryani” or “90 transport tukandor”
              </p>
            )}
            {!listening && parsedSummary && (
              <p className="mt-1.5 text-xs font-medium text-accent">{parsedSummary}</p>
            )}
            {voiceError && <p className="mt-1.5 text-xs text-neg">{voiceError}</p>}
          </div>
        )}

        <Segmented
          className="w-full [&>button]:flex-1"
          value={type}
          onChange={t => {
            setType(t)
            setCategoryId('')
          }}
          options={[
            { value: 'expense', label: 'Expense' },
            { value: 'income', label: 'Income' },
            { value: 'transfer', label: 'Transfer' }
          ]}
        />

        <div>
          <input
            ref={amountRef}
            autoFocus
            inputMode="decimal"
            type="number"
            step="0.01"
            min="0"
            placeholder="0.00"
            value={amount}
            onChange={e => setAmount(e.target.value)}
            className={cls(
              'w-full bg-transparent text-center font-display text-5xl font-semibold tabular-nums outline-none placeholder:text-soft/40',
              type === 'income' ? 'text-pos' : type === 'expense' ? 'text-neg' : 'text-ink'
            )}
          />
        </div>

        {/* Frequent Note Quick-Fill Pills */}
        {!initial && quickPills.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-soft">
              <Sparkles className="h-3 w-3 text-accent" />
              <span>Quick fill from history</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {quickPills.map(s => {
                const selected = note.trim().toLowerCase() === s.key && (!s.categoryId || categoryId === s.categoryId)
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => applySuggestion(s)}
                    title={s.categoryName ? `${s.note} · ${s.categoryName} (${s.count}×)` : `${s.note} (${s.count}×)`}
                    className={cls(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all active:scale-95',
                      selected
                        ? 'border-accent bg-accentsoft text-accent'
                        : 'border-line bg-surface2/80 text-ink hover:border-accent/50'
                    )}
                  >
                    <span>{s.categoryIcon}</span>
                    <span>{s.note}</span>
                    <span className="text-[10px] text-soft">{s.count}×</span>
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label={type === 'transfer' ? 'From account' : 'Account'}>
            <Select
              value={accountId}
              onChange={e => {
                setAccountTouched(true)
                setAccountId(e.target.value)
              }}
            >
              <option value="">Select…</option>
              {activeAccounts.map(a => (
                <option key={a.id} value={a.id}>
                  {a.icon} {a.name}
                </option>
              ))}
            </Select>
          </Field>
          {type === 'transfer' ? (
            <Field label="To account">
              <Select value={toAccountId} onChange={e => setToAccountId(e.target.value)}>
                <option value="">Select…</option>
                {activeAccounts
                  .filter(a => a.id !== accountId)
                  .map(a => (
                    <option key={a.id} value={a.id}>
                      {a.icon} {a.name}
                    </option>
                  ))}
              </Select>
            </Field>
          ) : (
            <Field label="Date">
              <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
            </Field>
          )}
        </div>

        {type === 'transfer' && (
          <Field label="Date">
            <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
          </Field>
        )}

        {type !== 'transfer' && (
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-soft">Category</span>
            <div className="flex flex-wrap gap-2">
              {cats.map(c => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategoryId(c.id)}
                  className={cls(
                    'rounded-full border px-3 py-1.5 text-sm transition-all',
                    categoryId === c.id
                      ? 'border-accent bg-accentsoft font-medium text-accent'
                      : 'border-line bg-surface2/50 text-soft hover:border-soft hover:text-ink'
                  )}
                >
                  {c.icon} {c.name}
                </button>
              ))}
              {cats.length === 0 && <p className="text-sm text-soft">No categories yet — add some in Settings.</p>}
            </div>
          </div>
        )}

        <div>
          <Field label="Note">
            <Input placeholder="What was this for?" value={note} onChange={e => setNote(e.target.value)} />
          </Field>
          {!initial && liveMatches.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {liveMatches.map(s => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => applySuggestion(s)}
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface2 px-2 py-1 text-xs text-soft transition-colors hover:border-accent/50 hover:text-ink"
                >
                  <span>{s.categoryIcon}</span>
                  <span>{s.note}</span>
                  {s.categoryName && <span className="text-[10px] opacity-75">· {s.categoryName}</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        <Field label="Tags" hint="Comma-separated, e.g. work, trip-goa">
          <Input placeholder="tags…" value={tags} onChange={e => setTags(e.target.value)} />
        </Field>

        {error && <p className="text-sm font-medium text-neg">{error}</p>}

        <div className="flex flex-wrap gap-2 pt-1">
          {initial && (
            <>
              <Button type="button" variant="danger" onClick={remove}>
                {confirmDelete ? 'Confirm delete?' : 'Delete'}
              </Button>
              <Button type="button" variant="ghost" onClick={duplicateForToday} title="Log a copy for today">
                <Copy className="h-4 w-4" />
                Repeat
              </Button>
            </>
          )}
          <Button type="submit" className="flex-1" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : initial ? 'Save changes' : 'Add transaction'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
