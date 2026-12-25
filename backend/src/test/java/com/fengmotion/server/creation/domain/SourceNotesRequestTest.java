package com.fengmotion.server.creation.domain;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.domain.SourceTarget;
import java.util.List;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class SourceNotesRequestTest {
    private final ObjectMapper mapper = new ObjectMapper();

    private ObjectNode body() {
        var node = mapper.createObjectNode().put("outputMode", "draft").put("baseVersion", 2)
                .put("intent", "调整两处").put("sourceHash", "files=2;sha256=" + "1".repeat(64));
        var notes = node.putArray("sourceTargets");
        for (String name : List.of("A", "B")) {
            var target = new SourceTarget("src/" + name + ".tsx", 3, 7, "a".repeat(64), "<" + name + " />");
            notes.addObject().put("instruction", name + "\n改色").set("target", mapper.valueToTree(target));
        }
        return node;
    }

    @Test void retainsOrderedTargetsAcrossSkillSelectionAndJobSerialization() throws Exception {
        var request = mapper.treeToValue(body(), CreateRequest.class);
        request.validateOutputMode();
        var job = request.withSkill("none");
        assertEquals(request.sourceTargets(), job.sourceTargets());
        var restored = mapper.readValue(mapper.writeValueAsBytes(job), CreateRequest.class);
        restored.validateOutputMode();
        assertEquals(mapper.valueToTree(job), mapper.valueToTree(restored));
        assertEquals(job.sourceTargets(), restored.sourceTargets());
        assertEquals("B\n改色", job.sourceTargets().getLast().instruction());
    }

    private void reject(ObjectNode body) throws Exception {
        var request = mapper.treeToValue(body, CreateRequest.class);
        assertThrows(ApiException.class, request::validateOutputMode);
    }

    @Test void requiresAnExclusiveDraftWithBoundedInstructions() throws Exception {
        reject(body().put("outputMode", "ask"));
        reject(body().putNull("baseVersion"));
        reject(body().putNull("sourceHash"));
        reject(body().put("previewImage", "image"));
        for (String mode : List.of("target", "scope", "skillStep")) {
            var request = body();
            request.putObject(mode);
            reject(request);
        }
        for (String text : List.of("", "  ", "a\u0001b", "字".repeat(2001))) {
            var request = body();
            ((ObjectNode) request.at("/sourceTargets/1")).put("instruction", text);
            reject(request);
        }
        var request = body();
        var notes = request.withArray("sourceTargets");
        notes.remove(1);
        reject(request);
        notes.addNull();
        reject(request);
        notes.remove(1);
        while (notes.size() < 9) notes.add(notes.get(0));
        reject(request);
        notes.removeAll();
        reject(request);
    }
}
