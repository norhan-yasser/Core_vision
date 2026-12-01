import { hex } from '../lib/format.js'
import { cx } from '../lib/format.js'

/** Address / word in 0x00400014 form, monospace. */
export default function HexValue({ value, pad = 8, className }) {
  return <span className={cx('font-mono tabular', className)}>{hex(value, pad)}</span>
}
