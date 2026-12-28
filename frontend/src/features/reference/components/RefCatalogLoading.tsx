/**
 * 参考片库首次加载期间的整页骨架。
 *
 * 按主界面的结构画：舞台（黑底）+ 左上片名区 + 底部坞（走带 / 片段条 / 片单）。
 * 布局类直接复用 RefLibrary 的 .rfc / .rfc-stage / .rfc-dock / .rfc-transport /
 * .rfc-segbar / .rfc-films，数据到了之后布局不跳。
 *
 * 原先是居中卡片 + .rfc-empty-spinner，但那个转圈从未定义样式（2026-11-24 查），
 * 实际只显示两行字。骨架样式见 styles/reference/import-empty.css 的 .rfc-skel-*。
 */
export function RefCatalogLoading() {
  return (
    <div className="rfc" role="status" aria-label="正在读取参考片库">
      <div className="rfc-stage" aria-hidden="true">
        <div className="rfc-scrim rfc-scrim-t" />
        <div className="rfc-scrim rfc-scrim-b" />
        <div className="rfc-skel-head">
          <span className="rfc-skel-b rfc-skel-eyebrow" />
          <span className="rfc-skel-b rfc-skel-title" />
          <span className="rfc-skel-b rfc-skel-desc" />
        </div>
        <div className="rfc-dock">
          <div className="rfc-transport">
            <span className="rfc-skel-b rfc-skel-play" />
            <span className="rfc-skel-b rfc-skel-time" />
          </div>
          <div className="rfc-segbar">
            {/* 时间轴上的片段按起止定位：错开宽度，看起来像真实切分而不是等分色块 */}
            {[[0, 17], [18, 23], [42, 14], [57, 26], [84, 16]].map(([left, width]) => (
              <span key={left} className="rfc-skel-b rfc-skel-seg" style={{ left: `${left}%`, width: `${width}%` }} />
            ))}
          </div>
          <div className="rfc-films">
            {Array.from({ length: 6 }, (_, i) => (
              <span key={i} className="rfc-skel-b rfc-skel-film" />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
