import type { parse } from 'es-module-lexer'
import type { parse as parseLegacy } from 'es-module-lexer-v2'

export type ParseResult = ReturnType<typeof parse> | ReturnType<typeof parseLegacy>

export type LexerPackage = {
  init: Promise<void> | (() => Promise<void>)
  parse: (source: string) => ParseResult
}
