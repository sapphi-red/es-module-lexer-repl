import { ComponentChild, ComponentChildren, JSX } from 'preact'
import { useCallback, useMemo, useState } from 'preact/hooks'
import { ParseResult } from '../types'
import { createPortal } from 'preact/compat'
import { isVersionLower } from './parseVersion'
import type { StaticImport } from 'es-module-lexer'
import type { ImportType } from 'es-module-lexer-v2'

type ImportPhaseKind = '' | '-defer' | '-source'
type ImportTypeKind =
  | `static${ImportPhaseKind}`
  | `dynamic${ImportPhaseKind}`
  | 'meta'
  | 'reexport-star'
const legacyImportTypes = {
  1: 'static',
  2: 'dynamic',
  3: 'meta',
  4: 'static-source',
  5: 'dynamic-source',
  6: 'static-defer',
  7: 'dynamic-defer',
} satisfies { [type in ImportType]: ImportTypeKind }

type RecordMeta =
  | { type: 'import-module-specifier'; value: string | undefined; glob?: boolean }
  | {
      type: 'import-statement'
      importType: ImportTypeKind
      typeOnly?: boolean
      probablyTypeOnly?: boolean
    }
  | { type: 'import-assertion' }
  | { type: 'import-attributes'; attributes: StaticImport['attributes']; dynamic: boolean }
  | { type: 'dynamic-import' }
  | { type: 'export-exported-name'; value: string | undefined; typeOnly?: boolean }
  | { type: 'export-local-name'; value: string | undefined }
  | { type: 'export-imported-name'; value: string | null }
  | {
      type: 'export-reexport'
      name?: string
      from: string
      importName?: string | null
      typeOnly: boolean
    }
type Record = {
  start: number
  end: number
  value: RecordMeta[]
  children: Record[]
}

export const ResultCode = ({
  source,
  version,
  result,
}: {
  source: string
  version: string
  result: ParseResult
}) => {
  const chunks = useMemo(() => {
    const records: Record[] = []
    const addRecord = (
      start: number,
      end: number,
      value: RecordMeta,
      targetRecords: Record[] = records,
    ) => {
      const targetRecord = targetRecords.find(
        (record) => record.start <= start && end <= record.end,
      )
      if (targetRecord) {
        if (targetRecord.start === start && targetRecord.end === end) {
          targetRecord.value.push(value)
        } else {
          addRecord(start, end, value, targetRecord.children)
        }
        return
      }

      const children = []
      const childrenIndices = []
      for (const [i, record] of targetRecords.entries()) {
        if (start <= record.start && record.end <= end) {
          children.push(record)
          childrenIndices.push(i)
        }
      }
      if (children.length > 0) {
        targetRecords.push({ start, end, value: [value], children })
        for (const [i, idx] of childrenIndices.entries()) {
          targetRecords.splice(idx - i, 1)
        }
      } else {
        targetRecords.push({ start, end, value: [value], children: [] })
      }
    }

    for (const imp of result[0]) {
      if ('type' in imp) {
        let importType: ImportTypeKind = imp.type === 'import-meta' ? 'meta' : imp.type
        if ((imp.type === 'static' || imp.type === 'dynamic') && imp.phase) {
          importType = `${imp.type}-${imp.phase}`
        }
        addRecord(imp.importStart, imp.importEnd, {
          type: 'import-statement',
          importType,
          typeOnly: 'typeOnly' in imp && imp.typeOnly,
          probablyTypeOnly: imp.type === 'dynamic' && imp.probablyTypeOnly,
        })
        if (imp.type !== 'import-meta') {
          addRecord(imp.start, imp.end, {
            type: 'import-module-specifier',
            value: imp.specifier,
            glob: imp.type === 'dynamic' && imp.glob,
          })
          if (imp.attributesStart >= 0) {
            addRecord(imp.attributesStart, imp.attributesStart, {
              type: 'import-attributes',
              attributes: imp.attributes,
              dynamic: imp.type === 'dynamic',
            })
          }
        }
        if (imp.type === 'dynamic') {
          addRecord(imp.dynamicStart, imp.dynamicStart, { type: 'dynamic-import' })
        }
        continue
      }

      addRecord(imp.s, imp.e, {
        type: 'import-module-specifier',
        value: imp.n,
      })
      addRecord(imp.ss, imp.se, {
        type: 'import-statement',
        importType: getLegacyImportType(imp.t, imp.d),
      })
      if (imp.a >= 0) {
        addRecord(imp.a, imp.a, { type: 'import-assertion' })
      }
      if (imp.d >= 0) {
        addRecord(imp.d, imp.d, { type: 'dynamic-import' })
      }
    }

    if (!isVersionLower(version, '1.0.0')) {
      for (const exp of result[1]) {
        if ('type' in exp) {
          if (exp.type === 'direct') {
            addRecord(exp.start, exp.end, {
              type: 'export-exported-name',
              value: exp.name,
              typeOnly: exp.typeOnly,
            })
            if (exp.localStart >= 0) {
              addRecord(exp.localStart, exp.localEnd, {
                type: 'export-local-name',
                value: exp.localName,
              })
            }
          } else {
            addRecord(exp.start, exp.end, {
              type: 'export-reexport',
              from: exp.from,
              typeOnly: exp.typeOnly,
              ...(exp.type === 'reexport' && { name: exp.name, importName: exp.importName }),
            })
            if (exp.type === 'reexport' && exp.importNameStart >= 0) {
              addRecord(exp.importNameStart, exp.importNameEnd, {
                type: 'export-imported-name',
                value: exp.importName,
              })
            }
          }
          continue
        }

        addRecord(exp.s, exp.e, { type: 'export-exported-name', value: exp.n })
        if (exp.ls >= 0) {
          addRecord(exp.ls, exp.le, { type: 'export-local-name', value: exp.ln })
        }
      }
    }

    const getSortedRecords = (records: Record[]): Record[] =>
      records
        .map((record) => ({
          ...record,
          children: getSortedRecords(record.children),
        }))
        .sort((a, b) => a.start - b.start)

    const sortedRecords = getSortedRecords(records)

    const getChunks = (records: Record[], start: number, end: number): ComponentChild[] => {
      if (records.length === 0) {
        return [source.slice(start, end)]
      }

      const chunks = []
      let lastPos = start
      for (const { start, end, value, children } of records) {
        chunks.push(source.slice(lastPos, start))
        chunks.push(
          <ResultCodeValueChunk value={value}>
            {getChunks(children, start, end)}
          </ResultCodeValueChunk>,
        )
        lastPos = end
      }
      chunks.push(source.slice(lastPos, end))
      return chunks
    }
    return getChunks(sortedRecords, 0, source.length)
  }, [result, source, version])

  return <div class="result-code">{chunks}</div>
}

const getLegacyImportType = (t: ImportType | undefined, d: number): ImportTypeKind => {
  // Early releases only report the dynamic import start or a sentinel value.
  if (t !== undefined && t in legacyImportTypes) return legacyImportTypes[t]
  if (d === -2) return 'meta'
  if (d === -1) return 'static'
  if (d >= 0) return 'dynamic'
  throw new Error(`Invalid d value ${d}`)
}

type Position = {
  top: number
  bottom: number
  left: number
  right: number
}

const ResultCodeValueChunk = ({
  children,
  value,
}: {
  children: ComponentChildren
  value: RecordMeta[]
}) => {
  const [hoveredPosition, setHovered] = useState<Position>()
  const onMouseOver: JSX.GenericEventHandler<HTMLElement> = useCallback((e) => {
    if (e.target === e.currentTarget) {
      const rect = e.currentTarget.getBoundingClientRect()
      setHovered({
        top: window.scrollY + rect.top,
        bottom: window.scrollY + rect.bottom,
        left: window.scrollX + rect.left,
        right: window.scrollX + rect.right,
      })
    }
  }, [])
  const onMouseOut: JSX.GenericEventHandler<HTMLElement> = useCallback(() => {
    setHovered(undefined)
  }, [])

  return (
    <span
      class="value-chunk"
      data-type={value.map((v) => v.type).join(' ')}
      data-hovered={!!hoveredPosition}
      onMouseOver={onMouseOver}
      onMouseOut={onMouseOut}
    >
      {children}
      {hoveredPosition ? <ResultCodeValueTooltip position={hoveredPosition} value={value} /> : null}
    </span>
  )
}

const ResultCodeValueTooltip = ({
  position,
  value,
}: {
  position: Position
  value: RecordMeta[]
}) => {
  const size = { width: 200, height: 100 }
  const margin = 32

  const style = {
    height: size.height,
    width: size.width,
    ...(position.left + size.width + margin < window.innerWidth
      ? { left: position.left }
      : { right: window.innerWidth - position.right }),
    ...(position.top + size.height + margin < window.innerHeight
      ? { top: position.bottom }
      : { bottom: window.innerHeight - position.top }),
  }

  return createPortal(
    <div class="tooltip" style={style}>
      <ul>
        {value.map((v, i) => {
          const type = v.type
          switch (type) {
            case 'import-statement':
              return (
                <li key={i}>
                  Import Statement (type: {v.importType}){v.typeOnly ? ' · Type-only' : null}
                  {v.probablyTypeOnly ? ' · Probably type-only' : null}
                </li>
              )
            case 'import-module-specifier':
              return (
                <li key={i}>
                  {v.glob ? 'Import Module Specifier Glob' : 'Import Module Specifier'}:{' '}
                  {JSON.stringify(v.value)}
                </li>
              )
            case 'dynamic-import':
              return <li key={i}>Dynamic Import Start Position</li>
            case 'import-assertion':
              return <li key={i}>Import Assertion Start Position</li>
            case 'import-attributes':
              return (
                <li key={i}>
                  {v.dynamic ? 'Dynamic Import Options' : 'Import Attributes'} Start Position
                  {v.attributes ? ` (${JSON.stringify(v.attributes)})` : null}
                </li>
              )
            case 'export-exported-name':
              return (
                <li key={i}>
                  Export Exported Name: {JSON.stringify(v.value)}
                  {v.typeOnly ? ' · Type-only' : null}
                </li>
              )
            case 'export-local-name':
              return <li key={i}>Export Local Name: {JSON.stringify(v.value)}</li>
            case 'export-imported-name':
              return <li key={i}>Re-export Imported Name: {JSON.stringify(v.value)}</li>
            case 'export-reexport':
              return (
                <li key={i}>
                  Re-export {v.name === undefined ? '*' : JSON.stringify(v.name)} from{' '}
                  {JSON.stringify(v.from)}
                  {v.importName != null ? ` (imported name ${JSON.stringify(v.importName)})` : null}
                  {v.typeOnly ? ' · Type-only' : null}
                </li>
              )
          }
          throw new Error(`Invalid type: ${String(type satisfies never)}`)
        })}
      </ul>
    </div>,
    document.getElementById('tooltips')!,
  )
}
