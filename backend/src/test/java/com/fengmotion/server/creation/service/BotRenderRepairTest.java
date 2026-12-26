package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

class BotRenderRepairTest {
    private static final String ORIGINAL = """
            {"entry":"src/missing.tsx","compositionId":"Old","width":640,"extra":{"keep":true}}
            """;
    private static final String INLINE = """
            import {Composition, registerRoot} from 'remotion';
            registerRoot(() => <Composition id="Main" component={() => <div>画面</div>}
                width={640} height={360} fps={30} durationInFrames={60} />);
            """;
    private final ObjectMapper json = new ObjectMapper();
    private final BotRenderRepair repair = new BotRenderRepair(json, "", "", "node");
    private final ObjectNode input = json.createObjectNode();
    @TempDir Path workspace;
    private Path config, index;

    @BeforeEach void project() throws IOException {
        config = Files.writeString(workspace.resolve("film.config.json"), ORIGINAL);
        index = Files.writeString(Files.createDirectories(workspace.resolve("src")).resolve("index.tsx"), INLINE);
    }

    @Test void correctsOnlyInvalidFieldsAndLeavesTheSecondRunByteIdentical() throws IOException {
        var result = repair.prepare(workspace, input);
        assertEquals("[\"film.config.json\"]", result.get("changedFiles").toString());
        assertEquals("src/index.tsx", result.get("entry").textValue());
        assertEquals("Main", result.get("compositionId").textValue());
        assertFalse(result.get("summary").asText().isBlank());
        var validated = new ProjectFilmConfig(json).read(workspace);
        assertEquals("src/index.tsx", validated.entry());
        assertEquals("Main", validated.compositionId());
        assertEquals(640, validated.width());
        String candidate = Files.readString(config);
        assertTrue(json.readTree(candidate).at("/extra/keep").asBoolean());
        assertTrue(repair.prepare(workspace, input).get("changedFiles").isEmpty());
        assertEquals(candidate, Files.readString(config));
        assertEquals(INLINE, Files.readString(index));
    }

    @Test void asksAboutEntryThenCompositionAndNeverWritesUntilBothAreConfirmed() throws IOException {
        Files.writeString(index, "import {registerRoot} from 'remotion';import {Root} from './Root';registerRoot(Root)");
        Files.writeString(index.resolveSibling("Root.tsx"), """
                import {Composition,Folder} from 'remotion';
                const Unused = () => <Composition id="Old"/>;
                export const Root: React.FC = () => <Folder name="Clips">
                  <Composition id="开场"/><Composition id={'正片'}/>
                </Folder>;
                """);
        Files.writeString(index.resolveSibling("teaser.jsx"), INLINE);
        var chooseEntry = repair.prepare(workspace, input);
        assertTrue(chooseEntry.hasNonNull("question"));
        assertEquals("entry", chooseEntry.get("field").asText());
        assertEquals("[\"src/index.tsx\",\"src/teaser.jsx\"]", chooseEntry.get("choices").toString());
        assertEquals(ORIGINAL, Files.readString(config));
        input.put("entry", "src/index.tsx");
        var chooseId = repair.prepare(workspace, input);
        assertEquals("compositionId", chooseId.get("field").asText());
        assertEquals("src/index.tsx", chooseId.get("entry").asText());
        assertEquals("[\"开场\",\"正片\"]", chooseId.get("choices").toString());
        assertEquals(ORIGINAL, Files.readString(config));
        input.put("compositionId", "Old");
        assertThrows(IOException.class, () -> repair.prepare(workspace, input));
        assertEquals(ORIGINAL, Files.readString(config));
        input.put("compositionId", "正片");
        assertEquals("正片", repair.prepare(workspace, input).get("compositionId").textValue());
        assertEquals("正片", new ProjectFilmConfig(json).read(workspace).compositionId());
    }

    @Test void preservesValidSelectionEvenWhenThereAreOtherEntriesAndCompositions() throws IOException {
        String original = ORIGINAL.replace("missing.tsx", "index.tsx").replace("Old", "Main");
        Files.writeString(config, original);
        Files.writeString(index.resolveSibling("other.tsx"), INLINE);
        Files.writeString(index, INLINE.replace("<Composition", "<><Composition id='Intro'/><Composition")
                .replace("/>);", "/></>);"));
        assertTrue(repair.prepare(workspace, input).get("changedFiles").isEmpty());
        assertThrows(IOException.class, () -> repair.prepare(workspace, input.put("entry", "src/other.tsx")));
        input.removeAll();
        assertThrows(IOException.class, () -> repair.prepare(workspace, input.put("compositionId", "Intro")));
        assertEquals(original, Files.readString(config));
    }

    @Test void failsClosedOnUnknownRegistrationAndDoesNotRedirectToAnUnrelatedEntry() throws IOException {
        Files.writeString(index, "// " + INLINE.replace("\n", " "));
        assertThrows(IOException.class, () -> repair.prepare(workspace, input));
        Files.writeString(index, INLINE.replace("\"Main\"", "{dynamicId}"));
        Files.writeString(index.resolveSibling("other.tsx"), INLINE);
        assertThrows(IOException.class, () -> repair.prepare(workspace, input));
        assertEquals(ORIGINAL, Files.readString(config));
        String original = ORIGINAL.replace("missing.tsx", "index.tsx");
        Files.writeString(config, original);
        assertThrows(IOException.class, () -> repair.prepare(workspace, input));
        assertEquals(original, Files.readString(config));
    }

    @Test void rejectsMalformedOrHostManagedConfigAndStarterPlaceholdersWithoutWriting() throws IOException {
        for (String broken : new String[]{"{", "null", "[]", "{}{}", "{\"entry\":1,\"entry\":2}", "{\"format\":\"shot-timeline-v1\"}"}) {
            Files.writeString(config, broken);
            var failure = assertThrows(IOException.class, () -> repair.prepare(workspace, input), broken);
            assertFalse(failure.getMessage().contains(workspace.toString()));
            assertEquals(broken, Files.readString(config));
        }
        Files.writeString(config, ORIGINAL);
        Files.writeString(index.resolveSibling("Scene.tsx"), "// " + ProjectFilmConfig.STARTER_PLACEHOLDER);
        assertThrows(IOException.class, () -> repair.prepare(workspace, input));
        assertEquals(ORIGINAL, Files.readString(config));
    }

    @Test void rejectsUnlistedPathsLinksAndOversizeSources() throws IOException {
        input.put("entry", "../outside.tsx");
        assertThrows(IOException.class, () -> repair.prepare(workspace, input));
        input.removeAll();
        var link = Files.createSymbolicLink(index.resolveSibling("link.tsx"), index);
        assertThrows(IOException.class, () -> repair.prepare(workspace, input));
        Files.delete(link);
        Files.writeString(index, "x".repeat(1_048_577));
        assertThrows(IOException.class, () -> repair.prepare(workspace, input));
        assertEquals(ORIGINAL, Files.readString(config));
        Path other = Files.move(config, config.resolveSibling("other.json"));
        Files.createSymbolicLink(config, other);
        assertThrows(IOException.class, () -> repair.prepare(workspace, input));
        assertEquals(ORIGINAL, Files.readString(other));
    }

    @Test void cancelledInspectionLeavesConfigUntouchedAndPreservesTheInterrupt() throws IOException {
        Thread.currentThread().interrupt();
        try {
            assertThrows(InterruptedIOException.class, () -> repair.prepare(workspace, input));
            assertTrue(Thread.currentThread().isInterrupted());
        } finally { Thread.interrupted(); }
        assertEquals(ORIGINAL, Files.readString(config));
    }

    @Test void parserFailureIsActionableAndDoesNotExposeMachinePaths() throws IOException {
        var missing = new BotRenderRepair(json, workspace.resolve("absent").toString(), "", "node");
        var failure = assertThrows(IOException.class, () -> missing.prepare(workspace, input));
        assertTrue(failure.getMessage().contains("解析器"));
        assertFalse(failure.getMessage().contains(workspace.toString()));
        assertEquals(ORIGINAL, Files.readString(config));
    }
}
