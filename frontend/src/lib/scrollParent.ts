/** 最近的可滚动祖先。页面本身不滚动，滚的是 MainLayout 里的 <main>。 */
export function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null
  while (node) {
    const style = getComputedStyle(node)
    if (/(auto|scroll|overlay)/.test(style.overflowY)) return node
    node = node.parentElement
  }
  return null
}

/** 吸顶工具栏的高度（带通知条时会变高）：跳转时给它让出位置 */
export function toolbarHeight(scrollEl: HTMLElement | null): number {
  const first = scrollEl?.firstElementChild as HTMLElement | null | undefined
  return first && getComputedStyle(first).position === 'sticky' ? first.offsetHeight : 0
}
