package com.fengmotion.server.project.store;

import java.util.List;

import com.fengmotion.server.project.domain.ProjectTrack;
import com.fengmotion.server.project.domain.ProjectTrackClip;

/**
 * 项目当前轨道的持久化。
 *
 * <p>这里只负责「项目现在有哪些轨、轨上有什么片段」。
 * 某一版成片的结构仍由成片清单承担，两者不互相替代：
 * 前者随编辑变化，后者是出片时刻的定格。</p>
 *
 * <p>写入都是整项目替换：轨与片段一起写，避免出现「轨换了、片段还挂在旧轨上」的中间态。</p>
 */
public interface ProjectTrackStore {

    /**
     * 读取项目当前轨道，按 ordinal 升序。
     *
     * @param projectId 项目 ID
     * @return 轨道列表；从未建立时为空列表
     */
    List<ProjectTrack> tracks(String projectId);

    /**
     * 读取项目当前片段。
     *
     * @param projectId 项目 ID
     * @return 片段列表；没有时为空列表
     */
    List<ProjectTrackClip> clips(String projectId);

    /**
     * 用给定内容整体替换项目当前轨道与片段。
     *
     * <p>调用方负责保证 trackId 与 clipId 在项目内唯一、kind 合法；
     * 这里只做持久化，不替调用方推断结构。</p>
     *
     * @param projectId 项目 ID
     * @param tracks    新的轨道集合，可为空
     * @param clips     新的片段集合，可为空
     */
    void replace(String projectId, List<ProjectTrack> tracks, List<ProjectTrackClip> clips);

    /**
     * 是否已经为该项目建立过轨道。
     *
     * <p>用于区分「项目本来没有轨」与「项目有轨但为空」，避免每次读取都重复回填。</p>
     *
     * @param projectId 项目 ID
     * @return 存在至少一条轨道时为 true
     */
    boolean initialized(String projectId);
}
