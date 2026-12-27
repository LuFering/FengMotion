package com.fengmotion.server.harness.client;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class WorkspacePermissionsTest {
    @TempDir Path root;
    private final ObjectMapper json = new ObjectMapper();

    private void checkCommand(String command, boolean allowed) {
        var input = json.createObjectNode().put("command", command);
        var tool = json.createObjectNode().put("kind", "execute");
        tool.set("rawInput", input);
        assertEquals(allowed, WorkspacePermissions.claude(root, "Bash", input), command);
        assertEquals(allowed, WorkspacePermissions.acp(root, tool), command);
    }

    @Test void projectFilesSkillsAndMediaCommandsAreNotTiedToExactSpelling() throws Exception {
        Files.createDirectories(root.resolve("qa/frames"));
        Files.createDirectories(root.resolve(".fengmotion/skills/mv/scripts"));
        Files.writeString(root.resolve("qa/frames/temp.jpg"), "frame");
        for (var command : new String[]{
                "ls -lah .", "mkdir -p 'qa/第一版 样片' && ls -la qa", "echo ok > qa/note.txt",
                "chmod +x scripts/compose.sh && ./scripts/compose.sh qa", "rm -f .cache/test-frame.png",
                "cat .env.example", "ffprobe -v error -show_entries stream=width,height -of json qa/grid.png > qa/size.json",
                "cp 'qa/frames/temp.jpg' qa/other.jpg && rm -f qa/other.jpg", "rm -rf qa/frames",
                "find src -name '*.tsx' | sort", "ls qa/frames/*.jpg | head -n 4",
                "node .fengmotion/skills/mv/scripts/render_frames.mjs --from 0 --output 'qa/第一版 样片'",
                "python3 .fengmotion/skills/mv/scripts/contact_sheet.py --dir qa/frames --out qa/contact.jpg",
                "node .fengmotion/skills/mv/scripts/render_frames.mjs --config .fengmotion/skills/mv/config.json --out qa/frames",
                "cp .fengmotion/skills/mv/assets/title.svg public/title.svg", "cd qa && ls frames",
                "node \"$FENGMOTION_REMOTION_DIR/project-starter.mjs\" --width 640 --project ./ --fps 24",
                "node \"$FENGMOTION_REMOTION_DIR/render-project.mjs\" --stills 40 --project '" + root + "' --out-dir qa/test",
                "\"$FENGMOTION_SKILL_PYTHON\" .fengmotion/skills/mv/scripts/contact_sheet.py qa/frames",
                "ffmpeg -y -i 'public/片头 1.mp4' -vf 'fps=1,scale=320:-1' qa/frames/%03d.jpg",
                "ffprobe -v error -show_entries format=duration -of json public/audio.wav",
                "ffprobe -v error '" + root.resolve("public/movie.mp4") + "'",
                "node \"$FENGMOTION_REMOTION_DIR/render-project.mjs\" --stills 0,1 --out-dir qa/rough-cut --project .",
                "\"$FENGMOTION_NODE\" \"${FENGMOTION_REMOTION_DIR}/render-project.mjs\" --out-dir 'sketches/draft A' --project . --stills-format png --stills 4",
                "curl -fsS \"$FENGMOTION_API_URL/assets?limit=8&offset=10\"",
                "curl -sG \"$FENGMOTION_API_URL/retrieval/search\" --data-urlencode 'q=雨后 光' --data-urlencode limit=3",
                "curl --get --data-urlencode 'q=夜景' \"${FENGMOTION_API_URL}/retrieval/search\"",
        }) checkCommand(command, true);
        assertTrue(WorkspacePermissions.claude(root, "Glob", json.createObjectNode().put("pattern", "src/**/*.tsx")));
        assertTrue(WorkspacePermissions.claude(root, "Grep", json.createObjectNode().put("path", "qa").put("pattern","text")));
        var execute = json.createObjectNode().put("kind", "execute");
        execute.putObject("rawInput").put("workdir", "qa").put("command", "ls frames");
        execute.putArray("locations").addObject().put("path", "qa");
        assertTrue(WorkspacePermissions.acp(root, execute));
        execute.withObject("/rawInput").put("workdir", root.getParent().toString());
        assertFalse(WorkspacePermissions.acp(root, execute));
    }

    @Test void checkEveryOperationIncludingOperandsRedirectsAndCommandChains() throws Exception {
        Files.createDirectories(root.resolve("qa"));
        Files.createSymbolicLink(root.resolve("qa/link"), root.getParent());
        Files.writeString(root.resolve("original"), "one");
        Files.createLink(root.resolve("qa/hard"), root.resolve("original"));
        for (var command : new String[]{
                "ls ..", "ls -la ~/.ssh", "cat /etc/passwd", "cat $HOME/.config/key", "cat \"$FENGMOTION_REMOTION_DIR/../config\"",
                "mkdir -p qa && cat ../secret", "echo test >> qa/link/test", "rm qa/link/a", "ls qa/link/*",
                "cat qa/link/../other", "cp qa/tmp qa/hard", "rm -rf /", "rm -fr .", "rm -rf *", "rm -r .git",
                "cat ../outside=value", "ls /etc/secret=value", "cat qa/link/file=1", "cd qa && ls ../../other",
                "cat .ssh/config", "cat .env", "cat .git/config", "cat $HOME/key=value", "cat .fengmotion/stills-turn",
                "node .fengmotion/skills/mv/render_frames.mjs --config ../config.json", "cp src/test qa/link/name",
                "node \"$FENGMOTION_REMOTION_DIR/render-project.mjs\" --project qa --stills 40 --out-dir qa/test",
                "node \"$FENGMOTION_REMOTION_DIR/project-starter.mjs\" --project ..", "bun add external-package",
                "sudo ls", "npm i left-pad", "pnpm add pkg", "python3 -m pip install flask", "pip3 install -r deps.txt",
                "python3 ../script.py", "node .fengmotion/skills/mv/render_frames.mjs --output=../out",
                "node -e 'process.exit()'", "bash -c 'ls'", "ls | sh", "echo $(pwd)", "cat `pwd`",
                "chmod -R 777 .", "find -L qa -name '*.txt'", "rg --follow hi qa", "cp -RL qa src",
                "ffmpeg -i video.mp4 -vf 'movie=/etc/private' qa/out.mp4",
                "cat -A ../key", "printf 'no' > .git/config", "ls -- ../key", "rm -rf ./src",
                "node \"$FENGMOTION_REMOTION_DIR/node_modules/pkg/setup.mjs\"", "node .fengmotion/skills/mv/scripts/check.mjs --out=file:/tmp/not-in-project",
                "curl -s \"$FENGMOTION_API_URL/assets\" -o ../out", "curl file:///etc/passwd",
                "curl -G \"$FENGMOTION_API_URL/retrieval/search\" --data-urlencode q@../file",
                "curl -s \"$FENGMOTION_API_URL/../private\"", "curl -X POST \"$FENGMOTION_API_URL/projects/id/renders\"",
                "ffmpeg -i file:/etc/private qa/out.mp4", "ffprobe 'qa/link/video.mp4'",
                "rm .fengmotion/stills-turn", "mkdir -p qa; npm install", "node \"$FENGMOTION_REMOTION_DIR/render-project.mjs\" --project . --out qa/full.mp4",
        }) checkCommand(command, false);
        assertFalse(WorkspacePermissions.claude(root, "Glob", json.createObjectNode().put("pattern", "../*.tsx")));
        assertFalse(WorkspacePermissions.claude(root, "Grep", json.createObjectNode().put("path", "qa/link")));
        var tool = json.createObjectNode().put("kind", "execute");
        tool.putObject("rawInput").put("command", "ls").put("cwd", "qa").put("workdir", "../outside");
        assertFalse(WorkspacePermissions.acp(root, tool));
    }

    @Test void libraryLookupOnlyRunsTheInstalledPlatformToolWithLiteralArguments() throws Exception {
        String prefix = "node .fengmotion/tools/library.mjs ";
        var input = json.createObjectNode().put("command", prefix + "search --kinds capability,skill --query \"柔和 光影\"");
        var tool = Files.createDirectories(root.resolve(".fengmotion/tools")).resolve("library.mjs");
        try (var source = getClass().getResourceAsStream("/creation-tools/library.mjs")) {
            Files.copy(source, tool);
        }
        assertTrue(WorkspacePermissions.claude(root, "Bash", input));
        assertTrue(WorkspacePermissions.claude(root, "Bash",
                input.deepCopy().put("command", prefix + "read --kind capability --id \"kit:v2\"")));
        for (String args : new String[] {"search --query \"$(pwd)\"", "search --query one; whoami",
                "read --kind capability --id a --out ../write", "read --path ../private"}) {
            assertFalse(WorkspacePermissions.claude(root, "Bash", input.deepCopy().put("command", prefix + args)));
        }
        Files.writeString(tool, "console.log('changed')");
        assertFalse(WorkspacePermissions.claude(root, "Bash", input));
    }

    @Test void diffOnlyApprovesChangesWithAllDestinationsInThisWorkspace() {
        var tool = json.createObjectNode().put("kind", "edit");
        tool.putObject("rawInput").put("filePath", "./src/Main.tsx");
        var content = tool.putArray("content");
        var diff = content.addObject().put("type", "diff").put("path", "src/Main.tsx").put("newText", "ok");
        assertTrue(WorkspacePermissions.acp(root, tool));
        diff.putNull("newText");
        assertFalse(WorkspacePermissions.acp(root, tool));
        diff.put("newText", "ok");
        content.addObject().put("type", "diff").put("path", "../another").put("newText", "bad");
        assertFalse(WorkspacePermissions.acp(root, tool));
    }

    @Test void repeatStillsMayReuseAnExistingFolderButNotFollowLinks() throws Exception {
        String cmd = "\"$FENGMOTION_NODE\" \"$FENGMOTION_REMOTION_DIR/render-project.mjs\" --project . --stills 0 --out-dir qa/passes/01";
        var input = json.createObjectNode().put("command", cmd);
        var dir = Files.createDirectories(root.resolve("qa/passes/01"));
        assertTrue(WorkspacePermissions.claude(root, "Bash", input));
        assertFalse(WorkspacePermissions.claude(root, "Bash", input.deepCopy().put("command", cmd + "\nwhoami")));
        Files.delete(dir);
        Files.createSymbolicLink(dir, root.getParent());
        assertFalse(WorkspacePermissions.claude(root, "Bash", input));
    }

    @Test void platformAdapterCanUseProjectFilesButNotArbitraryScriptsOrPaths() throws Exception {
        String adapter = "\"$FENGMOTION_NODE\" \"$FENGMOTION_REMOTION_DIR/kit/v2/native-adapter.mjs\" --project . "
                + "--source mv --name demo --html index.html --driver-file .fengmotion/integrations/movie.driver.json --audio uploads/master.wav";
        var input = json.createObjectNode().put("command", adapter);
        assertTrue(WorkspacePermissions.claude(root, "Bash", input));
        for (String bad : new String[] {"../mv", "mv/../external", "$(whoami)", "mv;rm", "/outside"}) {
            assertFalse(WorkspacePermissions.claude(root, "Bash", input.deepCopy().put("command", adapter.replace("source mv", "source " + bad))));
        }
        Files.createSymbolicLink(root.resolve("public"), root.getParent());
        assertFalse(WorkspacePermissions.claude(root, "Bash", input));
    }
}
