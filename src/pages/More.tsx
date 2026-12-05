import { Link } from 'react-router-dom'
import { CalendarDays, Landmark, LogOut, PieChart, Repeat, Settings, Target, Users } from 'lucide-react'
import { useAuth } from '../auth'
import { supabase } from '../lib/supabase'

const LINKS = [
  { to: '/calendar', Icon: CalendarDays, label: 'Calendar', desc: 'Daily spending heatmap' },
  { to: '/budgets', Icon: PieChart, label: 'Budgets', desc: 'Limits per category' },
  { to: '/goals', Icon: Target, label: 'Goals', desc: 'Save toward what matters' },
  { to: '/accounts', Icon: Landmark, label: 'Accounts', desc: 'Banks, cards, wallets, cash' },
  { to: '/recurring', Icon: Repeat, label: 'Recurring', desc: 'Scheduled transactions' },
  { to: '/splits', Icon: Users, label: 'Splits', desc: 'Shared expenses with people' },
  { to: '/settings', Icon: Settings, label: 'Settings', desc: 'Categories, theme, data' }
]

export default function More() {
  const { isGuest, leaveGuest } = useAuth()

  return (
    <div className="rise space-y-6">
      <header>
        <h1 className="font-display text-2xl font-semibold">More</h1>
        <p className="text-sm text-soft">Tools, accounts, planning, and preferences.</p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2">
        {LINKS.map(({ to, Icon, label, desc }) => (
          <Link
            key={to}
            to={to}
            className="surface-card flex items-center gap-4 rounded-2xl border border-line bg-surface p-4 transition-colors hover:border-accent/50"
          >
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-line bg-surface2 text-accent">
              <Icon className="h-5 w-5" />
            </span>
            <span>
              <span className="block font-medium text-ink">{label}</span>
              <span className="block text-sm text-soft">{desc}</span>
            </span>
          </Link>
        ))}
      </div>

      <button
        onClick={async () => {
          if (isGuest) {
            leaveGuest()
            return
          }
          await supabase.auth.signOut({ scope: 'local' })
        }}
        className="inline-flex items-center gap-2 rounded-xl border border-neg/30 bg-neg/10 px-4 py-2 text-sm font-medium text-neg transition-colors hover:bg-neg/20"
      >
        <LogOut className="h-4 w-4" />
        {isGuest ? 'Exit demo mode' : 'Sign out'}
      </button>
    </div>
  )
}
