package com.fengmotion.server.project.service;

import java.time.Instant;
import java.util.List;

import org.springframework.stereotype.Service;

import com.fengmotion.server.project.domain.ProjectTrack;
import com.fengmotion.server.project.store.ProjectTrackStore;

import lombok.RequiredArgsConstructor;

/**
 * 在项目建立时为其创建基础轨道。
 *
 * <p><strong>为什么放在项目侧而不是工作流侧</strong>：一支片有几条轨，是这支片的结构，
 * 由它实际用到什么决定（画面、字幕、音乐、图片……），不是视频类型事先规定的。
 * 工作流只回答「用什么方法做」，不回答「必须有几条轨」——
 * 把轨道数写进工作流，等于给所有用这个类型做的片子套同一个模板。</p>
 *
 * <p><strong>为什么只建一条基础轨</strong>：项目刚建立时只有片头画面，还没有字幕和音乐。
 * 这里建立的是「可以放东西的画布」以及一条画面轨；
 * 后续字幕、音乐等轨道随实际内容出现，而不是一开始就摆好空架。</p>
 */
@Service
@RequiredArgsConstructor
public class ProjectTrackInitializer {

    /** 基础画面轨的稳定标识：同一项目内保持不变。 */
    public static final String BASE_PICTURE = "picture";

    private final ProjectTrackStore tracks;

    /**
     * 为项目创建基础轨道；已经存在时不重复建立。
     *
     * @param projectId 项目 ID
     */
    public void initialize(String projectId) {
        if (tracks.initialized(projectId)) return;
        tracks.replace(projectId, List.of(new ProjectTrack(projectId, BASE_PICTURE, "画面", "shape", 0,
                ProjectTrack.ORIGIN_PROJECT, Instant.now())), List.of());
    }
}
