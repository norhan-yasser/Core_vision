/** Title row at the top of each page. */
export default function PageHeader({ title, actions, children }) {
  return (
    <div className="mb-4 flex min-h-8 flex-wrap items-center justify-between gap-3">
      <h1 className="min-w-0 text-lg font-semibold tracking-tight text-mint">{title}</h1>
      {(actions || children) && <div className="flex flex-wrap items-center gap-2">{actions ?? children}</div>}
    </div>
  )
}
