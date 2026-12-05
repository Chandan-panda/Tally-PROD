import { ArrowLeftRight } from 'lucide-react'
import { useAccounts, useCategories } from '../api'
import type { Transaction } from '../types'
import { Money, cls } from './ui'

export default function TxRow({ tx, onClick }: { tx: Transaction; onClick?: () => void }) {
  const { data: accounts = [] } = useAccounts()
  const { data: categories = [] } = useCategories()
  const cat = categories.find(c => c.id === tx.category_id)
  const acc = accounts.find(a => a.id === tx.account_id)
  const toAcc = accounts.find(a => a.id === tx.to_account_id)
  const isTransfer = tx.type === 'transfer'

  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-all hover:bg-surface2/70 active:scale-[0.995]"
    >
      <span
        className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line/80 bg-surface2 text-base"
        style={!isTransfer && cat?.color ? { backgroundColor: `${cat.color}1c`, borderColor: `${cat.color}33` } : undefined}
      >
        {isTransfer ? <ArrowLeftRight className="h-4 w-4 text-soft" /> : cat?.icon || '✨'}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">
          {tx.note || (isTransfer ? `${acc?.name || '?'} → ${toAcc?.name || '?'}` : cat?.name || 'Uncategorized')}
        </span>
        <span className="block truncate text-xs text-soft">
          {isTransfer ? 'Transfer' : `${cat?.name || 'Uncategorized'} · ${acc?.name || ''}`}
          {tx.tags?.length ? ` · ${tx.tags.map(t => `#${t}`).join(' ')}` : ''}
        </span>
      </span>
      <span
        className={cls(
          'shrink-0 text-sm font-semibold tabular-nums',
          tx.type === 'income' ? 'text-pos' : tx.type === 'expense' ? 'text-neg' : 'text-soft'
        )}
      >
        {tx.type === 'income' ? '+' : tx.type === 'expense' ? '−' : ''}
        <Money n={Number(tx.amount)} />
      </span>
    </button>
  )
}
