/** 曲库页头下面那一行：打字找 + 排法 */

import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { MagnifyingGlass, SortAscending, X } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { createMatcher } from '@/services/libraryIndex'
import { useT } from '@/i18n'

/**
 * 筛选的字放在地址里（?q=）：点进一位歌手再退回来，筛的还是那几个；
 * 从左边重新点「曲库」进来则是干净的。写地址稍等一拍，不跟着每个键走。
 */
export function useLibraryFilter() {
  const [params, setParams] = useSearchParams()
  const [query, setQuery] = useState(() => params.get('q') ?? '')
  const deferred = useDeferredValue(query)
  const match = useMemo(() => createMatcher(deferred), [deferred])

  useEffect(() => {
    if (query === (params.get('q') ?? '')) return
    const timer = setTimeout(() => {
      setParams(prev => {
        const next = new URLSearchParams(prev)
        if (query) next.set('q', query)
        else next.delete('q')
        return next
      }, { replace: true })
    }, 300)
    return () => clearTimeout(timer)
  }, [query, params, setParams])

  return { query, setQuery, match }
}

export function LibraryTools<S extends string>({ query, onQuery, sort, options, onSort, children }: {
  query: string
  onQuery: (value: string) => void
  sort?: S
  options?: Array<{ value: S; label: string }>
  onSort?: (value: S) => void
  children?: ReactNode
}) {
  const { t } = useT()
  const label = t('library.find')
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <div className="relative min-w-[170px] max-w-[420px] flex-1">
        <MagnifyingGlass size={17} aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-3" />
        <Input
          type="search"
          value={query}
          onChange={e => onQuery(e.target.value)}
          placeholder={label}
          aria-label={label}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          className="pl-11 pr-11 [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => onQuery('')}
            aria-label={t('action.clear')}
            className="press-pop absolute right-0 top-0 grid h-11 w-11 place-items-center text-ink-3 hover:text-ink"
          >
            <X size={16} weight="bold" />
          </button>
        )}
      </div>
      {options && sort && onSort && options.length > 1 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" aria-label={t('library.sortLabel', { name: options.find(o => o.value === sort)?.label ?? '' })}>
              <SortAscending size={18} />
              {options.find(o => o.value === sort)?.label}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup value={sort} onValueChange={value => onSort(value as S)}>
              {options.map(o => <DropdownMenuRadioItem key={o.value} value={o.value}>{o.label}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {children}
    </div>
  )
}
