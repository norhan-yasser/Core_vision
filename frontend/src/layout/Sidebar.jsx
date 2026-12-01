import { NavLink } from 'react-router'
import {
  LayoutDashboard,
  Code2,
  ListOrdered,
  BrainCircuit,
  Rows3,
  Cpu,
  ToggleRight,
  BarChart3,
  History,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react'
import { useUI } from '../store/uiStore.js'
import { cx } from '../lib/format.js'
import Tooltip from '../components/Tooltip.jsx'

export const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/editor', label: 'Editor', icon: Code2 },
  { to: '/execution', label: 'Execution', icon: ListOrdered, hint: 'Trace mode' },
  { to: '/predictor', label: 'Predictor', icon: BrainCircuit },
  { to: '/pipeline', label: 'Pipeline', icon: Rows3 },
  { to: '/datapath', label: 'Datapath', icon: Cpu, hint: 'Pipeline mode' },
  { to: '/signals', label: 'Signals', icon: ToggleRight, hint: 'Pipeline mode' },
  { to: '/compare', label: 'Compare', icon: BarChart3 },
  { to: '/history', label: 'History', icon: History },
]

export default function Sidebar() {
  const collapsed = useUI((s) => s.sidebarCollapsed)
  const toggle = useUI((s) => s.toggleSidebar)
  return (
    <nav
      aria-label="Pages"
      className={cx('flex shrink-0 flex-col border-r border-moss/60 bg-deep/60 py-3 transition-[width] duration-200', collapsed ? 'w-14' : 'w-48')}
    >
      <ul className="flex flex-1 flex-col gap-0.5 px-2">
        {NAV.map(({ to, label, icon: Icon, end, hint }) => {
          const link = (
            <NavLink
              to={to}
              end={end}
              className={({ isActive }) =>
                cx(
                  'group flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-sm font-medium transition-colors duration-150',
                  isActive ? 'bg-moss text-mint shadow-[inset_2px_0_0_var(--color-sage)]' : 'text-fog hover:bg-pine hover:text-mint',
                )
              }
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              {!collapsed && <span className="truncate">{label}</span>}
              {!collapsed && hint && <span className="ml-auto hidden text-[10px] font-normal text-fog/80 xl:inline">{hint.split(' ')[0]}</span>}
            </NavLink>
          )
          return (
            <li key={to}>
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
