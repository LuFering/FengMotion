package com.fengmotion.server.asset.service;

import com.fengmotion.server.asset.domain.SpeechTranscript;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

import java.util.Set;
import java.util.concurrent.*;

/** 素材入库提交后预热逐字转写缓存。队列可丢弃，重导入可补齐，不持有上传事务。 */
@Component
public class ImportSpeechQueue {
    public record Imported(String relativePath, String hash) {}
    private static final Logger log = LoggerFactory.getLogger(ImportSpeechQueue.class);
    private final Set<String> pending = ConcurrentHashMap.newKeySet();
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(1024), Thread.ofPlatform().daemon().name("asr-import").factory());
    private final AssetStorage storage;
    private final SpeechTranscriber speech;
    private final boolean enabled;

    public ImportSpeechQueue(AssetStorage storage, SpeechTranscriber speech,
                             @Value("${fengmotion.asr.transcribe-imports:false}") boolean enabled) {
        this.storage = storage;
        this.speech = speech;
        this.enabled = enabled;
    }

    @TransactionalEventListener
    public void accept(Imported asset) {
        if (!enabled || asset.hash() == null || !pending.add(asset.hash())) return;
        try {
            worker.execute(() -> {
                try {
                    speech.warm(storage.resolve(asset.relativePath()), asset.hash());
                } catch (InterruptedException stopped) {
                    Thread.currentThread().interrupt();
                } catch (RuntimeException failure) {
                    log.warn("跳过本次素材转写，素材文件或转写工具不可用");
                } finally {
                    pending.remove(asset.hash());
                }
            });
        } catch (RejectedExecutionException full) {
            pending.remove(asset.hash());
            log.warn("转写队列已满或正在关闭，保留已导入素材");
        }
    }

    public SpeechTranscript cached(String hash) {
        return enabled ? speech.cachedTranscript(hash) : null;
    }

    @PreDestroy
    void stop() { worker.shutdownNow(); }
}
