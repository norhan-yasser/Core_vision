import { NavLink, useLocation } from 'react-router'
import {
  LayoutDashboard,
  Code2,
  ListOrdered,
  BrainCircuit,
  Rows3,
  Cpu,
  ToggleRight,
  BarChart3,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react'
import { useUI } from '../store/uiStore.js'
import { cx } from '../lib/format.js'
import Tooltip from '../components/Tooltip.jsx'

export const NAV = [
  { to: '/', label: 'Editor', icon: Code2, end: true },
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/execution', label: 'Execution', icon: ListOrdered, hint: 'Trace mode' },
  { to: '/predictor', label: 'Predictor', icon: BrainCircuit },
  { to: '/pipeline', label: 'Pipeline', icon: Rows3 },
  { to: '/datapath', label: 'Datapath', icon: Cpu, hint: 'Pipeline mode' },
  { to: '/signals', label: 'Signals', icon: ToggleRight, hint: 'Pipeline mode' },
  { to: '/compare', label: 'Compare', icon: BarChart3 },
]

const isActivePath = (item, pathname) => (item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`))

export default function Sidebar() {
  const collapsed = useUI((s) => s.sidebarCollapsed)
  const toggle = useUI((s) => s.toggleSidebar)
  const { pathname } = useLocation()
  const active = NAV.findIndex((item) => isActivePath(item, pathname))

  return (
    <nav
      aria-label="Pages"
      className={cx(
        'flex shrink-0 flex-col border-r border-moss/60 bg-deep/60 py-3 transition-[width] duration-200 motion-reduce:transition-none',
        collapsed ? 'w-14' : 'w-48',
      )}
    >
      <ul className="relative flex flex-1 flex-col gap-0.5 px-2">
        {active >= 0 && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-2 top-0 h-9 overflow-hidden rounded-lg bg-moss transition-transform duration-300 ease-out motion-reduce:transition-none"
            style={{ transform: `translateY(calc(${active} * 2.375rem))` }}
          >
            <span className="absolute inset-y-0 left-0 w-0.5 bg-sage" />
          </span>
        )}
        {NAV.map(({ to, label, icon: Icon, end, hint }) => {
          const link = (
            <NavLink
              to={to}
              end={end}
              className={({ isActive }) =>
                cx(
                  'group relative flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-sm font-medium transition-colors duration-150 motion-reduce:transition-none',
                  isActive ? 'text-mint' : 'text-fog hover:bg-pine hover:text-mint',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={cx(
                      'size-4 shrink-0 transition-transform duration-200 ease-out group-hover:scale-110 motion-reduce:transition-none motion-reduce:group-hover:scale-100',
                      isActive && 'animate-nav-pop text-sage motion-reduce:animate-none',
                    )}
                    aria-hidden
                  />
                  {!collapsed && <span className="truncate">{label}</span>}
                  {!collapsed && hint && <span className="ml-auto hidden text-[10px] font-normal text-fog/80 xl:inline">{hint.split(' ')[0]}</span>}
                </>
              )}
            </NavLink>
          )
          return (
            <li key={to} className="flex">
              {collapsed ? (
                <Tooltip label={label} wrapperClassName="w-full" className="!left-full !top-1/2 !ml-2 !mt-0 !-translate-y-1/2 !translate-x-0">
                  {link}
                </Tooltip>
              ) : (
                link
              )}
            </li>
          )
        })}
      </ul>
      <div className="px-2">
        <button
          onClick={toggle}
          className="flex h-8 w-full items-center gap-3 rounded-lg px-2.5 text-xs text-fog hover:bg-pine hover:text-mint"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
          {!collapsed && 'Collapse'}
        </button>
      </div>
    </nav>
  )
}
