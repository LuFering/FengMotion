package com.fengmotion.server.render.service;

import com.fengmotion.server.common.ProcessOutput;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.channels.FileChannel;
import java.nio.channels.Channels;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.concurrent.atomic.AtomicBoolean;

final class PreviewLogSink implements AutoCloseable {
    private final InputStream input;
    private final OutputStream output;
    private long remaining;
    private final Thread worker;
    private final AtomicBoolean closed = new AtomicBoolean();

    private PreviewLogSink(InputStream input, OutputStream output, long limit) {
        this.input = input;
        this.output = output;
        this.remaining = limit;
        worker = new Thread(this::drain, "preview-log-drain");
        worker.setDaemon(true);
    }

    static PreviewLogSink start(InputStream input, Path file, long limit) throws IOException {
        if (limit < 16384) throw new IllegalArgumentException("log limit too small");
        var channel = FileChannel.open(file, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
        try {
            // 锁定文件末端之外的一字节，让 Windows 仍可读取就绪信号。
            channel.lock(Long.MAX_VALUE - 1, 1, false);
            var sink = new PreviewLogSink(input, Channels.newOutputStream(channel), limit);
            sink.worker.start();
            return sink;
        } catch (IOException | RuntimeException failure) {
            channel.close();
            throw failure;
        }
    }

    private void drain() {
        byte[] buffer = new byte[8192];
        // 按行重组跨块凭据。超长行仅保留有限前缀，丢弃后缀直到换行，仍持续排空管道。
        var line = new ByteArrayOutputStream();
        try {
            int count;
            while (!closed.get() && (count = input.read(buffer)) != -1) {
                for (int i = 0; i < count && remaining > 0; i++) {
                    if (line.size() < 65536) line.write(buffer[i]);
                    if (buffer[i] == '\n') flushLine(line);
                }
            }
            if (line.size() > 0) flushLine(line);
        } catch (IOException ignored) {
        } finally {
            try { output.close(); } catch (IOException ignored) { }
            try { input.close(); } catch (IOException ignored) { }
        }
    }

    private void flushLine(ByteArrayOutputStream line) {
        byte[] bytes = ProcessOutput.redact(line.toString(StandardCharsets.UTF_8)).getBytes(StandardCharsets.UTF_8);
        line.reset();
        int retained = (int) Math.min(bytes.length, remaining);
        try {
            output.write(bytes, 0, retained);
            output.flush();
            remaining -= retained;
        } catch (IOException failure) { remaining = 0; }
    }

    @Override public void close() {
        if (!closed.compareAndSet(false, true)) return;
        try { input.close(); } catch (IOException ignored) { }
        try { output.close(); } catch (IOException ignored) { }
        boolean interrupted = Thread.interrupted();
        try { worker.join(1000); } catch (InterruptedException failure) { interrupted = true; }
        if (interrupted) Thread.currentThread().interrupt();
    }
}
