import { useEffect, useState } from 'preact/hooks'
import type { LexerPackage } from '../types'

type PackageState = { version: string } & (
  | { type: 'success'; value: LexerPackage }
  | { type: 'error'; value: unknown }
)

export const usePackage = (version: string) => {
  const [state, setState] = useState<PackageState>()

  useEffect(() => {
    const abort = new AbortController()
    const url = `https://cdn.jsdelivr.net/npm/es-module-lexer@${version}/dist/lexer.js`

    void (async () => {
      try {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion
        const mod = (await import(/* @vite-ignore */ url)) as LexerPackage
        if (abort.signal.aborted) return
        await (typeof mod.init === 'function' ? mod.init() : mod.init)
        if (abort.signal.aborted) return
        setState({ version, type: 'success', value: mod })
      } catch (e) {
        if (abort.signal.aborted) return
        setState({ version, type: 'error', value: e })
      }
    })()

    return () => {
      abort.abort()
    }
  }, [version])

  return state?.version === version ? state : undefined
}
