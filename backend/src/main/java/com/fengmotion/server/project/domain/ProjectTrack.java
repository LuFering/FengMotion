package com.fengmotion.server.project.domain;

import java.time.Instant;

/**
 * 项目当前的一条轨道。
 *
 * <p><strong>为什么轨是项目实体而不是渲染产物</strong>：轨道是「这支片由哪几层组成」的结构，
 * 在项目建立时就存在，随编辑变化；渲染只是把当时的轨道状态定格存档。
 * 把轨只挂在成片清单上，会导致未出片的时间线没有任何结构可显示 —— 那不是「还没做」，
 * 而是软件压根没有这块可以放东西的板。</p>
 *
 * <p><strong>kind 的取值范围</strong>与渲染采集、{@code VideoTimeline.KINDS} 一致：
 * {@code shape}、{@code text}、{@code audio}、{@code video}、{@code image}。
 * 两处必须同源，否则预览与成片会对同一支片给出不同解释。</p>
 *
 * @param projectId 所属项目
 * @param trackId   轨的稳定标识；同一项目内唯一，跨版本不变
 * @param name      显示名
 * @param kind      轨道类型，见上述取值范围
 * @param ordinal   排序，从 0 起
 * @param origin    来源：{@code project} 由项目自身建立，{@code backfill} 由旧成片回填
 * @param createdAt 建立时间
 */
public record ProjectTrack(String projectId, String trackId, String name, String kind,
                           int ordinal, String origin, Instant createdAt) {

    /** 渲染与采集共用的轨道类型。 */
    public static final java.util.Set<String> KINDS = java.util.Set.of("shape", "text", "audio", "video", "image");

    /** 项目自身建立的轨道。 */
    public static final String ORIGIN_PROJECT = "project";
    /** 由旧成片清单回填的轨道：历史数据，不代表当前编辑状态。 */
    public static final String ORIGIN_BACKFILL = "backfill";
}
