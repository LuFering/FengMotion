package com.fengmotion.server.skill.domain;

/** Import/delete/enable changes invalidate auxiliary retrieval independently of workflow selection. */
public record SkillCatalogChanged(String packageId) { }
