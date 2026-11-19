// PARTLY DEPRECATED: <nuxy-code> scheduled for removal (see extensions/ui-default/src/deprecated.ts); <nuxy-code-block> is still in use.
export interface CodeProps extends Record<string, unknown> {}
export interface CodeBlockProps {
  code: string
  language?: string
  showCopy?: boolean
  className?: string
}
