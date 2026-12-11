import type { BillingCurrency } from '../services/chat/billing.js'

const FRACTION_DIGITS = 4
const SMALLEST_SHOWN = 10 ** -FRACTION_DIGITS

/** Format for display only; usage and persisted price snapshots retain full precision. */
export const createBillingFormat = (locale: string) => {
  const options = { maximumFractionDigits: FRACTION_DIGITS }
  const number = new Intl.NumberFormat(locale, options)
  const percentage = new Intl.NumberFormat(locale, { ...options, style: 'percent' })
  const digit = (value: number, formatter: Intl.NumberFormat, threshold: number, prefix = '') =>
    value > 0 && value < threshold
      ? '<' + prefix + formatter.format(threshold)
      : prefix + formatter.format(Object.is(value, -0) ? 0 : value)
  const money = (value: number, currency: BillingCurrency) =>
    digit(value, number, SMALLEST_SHOWN, currency === 'CNY' ? '¥' : 'US$')
  const range = (min: number, max: number, currency: BillingCurrency) => {
    const low = money(min, currency)
    const high = money(max, currency)
    return low === high ? low : low + '–' + high
  }
  const percent = (fraction: number) => digit(fraction, percentage, SMALLEST_SHOWN / 100)
  return { money, range, percent }
}
