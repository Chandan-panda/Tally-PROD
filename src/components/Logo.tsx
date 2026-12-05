import { cls } from './ui'

export default function Logo({ className }: { className?: string }) {
  return (
    <img
      src="/pwa-192x192.png"
      alt="Tally"
      className={cls('rounded-xl border border-white/10 object-cover shadow-[0_6px_18px_-6px_rgba(249,115,22,0.45)]', className)}
    />
  )
}
