package com.fengmotion.server.asset.store;

import java.util.Map;

/**
 * 素材的全量分类计数（facets）。
 *
 * <p>口径：这些计数**不受当前筛选影响**，是「库里一共有哪些取值、各多少条」。
 * 若跟着筛选变化，用户就永远看不到其他分类还有多少东西，也就没机会切过去。</p>
 *
 * @param total        素材记录数
 * @param originalFiles 不重复的原文件路径数
 * @param originalBytes 原文件登记字节数，按路径去重，不含缩略图与缓存
 * @param mediaTypes   mediaType → 条数
 * @param sourceTypes  sourceType → 条数
 * @param reviewStatus reviewStatus → 条数
 * @param availability availability → 条数
 * @param licenseStatus licenseStatus → 条数
 * @param projects     归属项目 ID → 条数；只含至少有一条素材的项目
 * @param unassigned   未归属任何项目的条数
 */
public record AssetCounts(
        int total,
        int originalFiles,
        long originalBytes,
        Map<String, Integer> mediaTypes,
        Map<String, Integer> sourceTypes,
        Map<String, Integer> reviewStatus,
        Map<String, Integer> availability,
        Map<String, Integer> licenseStatus,
        Map<String, Integer> projects,
        int unassigned) {
}
