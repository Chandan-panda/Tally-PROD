import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  BarChart3,
  CalendarDays,
  ChevronDown,
  Home,
  Landmark,
  Layers,
  LayoutGrid,
  ListOrdered,
  PieChart,
  Plus,
  Repeat,
  Settings,
  Target,
  Users
} from 'lucide-react'
import { useProfile, useRecurringRules, useUid } from '../api'
import { useAuth } from '../auth'
import { applyTheme, getStoredTheme, type ThemePref } from '../lib/theme'
import { materializeDueRules } from '../lib/recurring'
import { useUI } from '../store'
import AuthModal from './AuthModal'
import Logo from './Logo'
import TransactionForm from './TransactionForm'
import { Toaster, cls } from './ui'

const MAIN_NAV = [
  { to: '/', label: 'Home', Icon: Home },
  { to: '/transactions', label: 'Activity', Icon: ListOrdered },
  { to: '/analytics', label: 'Insights', Icon: BarChart3 },
  { to: '/calendar', label: 'Calendar', Icon: CalendarDays }
]

const MANAGE_NAV = [
  { to: '/budgets', label: 'Budgets', Icon: PieChart },
  { to: '/goals', label: 'Goals', Icon: Target },
  { to: '/accounts', label: 'Accounts', Icon: Landmark },
  { to: '/recurring', label: 'Recurring', Icon: Repeat },
  { to: '/splits', label: 'Splits', Icon: Users }
]

const MOBILE_NAV = [
  { to: '/', label: 'Home', Icon: Home },
  { to: '/transactions', label: 'Activity', Icon: ListOrdered },
  { to: '/analytics', label: 'Insights', Icon: BarChart3 },
  { to: '/more', label: 'More', Icon: LayoutGrid }
]

function ThemeSync() {
  const { data: profile, isFetched } = useProfile()
  const { isGuest } = useAuth()

  useEffect(() => {
    const theme: ThemePref = isGuest
      ? getStoredTheme()
      : profile?.theme
        ? profile.theme
        : isFetched
          ? getStoredTheme()
          : getStoredTheme()

    applyTheme(theme, Boolean(profile?.theme && !isGuest))

    if (theme === 'system' && window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)')
      const onChange = () => applyTheme('system', false)
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    }
  }, [profile?.theme, isFetched, isGuest])

  return null
}

function RecurringEngine() {
  const uid = useUid()
  const { isGuest } = useAuth()
  const { data: rules } = useRecurringRules()
  const qc = useQueryClient()
  const toast = useUI(s => s.toast)
  const ran = useRef(false)
  useEffect(() => {
    if (isGuest || !uid || !rules || ran.current) return
    ran.current = true
    materializeDueRules(uid, rules).then(posted => {
      if (posted > 0) {
        qc.invalidateQueries({ queryKey: ['transactions'] })
        qc.invalidateQueries({ queryKey: ['recurring_rules'] })
        toast(`Posted ${posted} scheduled transaction${posted === 1 ? '' : 's'}`, 'pos')
      }
    })
  }, [rules, isGuest, uid])
  return null
}

export default function Shell() {
  const { txFormOpen, setTxFormOpen } = useUI()
  const { isGuest, requireAuth, leaveGuest } = useAuth()
  const openTransactionForm = () => {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(10)
      } catch {
        // Ignore unsupported browsers
      }
    }
    if (isGuest) {
      requireAuth()
      return
    }
    setTxFormOpen(true)
  }

  return (
    <div className="flex h-full bg-bg text-ink">
      <ThemeSync />
      <RecurringEngine />

      {/* Desktop sidebar */}
      <aside className="relative z-10 hidden w-64 shrink-0 flex-col border-r border-line bg-surface/80 px-4 py-6 backdrop-blur-xl md:flex">
        <div className="mb-7 flex items-center gap-2.5 px-2">
          <Logo className="h-9 w-9" />
          <span className="font-display text-xl font-semibold tracking-tight">Tally</span>
          {isGuest && (
            <span className="rounded-full border border-accent/30 bg-accentsoft px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-accent">
              Demo
            </span>
          )}
        </div>

        <button
          onClick={openTransactionForm}
          className="elev-2 lift mb-6 flex items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-accentink transition-all hover:brightness-110 active:scale-[0.98]"
        >
          <Plus className="h-4 w-4 stroke-[2.5]" />
          New transaction
        </button>

        <nav className="flex flex-1 flex-col gap-1">
          {MAIN_NAV.map(({ to, label, Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                cls(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors',
                  isActive
                    ? 'bg-accentsoft font-semibold text-accent'
                    : 'text-soft hover:bg-surface2/70 hover:text-ink'
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}

          <ManageGroup />

          <div className="mt-auto pt-4 border-t border-line">
            <NavLink
              to="/settings"
              className={({ isActive }) =>
                cls(
                  'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors',
                  isActive
                    ? 'bg-accentsoft font-semibold text-accent'
                    : 'text-soft hover:bg-surface2/70 hover:text-ink'
                )
              }
            >
              <Settings className="h-4 w-4 shrink-0" />
              <span>Settings</span>
            </NavLink>
          </div>
        </nav>
      </aside>

      {/* Main */}
      <main className="scroll-thin relative z-10 flex-1 overflow-y-auto">
        {isGuest && (
          <div className="relative z-20 border-b border-accent/20 bg-accentsoft/60 px-4 py-2 text-xs sm:text-sm text-accent backdrop-blur-sm">
            <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
              <span>Demo mode: sample data only. Changes will not be saved.</span>
              <div className="flex shrink-0 items-center gap-3">
                <button onClick={requireAuth} className="font-semibold underline underline-offset-4">
                  Create account
                </button>
                <button onClick={leaveGuest} className="text-soft hover:text-ink">
                  Exit
                </button>
              </div>
            </div>
          </div>
        )}
        <div className="mx-auto max-w-5xl px-4 pb-28 pt-5 sm:px-6 md:pb-12 md:pt-8">
          <Outlet />
        </div>
      </main>

      {/* Mobile bottom nav (PWA) */}
      <nav
        className="elev-3 fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/90 backdrop-blur-xl md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="relative mx-auto flex max-w-md items-center justify-between px-4 py-1.5">
          {MOBILE_NAV.slice(0, 2).map(n => (
            <MobileLink key={n.to} {...n} />
          ))}

          <button
            onClick={openTransactionForm}
            aria-label="New transaction"
            className="elev-3 -mt-6 grid h-14 w-14 place-items-center rounded-2xl bg-accent text-accentink shadow-[0_8px_24px_-6px_var(--accent)] transition-transform active:scale-95"
          >
            <Plus className="h-6 w-6 stroke-[2.5]" />
          </button>

          {MOBILE_NAV.slice(2).map(n => (
            <MobileLink key={n.to} {...n} />
          ))}
        </div>
      </nav>

      <TransactionForm open={txFormOpen} onClose={() => setTxFormOpen(false)} />
      <AuthModal />
      <Toaster />
    </div>
  )
}

function ManageGroup() {
  const { pathname } = useLocation()
  const hasActiveChild = MANAGE_NAV.some(n => pathname === n.to || pathname.startsWith(n.to + '/'))
  const [open, setOpen] = useState(hasActiveChild)

  return (
    <div className="mt-1">
      <button
        onClick={() => setOpen(o => !o)}
        className={cls(
          'flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm transition-colors',
          hasActiveChild ? 'bg-accentsoft font-semibold text-accent' : 'text-soft hover:bg-surface2/70 hover:text-ink'
        )}
      >
        <span className="flex items-center gap-3">
          <Layers className="h-4 w-4 shrink-0" />
          <span>Manage</span>
        </span>
        <ChevronDown className={cls('h-4 w-4 transition-transform duration-200', open && 'rotate-180')} />
      </button>

      {open && (
        <div className="mt-1 flex flex-col gap-0.5 pl-4">
          {MANAGE_NAV.map(({ to, label, Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cls(
                  'flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors',
                  isActive ? 'bg-accentsoft font-semibold text-accent' : 'text-soft hover:bg-surface2/70 hover:text-ink'
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}
        </div>
      )}
    </div>
  )
}

function MobileLink({
  to,
  label,
  Icon
}: {
  to: string
  label: string
  Icon: React.ComponentType<{ className?: string }>
}) {
  return (
    <NavLink
      to={to}
      end={to === '/'}
      className={({ isActive }) =>
        cls(
          'flex w-16 flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] transition-colors',
          isActive ? 'font-semibold text-accent' : 'text-soft hover:text-ink'
        )
      }
    >
      {({ isActive }) => (
        <>
          <span className={cls('grid h-7 w-11 place-items-center rounded-full transition-colors', isActive && 'bg-accentsoft')}>
            <Icon className="h-[18px] w-[18px]" />
          </span>
          <span>{label}</span>
        </>
      )}
    </NavLink>
  )
}
