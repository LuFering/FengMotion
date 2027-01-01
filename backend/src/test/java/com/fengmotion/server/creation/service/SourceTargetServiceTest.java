package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Optional;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.domain.SourceTarget;
import com.fengmotion.server.project.service.*;
import com.fengmotion.server.project.store.*;
import com.fengmotion.server.render.service.SourceTargetInspector;

class SourceTargetServiceTest {
    @TempDir Path root;
    private final String original = "export const Title = () => <h1 style={{fontSize: 60}}>Coffee</h1>;\nexport const End = () => <div>Keep outro</div>;\n";
    private final CreateAgentRunner agent = mock(CreateAgentRunner.class);
    private SourceTargetService targets;
    private SourceTargetService.Resolved selected;
    private ProjectWorktreeService worktrees;

    @BeforeEach void setup() throws Exception {
        Path modules = Path.of("../frontend/node_modules").toAbsolutePath().normalize();
        Assumptions.assumeTrue(Files.isDirectory(modules.resolve("@babel/parser")));
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), original);
        Files.writeString(root.resolve("film.config.json"), "{\"entry\":\"src/index.tsx\",\"compositionId\":\"Main\"}");
        Files.writeString(root.resolve("prompt.original.md"), "Make a short coffee video");
        var projects = mock(ProjectRepository.class);
        when(projects.findById("project")).thenReturn(Optional.of(new Project("project", "Coffee", null, null, root.toString(), Instant.now())));
        worktrees = new ProjectWorktreeService(projects, mock(ProjectSceneRepository.class), new ProjectOperationLock());
        targets = new SourceTargetService(projects, worktrees, new SourceTargetInspector(new ObjectMapper(),
                Path.of("remotion").toAbsolutePath().toString(), modules.toString(), "node"), new ProjectSourceSnapshots());
        selected = targets.resolve("project", new SourceTargetService.Selection("src/index.tsx:1:" + (original.indexOf("<h1") + 1), hash(original)));
    }

    private String hash(String text) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-1").digest(text.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    private CreateRequest request(SourceTarget target) {
        return new CreateRequest("把标题改成两行", null, null, 0L, null, "targeted", null, null, null,
                null, null, null, null, "draft", selected.sourceHash(), target);
    }

    private void candidate(java.util.function.Consumer<Path> mutate) {
        doAnswer(invocation -> {
            Path workspace = invocation.getArgument(0);
            assertNotEquals(root, workspace);
            assertTrue(Files.readString(workspace.resolve("prompt.original.md")).contains("coffee"));
            assertTrue(((String) invocation.getArgument(1)).contains("<selected-jsx>"));
            assertFalse(((String) invocation.getArgument(1)).contains("旧工程多轨化"));
            mutate.accept(workspace);
            return new CreateAgentRunner.AgentOutcome("标题已修改", 1, true, true, true, "before", "after");
        }).when(agent).run(any(), any(), any(), any(), any(), any(), any(), any());
    }

    private void write(Path path, String text) {
        try { Files.writeString(path, text); } catch (Exception failure) { throw new RuntimeException(failure); }
    }

    @Test void resolvesExactJsxAndWritesOnlyTheSelectedElementFromIsolatedCandidate() throws Exception {
        assertEquals("<h1 style={{fontSize: 60}}>Coffee</h1>", selected.target().code());
        assertEquals(64, selected.target().fileHash().length());
        var legacy = targets.resolve("project", new SourceTargetService.Selection("src/index.tsx:1:" + (original.indexOf("<h1") + 1), hash(original).substring(0, 16)));
        assertEquals(selected.target(), legacy.target());
        candidate(workspace -> write(workspace.resolve("src/index.tsx"), original.replace("Coffee", "Coffee<br />Facts")));
        var result = targets.run(root, request(selected.target()), "edit", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project");
        assertTrue(result.changed());
        assertTrue(worktrees.read("project").dirty());
        assertEquals(original.replace("Coffee", "Coffee<br />Facts"), Files.readString(root.resolve("src/index.tsx")));
        assertFalse(Files.exists(root.resolve(".fengmotion/source-write.lock")));
        try (var snapshots = Files.list(root.resolve(".fengmotion/source-snapshots"))) { assertEquals(0, snapshots.count()); }
    }

    @Test void staleFileAndForgedOriginalCodeAreRejectedBeforeAgent() throws Exception {
        var old = selected.target();
        assertEquals("source_changed", assertThrows(ApiException.class, () -> targets.validate(root,
                new SourceTarget(old.file(), old.line(), old.column(), old.fileHash(), "<h1>Forged</h1>"))).getCode());
        Files.writeString(root.resolve("src/index.tsx"), original + "\n// external edit\n");
        assertEquals("source_changed", assertThrows(ApiException.class, () -> targets.run(root, request(old), "edit",
                ResourceContextBuilder.ResourceContext.EMPTY, agent, "project")).getCode());
        verifyNoInteractions(agent);
    }

    @Test void allowsRelatedSameFileEditsWhileKeepingSyntaxValidation() throws Exception {
        String updated = "import React from 'react';\n" + original.replace("Coffee", "Coffee<br />Facts");
        candidate(workspace -> write(workspace.resolve("src/index.tsx"), updated));
        var result = targets.run(root, request(selected.target()), "edit",
                ResourceContextBuilder.ResourceContext.EMPTY, agent, "project");
        assertTrue(result.changed());
        assertEquals(updated, Files.readString(root.resolve("src/index.tsx")));
    }

    @Test void allowsAssociatedFileEditsAndStillRejectsInvalidSyntax() throws Exception {
        candidate(workspace -> {
            write(workspace.resolve("src/index.tsx"), original.replace("Coffee", "Changed"));
            write(workspace.resolve("src/helper.ts"), "export const changed = true");
        });
        var result = targets.run(root, request(selected.target()), "edit",
                ResourceContextBuilder.ResourceContext.EMPTY, agent, "project");
        assertTrue(result.changed());
        assertTrue(Files.isRegularFile(root.resolve("src/helper.ts")));
        Files.writeString(root.resolve("src/index.tsx"), original);
        Files.deleteIfExists(root.resolve("src/helper.ts"));
        candidate(workspace -> write(workspace.resolve("src/index.tsx"), original.replace("Coffee", "{broken syntax")));
        assertEquals("source_target_invalid", assertThrows(ApiException.class, () -> targets.run(root,
                request(selected.target()), "edit", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project")).getCode());
        assertEquals(original, Files.readString(root.resolve("src/index.tsx")));
    }

    @Test void concurrentWorkingEditIsPreservedAndCandidateIsDiscarded() throws Exception {
        candidate(workspace -> {
            write(workspace.resolve("src/index.tsx"), original.replace("Coffee", "AI title"));
            write(root.resolve("src/index.tsx"), original.replace("Coffee", "Manual title"));
        });
        assertEquals("source_changed", assertThrows(ApiException.class, () -> targets.run(root,
                request(selected.target()), "edit", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project")).getCode());
        assertEquals(original.replace("Coffee", "Manual title"), Files.readString(root.resolve("src/index.tsx")));
    }

    @Test void rejectsPathEscapesSymlinksAndNonJsxPositions() throws Exception {
        assertThrows(ApiException.class, () -> targets.resolve("project", new SourceTargetService.Selection("../external.tsx:1:1", hash(original))));
        assertThrows(ApiException.class, () -> targets.resolve("project", new SourceTargetService.Selection("src/index.tsx:1:1", hash(original))));
        Path external = Files.createTempFile("source-target-external", ".tsx");
        try {
            Files.writeString(external, original);
            Files.createSymbolicLink(root.resolve("src/linked.tsx"), external);
            assertThrows(ApiException.class, () -> targets.resolve("project", new SourceTargetService.Selection("src/linked.tsx:1:27", hash(original))));
        } finally { Files.deleteIfExists(external); }
    }

    @Test void rejectsTargetsOutsideSnapshotScopeBeforeAcceptingAnEdit() throws Exception {
        Files.createDirectory(root.resolve("untracked"));
        Files.writeString(root.resolve("untracked/Title.tsx"), original);
        assertEquals("source_target_invalid", assertThrows(ApiException.class, () -> targets.resolve("project",
                new SourceTargetService.Selection("untracked/Title.tsx:1:" + (original.indexOf("<h1") + 1), hash(original)))).getCode());
        Files.writeString(root.resolve("Title.tsx"), original);
        assertEquals("Title.tsx", targets.resolve("project", new SourceTargetService.Selection(
                "Title.tsx:1:" + (original.indexOf("<h1") + 1), hash(original))).target().file());
        verifyNoInteractions(agent);
    }

    @Test void writeGuardPreventsCandidateFromOverwritingAnActiveManualWriter() throws Exception {
        candidate(workspace -> write(workspace.resolve("src/index.tsx"), original.replace("Coffee", "AI title")));
        try (var guard = SourceWriteGuard.acquire(root)) {
            assertEquals("source_busy", assertThrows(ApiException.class, () -> targets.run(root,
                    request(selected.target()), "edit", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project")).getCode());
        }
        assertEquals(original, Files.readString(root.resolve("src/index.tsx")));
    }

    @Test void unicodeAcrossPipeChunksKeepsExactSourceOffsets() {
        Path modules = Path.of("../frontend/node_modules").toAbsolutePath().normalize();
        var inspector = new SourceTargetInspector(new ObjectMapper(), Path.of("remotion").toAbsolutePath().toString(), modules.toString(), "node");
        String source = "//" + "汉".repeat(30_000) + "\n" + original;
        var span = inspector.inspect(source, 2, original.indexOf("<h1") + 1);
        assertEquals(source.indexOf("<h1"), span.start());
        assertEquals(source.indexOf("</h1>") + "</h1>".length(), span.end());
        assertEquals("<h1 style={{fontSize: 60}}>Coffee</h1>", span.code());
    }

    private static final String TITLE = "<h1 style={{fontSize: 60}}>Coffee</h1>";
    private static final String OUTRO = "<div>Keep outro</div>";
    private static final String OTHER = "export const Other = () => <p>Other</p>;\n";

    /* 文件指纹取提交时刻的值：测试里新增文件后 setup 算出的 sourceHash 已过期。 */
    private CreateRequest batch(java.util.List<CreateRequest.SourceNote> notes) {
        return new CreateRequest("批量修改", null, null, 0L, null, null, null, null, null, null, null, null, null, "draft",
                ProjectWorktreeService.fingerprint(root), null, null, null, null, notes);
    }

    /* 以 JSX 原文定位目标：行列按脚本规则（1 基行列）由原文下标推出，指纹为文件 SHA-256。 */
    private SourceTarget target(String file, String content, String code) throws Exception {
        int offset = content.indexOf(code);
        assertTrue(offset >= 0 && content.indexOf(code, offset + 1) < 0, "target code must occur exactly once");
        int line = 1;
        int column = 1;
        for (int index = 0; index < offset; index++) {
            if (content.charAt(index) == '\n') { line++; column = 1; } else column++;
        }
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        return new SourceTarget(file, line, column, hash, code);
    }

    private void batchCandidate(java.util.function.BiConsumer<Path, String> mutate) {
        doAnswer(invocation -> {
            Path workspace = invocation.getArgument(0);
            String prompt = invocation.getArgument(1);
            assertNotEquals(root, workspace);
            assertTrue(prompt.contains("优先修改各段 JSX"));
            assertFalse(prompt.contains("旧工程多轨化"));
            mutate.accept(workspace, prompt);
            return new CreateAgentRunner.AgentOutcome("已按序号修改", 1, true, true, true, "before", "after");
        }).when(agent).run(any(), any(), any(), any(), any(), any(), any(), any());
    }

    private String runBatch(java.util.List<CreateRequest.SourceNote> notes) {
        return assertThrows(ApiException.class, () -> targets.run(root, batch(notes), "edit",
                ResourceContextBuilder.ResourceContext.EMPTY, agent, "project")).getCode();
    }

    @Test void batchRunsTheAgentOnceAndWritesEverySegmentAfterLengthChangesInTheSameFile() throws Exception {
        Files.writeString(root.resolve("src/Other.tsx"), OTHER);
        /* 同一文件的两段故意倒序给出：核对按原起点排序，提示仍按给出顺序编号。 */
        var notes = java.util.List.of(new CreateRequest.SourceNote("片尾改成告别", target("src/index.tsx", original, OUTRO)),
                new CreateRequest.SourceNote("标题改成两行", target("src/index.tsx", original, TITLE)),
                new CreateRequest.SourceNote("另一文件改文案", target("src/Other.tsx", OTHER, "<p>Other</p>")));
        var outro = notes.get(0).target();
        var title = notes.get(1).target();
        batchCandidate((workspace, prompt) -> {
            assertTrue(prompt.contains("【目标 1】src/index.tsx:" + outro.line() + ":" + outro.column() + "\n要求：片尾改成告别\n<selected-jsx>\n" + OUTRO));
            assertTrue(prompt.contains("【目标 2】src/index.tsx:" + title.line() + ":" + title.column() + "\n要求：标题改成两行\n<selected-jsx>\n" + TITLE));
            assertTrue(prompt.contains("【目标 3】src/Other.tsx:1:" + (OTHER.indexOf("<p>") + 1) + "\n要求：另一文件改文案"));
            assertEquals(-1, prompt.indexOf("【目标 4】"));
            write(workspace.resolve("src/index.tsx"), original.replace(TITLE, "<h1 style={{fontSize: 60}}>Coffee<br />Facts</h1>")
                    .replace(OUTRO, "<div>Bye</div>"));
            write(workspace.resolve("src/Other.tsx"), OTHER.replace("<p>Other</p>", "<p>Other scene</p>"));
        });
        var result = targets.run(root, batch(notes), "edit", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project");
        assertTrue(result.changed());
        verify(agent, times(1)).run(any(), any(), any(), any(), any(), any(), any(), any());
        assertEquals(original.replace(TITLE, "<h1 style={{fontSize: 60}}>Coffee<br />Facts</h1>").replace(OUTRO, "<div>Bye</div>"),
                Files.readString(root.resolve("src/index.tsx")));
        assertEquals(OTHER.replace("<p>Other</p>", "<p>Other scene</p>"), Files.readString(root.resolve("src/Other.tsx")));
        assertEquals(ProjectWorktreeService.fingerprint(root), result.afterHash());
        assertFalse(Files.exists(root.resolve(".fengmotion/source-write.lock")));
        try (var snapshots = Files.list(root.resolve(".fengmotion/source-snapshots"))) { assertEquals(0, snapshots.count()); }
    }

    @Test void batchAllowsSameFileContextEditsAndRejectsSyntaxErrorsAcrossBatch() throws Exception {
        Files.writeString(root.resolve("src/Other.tsx"), OTHER);
        var notes = java.util.List.of(new CreateRequest.SourceNote("改标题", target("src/index.tsx", original, TITLE)),
                new CreateRequest.SourceNote("改片尾", target("src/index.tsx", original, OUTRO)));
        String withImport = "import React from 'react';\n" + original.replace("Coffee", "Facts").replace("Keep outro", "Bye");
        batchCandidate((workspace, prompt) -> write(workspace.resolve("src/index.tsx"), withImport));
        assertTrue(targets.run(root, batch(notes), "edit", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project").changed());
        assertEquals(withImport, Files.readString(root.resolve("src/index.tsx")));
    }

    @Test void batchWritesChangedFilesAndDiscardsAllWhenAnyFileHasSyntaxError() throws Exception {
        Files.writeString(root.resolve("src/Other.tsx"), OTHER);
        var notes = java.util.List.of(new CreateRequest.SourceNote("改标题", target("src/index.tsx", original, TITLE)),
                new CreateRequest.SourceNote("另一文件不动", target("src/Other.tsx", OTHER, "<p>Other</p>")));
        batchCandidate((workspace, prompt) -> write(workspace.resolve("src/index.tsx"), original.replace(TITLE, "<h1>Facts</h1>")));
        assertTrue(targets.run(root, batch(notes), "edit", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project").changed());
        assertEquals(original.replace(TITLE, "<h1>Facts</h1>"), Files.readString(root.resolve("src/index.tsx")));
        assertEquals(OTHER, Files.readString(root.resolve("src/Other.tsx")));
        Files.writeString(root.resolve("src/index.tsx"), original);
        batchCandidate((workspace, prompt) -> {
            write(workspace.resolve("src/index.tsx"), original.replace("Coffee", "Facts"));
            write(workspace.resolve("src/Other.tsx"), OTHER.replace("<p>Other</p>", "<p>{broken</p>"));
        });
        assertEquals("source_target_invalid", runBatch(notes));
        assertEquals(original, Files.readString(root.resolve("src/index.tsx")));
        assertEquals(OTHER, Files.readString(root.resolve("src/Other.tsx")));
        assertFalse(Files.exists(root.resolve(".fengmotion/source-write.lock")));
        try (var snapshots = Files.list(root.resolve(".fengmotion/source-snapshots"))) { assertEquals(0, snapshots.count()); }
    }

    @Test void batchRejectsDuplicateNestedOverlappingAndWrongNumberOfTargetsBeforeTheAgent() throws Exception {
        var title = target("src/index.tsx", original, TITLE);
        var outro = target("src/index.tsx", original, OUTRO);
        assertEquals("source_target_invalid", assertThrows(ApiException.class, () -> targets.validateBatch(root,
                java.util.List.of(new CreateRequest.SourceNote("a", title), new CreateRequest.SourceNote("b", title)))).getCode());
        assertEquals("source_target_invalid", assertThrows(ApiException.class, () -> targets.validateBatch(root,
                java.util.List.of(new CreateRequest.SourceNote("a", title)))).getCode());
        assertEquals("source_target_invalid", assertThrows(ApiException.class, () -> targets.validateBatch(root, null)).getCode());
        var many = new java.util.ArrayList<CreateRequest.SourceNote>();
        for (int index = 0; index < 9; index++) many.add(new CreateRequest.SourceNote("n" + index, index % 2 == 0 ? title : outro));
        assertEquals("source_target_invalid", assertThrows(ApiException.class, () -> targets.validateBatch(root, many)).getCode());
        Files.writeString(root.resolve("src/Inside.tsx"), "export const N = () => <section><h1>Coffee</h1></section>;\n");
        String nested = Files.readString(root.resolve("src/Inside.tsx"));
        var notes = java.util.List.of(new CreateRequest.SourceNote("外层", target("src/Inside.tsx", nested, "<section><h1>Coffee</h1></section>")),
                new CreateRequest.SourceNote("内层", target("src/Inside.tsx", nested, "<h1>Coffee</h1>")));
        assertEquals("source_target_invalid", assertThrows(ApiException.class, () -> targets.validateBatch(root, notes)).getCode());
        /* 两个不同文件里的片段互不包含，正常通过。 */
        assertDoesNotThrow(() -> targets.validateBatch(root, java.util.List.of(new CreateRequest.SourceNote("a", title),
                new CreateRequest.SourceNote("b", notes.get(1).target()))));
        verifyNoInteractions(agent);
    }

    @Test void batchStaleTargetsAreRejectedAndConcurrentWorkingEditsArePreserved() throws Exception {
        var notes = java.util.List.of(new CreateRequest.SourceNote("改标题", target("src/index.tsx", original, TITLE)),
                new CreateRequest.SourceNote("改片尾", target("src/index.tsx", original, OUTRO)));
        Files.writeString(root.resolve("src/index.tsx"), original + "\n// external edit\n");
        assertEquals("source_changed", runBatch(notes));
        verifyNoInteractions(agent);
        Files.writeString(root.resolve("src/index.tsx"), original);
        var current = java.util.List.of(new CreateRequest.SourceNote("改标题", target("src/index.tsx", original, TITLE)),
                new CreateRequest.SourceNote("改片尾", target("src/index.tsx", original, OUTRO)));
        batchCandidate((workspace, prompt) -> {
            write(workspace.resolve("src/index.tsx"), original.replace("Coffee", "AI title"));
            write(root.resolve("src/index.tsx"), original.replace("Keep outro", "Manual outro"));
        });
        assertEquals("source_changed", runBatch(current));
        assertEquals(original.replace("Keep outro", "Manual outro"), Files.readString(root.resolve("src/index.tsx")));
        assertFalse(Files.exists(root.resolve(".fengmotion/source-write.lock")));
        try (var snapshots = Files.list(root.resolve(".fengmotion/source-snapshots"))) { assertEquals(0, snapshots.count()); }
    }

    @Test void batchCancellationAfterTheAgentLeavesTheWorkingTreeUntouched() throws Exception {
        var notes = java.util.List.of(new CreateRequest.SourceNote("改标题", target("src/index.tsx", original, TITLE)),
                new CreateRequest.SourceNote("改片尾", target("src/index.tsx", original, OUTRO)));
        batchCandidate((workspace, prompt) -> write(workspace.resolve("src/index.tsx"), original.replace("Coffee", "AI title")));
        try (var ignored = CreationCancellation.watch(() -> true)) {
            assertEquals("creation_cancelled", runBatch(notes));
        }
        assertEquals(original, Files.readString(root.resolve("src/index.tsx")));
        try (var snapshots = Files.list(root.resolve(".fengmotion/source-snapshots"))) { assertEquals(0, snapshots.count()); }
    }

    @Test void batchReLocatesLaterSegmentsByUtf16OffsetWhenEarlierSegmentsGrowOnTheSameLine() throws Exception {
        String source = "export const Row = () => <p>😀</p>; export const End = () => <div>Keep outro</div>;\n";
        Files.writeString(root.resolve("src/index.tsx"), source);
        var notes = java.util.List.of(new CreateRequest.SourceNote("加表情", target("src/index.tsx", source, "<p>😀</p>")),
                new CreateRequest.SourceNote("改片尾", target("src/index.tsx", source, "<div>Keep outro</div>")));
        batchCandidate((workspace, prompt) -> write(workspace.resolve("src/index.tsx"), source.replace("<p>😀</p>", "<p>😀😀</p>")));
        assertTrue(targets.run(root, batch(notes), "edit", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project").changed());
        assertEquals(source.replace("<p>😀</p>", "<p>😀😀</p>"), Files.readString(root.resolve("src/index.tsx")));
    }
}
