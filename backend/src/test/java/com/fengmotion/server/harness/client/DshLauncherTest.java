package com.fengmotion.server.harness.client;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fengmotion.server.harness.config.HarnessProperties;

class DshLauncherTest {
    @TempDir Path temp;

    @Test
    void probeVersionTimesOutWhenOutputStreamStaysOpen() throws Exception {
        Path bin = temp.resolve("fake-dsh.sh");
        Files.writeString(bin, "#!/bin/sh\necho '0.1.0'\nsleep 30\n");
        bin.toFile().setExecutable(true);

        HarnessProperties props = new HarnessProperties();
        props.setBin(bin.toString());
        props.setProbeTimeoutMs(200);
        DshLauncher launcher = new DshLauncher(props, new LocalApiUrl());

        assertTimeoutPreemptively(Duration.ofSeconds(3), () -> assertNull(launcher.probeVersion()));
    }

    @Test
    void probeVersionRejectsOversizedOutput() throws Exception {
        Path bin = temp.resolve("noisy-dsh.sh");
        Files.writeString(bin, "#!/bin/sh\nhead -c 70000 /dev/zero | tr '\\0' 'a'\n");
        bin.toFile().setExecutable(true);

        HarnessProperties props = new HarnessProperties();
        props.setBin(bin.toString());
        props.setProbeTimeoutMs(2000);
        DshLauncher launcher = new DshLauncher(props, new LocalApiUrl());

        assertNull(launcher.probeVersion());
    }

    @Test
    void startSdkDeletesTemporaryPluginOverlayWhenProcessCloses() throws Exception {
        Path pluginDir = temp.resolve("plugin");
        Files.createDirectories(pluginDir);
        Files.writeString(pluginDir.resolve("index.js"), "export default {};\n");
        Path argsFile = temp.resolve("args.txt");
        Path bin = temp.resolve("sdk-dsh.sh");
        Files.writeString(bin, "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"" + argsFile + "\"\nsleep 30\n");
        bin.toFile().setExecutable(true);

        HarnessProperties props = new HarnessProperties();
        props.setBin(bin.toString());
        props.setStreamPlugin(pluginDir.toString());
        props.setWorkingDirectory(temp.toString());
        DshLauncher launcher = new DshLauncher(props, new LocalApiUrl());

        Path overlay;
        DshProcess process = launcher.startSdk();
        try {
            for (int i = 0; i < 40 && !Files.exists(argsFile); i++) Thread.sleep(25);
            List<String> args = Files.readAllLines(argsFile);
            overlay = Path.of(args.getLast());
            assertTrue(Files.isRegularFile(overlay));
            process.close();
            assertFalse(Files.exists(overlay));
        } finally {
            process.close();
        }
        assertFalse(Files.exists(overlay));
    }
}
