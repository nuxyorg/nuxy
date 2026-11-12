export type ButtonType = 'button' | 'submit' | 'reset'

/** A valid native `<button type>`; anything else (or nothing) is `'button'`. */
export function buttonType(value: string | null | undefined): ButtonType {
  return value === 'submit' || value === 'reset' ? value : 'button'
}
