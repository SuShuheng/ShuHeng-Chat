import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import './settingsDisclosure.css'

type Props = Omit<ComponentPropsWithoutRef<'details'>, 'children' | 'title'> & {
  heading: ReactNode
  detail?: ReactNode
  children: ReactNode
}

/** A single native, keyboard-operable disclosure for every settings category. */
export function SettingsDisclosure({ heading, detail, children, className, ...props }: Props) {
  return <details {...props} data-settings-disclosure className={className}>
    <summary>
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none"
        stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="m6 3.5 4.5 4.5L6 12.5" />
      </svg>
      <span className="settings-disclosure-heading">{heading}</span>
      {detail !== undefined && <span className="settings-disclosure-detail">{detail}</span>}
    </summary>
    <div className="settings-disclosure-body">{children}</div>
  </details>
}
