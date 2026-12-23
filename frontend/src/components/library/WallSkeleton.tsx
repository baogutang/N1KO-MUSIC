/** 封面墙的骨架：方块（或圆）+ 两行图注，位置和真实卡片一致，换成真内容时版面不跳 */
export function WallSkeleton({ minColumn, round = false, count = 18 }: { minColumn: number; round?: boolean; count?: number }) {
  return (
    <div
      aria-hidden="true"
      className="grid gap-x-4 gap-y-6"
      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${minColumn}px), 1fr))` }}
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={round ? 'flex flex-col items-center' : undefined}>
          <div className={`skeleton cover-frame aspect-square w-full${round ? ' rounded-full' : ''}`} />
          <div className="skeleton mt-2.5 h-3.5 w-2/3 rounded-pill" />
          <div className="skeleton mt-2 h-3 w-1/3 rounded-pill" />
        </div>
      ))}
    </div>
  )
}
