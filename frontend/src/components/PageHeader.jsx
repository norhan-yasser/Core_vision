/** Title row at the top of each page. */
export default function PageHeader({ title, description, actions, children }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-tight text-mint">{title}</h1>
        {description && <p className="mt-0.5 max-w-3xl text-sm text-fog">{description}</p>}
      </div>
      {(actions || children) && <div className="flex flex-wrap items-center gap-2">{actions ?? children}</div>}
    </div>
  )
}
