import { flattenTranslations, interpolate, selectPlural } from '@nuxyorg/core'
import en from '../locales/en.json'
import type { Translate } from '../types.ts'

const flat = flattenTranslations(en)

/** The English translator, as the kernel would build it. */
export const t: Translate = (key, vars, count) => {
  const template =
    (count === undefined ? undefined : selectPlural(flat, key, count, 'en')) ?? flat[key] ?? key
  return vars ? interpolate(template, vars) : template
}
