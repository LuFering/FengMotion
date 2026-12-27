package com.fengmotion.server.skill.service;

/** A text-only proposal. No file tools, commands, activation or claims of runtime success. */
public interface SkillIntegrationDraftModel {
    String propose(String source);
    default String propose(String source, com.fengmotion.server.harness.client.NativeHarnesses.Selection selection) {
        return propose(source);
    }
}
