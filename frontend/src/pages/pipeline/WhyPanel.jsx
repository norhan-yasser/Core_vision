import { MessageCircleQuestion } from 'lucide-react'
import Panel from '../../components/Panel.jsx'
import { cx } from '../../lib/format.js'
import { eventTone, EVENT_TONE_CLASS } from './events.js'

/** "Why?" — the engine's own sentences for the current cycle (snapshot.events). */
export default function WhyPanel({ snapshot, className }) {
  const events = snapshot?.events ?? []
  return (
    <Panel
      title="Why?"
      subtitle={snapshot ? `What happened in cycle ${snapshot.cycle}` : 'Events of the current cycle'}
      icon={MessageCircleQuestion}
      className={className}
    >
      {!snapshot ? (
        <p className="text-xs text-fog">No cycle selected.</p>
      ) : events.length === 0 ? (
        <p className="text-xs text-fog">No events reported for cycle {snapshot.cycle}.</p>
      ) : (
        <ul className="space-y-1.5">
          {events.map((e, i) => (
            <li
              key={`${snapshot.cycle}-${i}`}
              className={cx('animate-fade-in rounded-md border-l-2 bg-night/50 px-2.5 py-1.5 text-xs leading-relaxed text-mint', EVENT_TONE_CLASS[eventTone(e)])}
            >
              {e}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}
