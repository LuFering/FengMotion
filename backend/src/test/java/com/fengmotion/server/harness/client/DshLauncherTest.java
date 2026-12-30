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
    void startSdkReusesCachedPluginOverlayAcrossProcesses() throws Exception {
        Path pluginDir = temp.resolve("plugin");
        Files.createDirectories(pluginDir);
        Files.writeString(pluginDir.resolve("index.js"), "export default {};\n");
        Path argsFile1 = temp.resolve("args1.txt");
        Path argsFile2 = temp.resolve("args2.txt");
        Path bin = temp.resolve("sdk-dsh.sh");
        // 先完整写入，再改名通知读取方，避免读取刚被重定向创建的空文件。
        Files.writeString(bin, """
                #!/bin/sh
                set -e
                if [ -f args1.txt ]; then target=args2.txt; else target=args1.txt; fi
                printf '%s\\n' "$@" > args.tmp
                mv args.tmp "$target"
                sleep 30
                """);
        bin.toFile().setExecutable(true);

        HarnessProperties props = new HarnessProperties();
        props.setBin(bin.toString());
        props.setStreamPlugin(pluginDir.toString());
        props.setWorkingDirectory(temp.toString());
        DshLauncher launcher = new DshLauncher(props, new LocalApiUrl());

        Path overlay1;
        Path overlay2;
        DshProcess process1 = launcher.startSdk();
        try {
            for (int i = 0; i < 40 && !Files.exists(argsFile1); i++) Thread.sleep(25);
            List<String> args1 = Files.readAllLines(argsFile1);
            overlay1 = Path.of(args1.getLast());
            assertTrue(Files.isRegularFile(overlay1));
        } finally {
            process1.close();
        }
        assertTrue(Files.isRegularFile(overlay1), "共享 overlay 应在进程关闭后保留供复用");

        DshProcess process2 = launcher.startSdk();
        try {
            for (int i = 0; i < 40 && !Files.exists(argsFile2); i++) Thread.sleep(25);
            List<String> args2 = Files.readAllLines(argsFile2);
            overlay2 = Path.of(args2.getLast());
            assertEquals(overlay1, overlay2, "同插件路径应复用同一份缓存 overlay，不再每次建删临时文件");
        } finally {
            process2.close();
        }
    }
}
