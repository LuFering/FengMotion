package com.fengmotion.server.creation.skillworkflow.domain;

/** 一步声称产出、并被服务器实际读到的文件（项目相对路径 + 内容 hash）。 */
public record SkillStepArtifact(String path, String sha256, long sizeBytes) { }
