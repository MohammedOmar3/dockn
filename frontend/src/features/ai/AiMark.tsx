/** The name with the logo's dot: "AI" in menus, "docknAI" as a title. */
export function AiMark({ size }: { size: 'nav' | 'title' }) {
  if (size === 'nav') {
    return (
      <span className="inline-flex items-baseline gap-0.5">
        AI<i className="inline-block h-[5px] w-[5px] rounded-[2px] bg-accent" aria-hidden="true" />
      </span>
    )
  }
  return (
    <span className="inline-flex items-baseline gap-[3px] font-display text-xl font-semibold leading-tight tracking-[-0.035em]">
      docknAI<i className="inline-block h-[7px] w-[7px] rounded-[2px] bg-accent" aria-hidden="true" />
    </span>
  )
}
