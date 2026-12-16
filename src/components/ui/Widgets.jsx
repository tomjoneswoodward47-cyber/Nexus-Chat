// Reusable UI widgets shared by the member app and the admin panel.
//
// They are deliberately small and dependency-free: semantic tokens only (so
// light and dark both work), generous touch targets, visible hover/focus
// states, and wrapping layouts so nothing overflows a narrow viewport. Icons
// resolve through the central registry (src/components/Icon.jsx).

import Icon from '../Icon'

const ICON_BUTTON_SIZES = {
  sm: { box: 'h-8 w-8 min-h-[32px]', glyph: 'sm' },
  md: { box: 'h-9 w-9 min-h-[36px]', glyph: 'md' },
  lg: { box: 'h-11 w-11 min-h-[44px]', glyph: 'lg' },
}

const ICON_BUTTON_TONES = {
  ghost: 'text-muted-foreground hover:bg-muted hover:text-foreground',
  outline: 'border border-border text-foreground hover:bg-muted',
  // No colour of its own — the caller supplies the full look via className.
  bare: '',
}

// An icon-only control. Requires a `label`: it is used as the accessible name
// and the tooltip, so an icon button is never unlabelled for screen readers.
export function IconButton({ name, label, size = 'md', tone = 'ghost', className = '', type = 'button', ...rest }) {
  const spec = ICON_BUTTON_SIZES[size] || ICON_BUTTON_SIZES.md
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`inline-flex shrink-0 items-center justify-center rounded-xl transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${spec.box} ${ICON_BUTTON_TONES[tone] ?? ICON_BUTTON_TONES.ghost} ${className}`}
      {...rest}
    >
      <Icon name={name} size={spec.glyph} />
    </button>
  )
}

// A single-select control for switching a view/filter. Implemented as a group
// of toggle buttons (`aria-pressed`) rather than a tablist, so it needs no
// roving-tabindex: every option stays reachable with Tab and readable by AT.
export function SegmentedControl({ options = [], value, onChange, label, className = '' }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-muted p-1 ${className}`}
    >
      {options.map((option) => {
        const active = option.id === value
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange?.(option.id)}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              active ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {option.icon && <Icon name={option.icon} size="sm" />}
            <span className="whitespace-nowrap">{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}
