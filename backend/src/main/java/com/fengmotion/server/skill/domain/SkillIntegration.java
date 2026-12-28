package com.fengmotion.server.skill.domain;

import java.util.List;
import com.fasterxml.jackson.databind.JsonNode;

/** Independent, revisioned connection notes. A checked description is not a tested film. */
public record SkillIntegration(String skillId, long revision, String status, Source source, JsonNode spec,
                               List<Check> checks, boolean executionReady, String checkedAt) {
    public record Source(String packageId, String commitSha, String skillPath, String contentHash) { }
    public record Check(String id, String label, String status, String message) { }
}
