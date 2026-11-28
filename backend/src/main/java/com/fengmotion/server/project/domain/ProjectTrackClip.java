package com.fengmotion.server.project.domain;

import java.time.Instant;

/**
 * 项目当前轨道上的一个片段。
 *
 * <p>它描述的是「项目现在长什么样」，不是「某一版成片曾经长什么样」。
 * 版本结果仍然由成片清单承担；两者职责不同，不应互相替代。</p>
 *
 * @param projectId  所属项目
 * @param clipId     片段稳定标识；同一项目内唯一
 * @param trackId    所属轨道
 * @param name       显示名
 * @param kind       片段类型，与 {@link ProjectTrack#KINDS} 同源
 * @param startMs    相对片头的起点（毫秒）
 * @param durationMs 时长（毫秒），必须为正
 * @param updatedAt  最后更新时间
 */
public record ProjectTrackClip(String projectId, String clipId, String trackId, String name, String kind,
                               long startMs, long durationMs, Instant updatedAt) {

    /**
     * 是否能作为有效片段参与时间线展示。
     *
     * @return 时长为正且起点非负时为 true
     */
    public boolean valid() {
        return durationMs > 0 && startMs >= 0 && ProjectTrack.KINDS.contains(kind);
    }
}
