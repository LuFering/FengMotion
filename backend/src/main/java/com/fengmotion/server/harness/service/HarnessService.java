package com.fengmotion.server.harness.service;

import java.util.concurrent.locks.ReentrantLock;
import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import org.springframework.stereotype.Service;

import com.fengmotion.server.harness.client.DshLauncher;
import com.fengmotion.server.harness.client.DshModelCatalog;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.harness.domain.HarnessCapabilities;
import com.fengmotion.server.harness.domain.HarnessDescriptor;
import com.fengmotion.server.harness.domain.HarnessEngine;

import lombok.RequiredArgsConstructor;

/**
 * 引擎探测与能力声明。
 *
 * <p>探测结果带缓存：每次请求都 spawn 一个 {@code dsh --version} 代价太高，
 * 而引擎可用性在分钟级内不会变化。缓存只保存「上次探测的结论」，
 * 不缓存任何对话数据。</p>
 *
 * <p><strong>探测失败不等于没有引擎</strong>：{@code dsh} 不在 PATH 时应返回
 * {@code unavailable} 并说明原因，而不是返回空列表让前端以为「本机没有装引擎」。</p>
 */
@Service
@RequiredArgsConstructor
public class HarnessService {

    /** 保留旧客户端使用的 SDK 标识。 */
    public static final String DSH_ID = HarnessEngine.DSH.id;

    private final HarnessProperties properties;
    private final DshLauncher launcher;
    private final DshModelCatalog catalog;
    private final com.fengmotion.server.harness.client.NativeHarnesses nativeHarnesses;

    /** 上次探测结果。 */
    private volatile Probe cached;
    /** DSH 探测单飞锁，避免首页并发请求同时重复 spawn dsh 子进程。 */
    private final ReentrantLock dshProbeLock = new ReentrantLock();
    /** 独立探测各引擎，列表顺序以注册表为准。 */
    private final java.util.concurrent.ExecutorService probeExecutor = java.util.concurrent.Executors.newFixedThreadPool(HarnessEngine.values().length, r -> {
        Thread t = new Thread(r, "fm-harness-probe");
        t.setDaemon(true);
        return t;
    });

    @jakarta.annotation.PreDestroy
    void shutdownProbeExecutor() {
        probeExecutor.shutdownNow();
    }

    /**
     * 引擎探测结果。
     *
     * @param descriptor 引擎描述
     * @param models     可用模型
     * @param cachedAt   探测时间
     */
    public record Probe(HarnessDescriptor descriptor, List<ModelEntry> models, Instant cachedAt, String reasonCode, boolean stale) {
        public Probe(HarnessDescriptor descriptor, List<ModelEntry> models, Instant cachedAt) {
            this(descriptor, models, cachedAt, null, false);
        }
    }

    /**
     * 一个可用模型。
     *
     * @param id            模型 ID
     * @param label         展示名
     * @param isDefault     是否为默认模型
     * @param contextWindow 上下文窗口；未知时为 null
     * @param maxTokens     单次输出上限；未知时为 null
     */
    public record ModelEntry(
            String id,
            String label,
            boolean isDefault,
            Long contextWindow,
            Long maxTokens,
            List<String> reasoningEfforts,
            List<String> executionModes) {
        public ModelEntry(String id, String label, boolean isDefault, Long contextWindow,
                          Long maxTokens, List<String> reasoningEfforts) {
            this(id, label, isDefault, contextWindow, maxTokens, reasoningEfforts, List.of());
        }
    }

    /**
     * 获取引擎描述（带缓存）。
     *
     * @return 当前引擎描述
     */
    public Probe probe() {
        Probe current = cached;
        if (current != null && current.cachedAt()
                .plus(Duration.ofMillis(properties.getProbeCacheMs()))
                .isAfter(Instant.now())) {
            return current;
        }
        dshProbeLock.lock();
        try {
            Probe recheck = cached;
            if (recheck != null && recheck.cachedAt()
                    .plus(Duration.ofMillis(properties.getProbeCacheMs()))
                    .isAfter(Instant.now())) {
                return recheck;
            }
            Probe fresh;
            try {
                fresh = doProbe();
            } catch (RuntimeException invalidConfig) {
                fresh = new Probe(descriptor(HarnessDescriptor.Status.MISCONFIGURED, null, "请检查 DSH 启动路径和配置"),
                        List.of(), Instant.now(), "misconfigured", false);
            }
            if (fresh.descriptor().status() != HarnessDescriptor.Status.AVAILABLE && recheck != null
                    && !recheck.models().isEmpty() && properties.isEnabled()) {
                fresh = new Probe(fresh.descriptor(), recheck.models(), fresh.cachedAt(), fresh.reasonCode(), true);
            }
            cached = fresh;
            return fresh;
        } finally { dshProbeLock.unlock(); }
    }

    public List<Probe> listProbes() {
        var futures = Arrays.stream(HarnessEngine.values()).map(engine ->
                CompletableFuture.supplyAsync(() -> probe(engine), probeExecutor)).toList();
        return futures.stream().map(CompletableFuture::join).toList();
    }

    private Probe probe(HarnessEngine engine) {
        if (engine == HarnessEngine.DSH) return probe();
        var external = nativeHarnesses.probe(engine.id);
        return new Probe(external.descriptor(), external.models(), external.at(), external.reasonCode(), external.stale());
    }

    public List<HarnessDescriptor> listDescriptors() {
        return listProbes().stream().map(Probe::descriptor).toList();
    }

    public List<ModelEntry> listModels(String id) {
        return HarnessEngine.find(id).map(engine -> probe(engine).models()).orElse(List.of());
    }

    public List<ModelEntry> options(String id, String model) throws IOException {
        return nativeHarnesses.options(id, model);
    }

    public boolean isAvailable() { return isAvailable(DSH_ID); }

    public boolean isAvailable(String id) {
        if (id != null && !id.isBlank() && HarnessEngine.find(id).isEmpty()) return false;
        return probe(HarnessEngine.selected(id)).descriptor().status() == HarnessDescriptor.Status.AVAILABLE;
    }

    public void refresh(String id) {
        if (id == null || HarnessEngine.selected(id) == HarnessEngine.DSH) {
            dshProbeLock.lock();
            try {
                if (cached != null) cached = new Probe(cached.descriptor(), cached.models(), Instant.EPOCH, cached.reasonCode(), true);
            } finally { dshProbeLock.unlock(); }
        }
        if (id == null) nativeHarnesses.refresh();
        else if (HarnessEngine.selected(id) != HarnessEngine.DSH) nativeHarnesses.refresh(id);
    }

    public void refresh() { refresh(null); }

    /** ACP options are model-dependent and checked against the live session before prompting. */
    public static void requireSelection(List<ModelEntry> models, String model, String effort, boolean acp) {
        if (model != null && (model.isBlank() || model.length() > 256)) throw new IllegalArgumentException("无效的模型");
        var selected = models.stream().filter(m -> model == null ? m.isDefault() : m.id().equals(model))
                .findFirst().orElse(null);
        if (model != null && selected == null) throw new IllegalArgumentException("模型不在所选引擎的目录中，请重新选择");
        if (effort == null) return;
        if (effort.isBlank() || effort.length() > 128 || effort.chars().anyMatch(Character::isISOControl)) {
            throw new IllegalArgumentException("无效的推理强度");
        }
        if (acp) return;
        if (selected == null || selected.reasoningEfforts() == null || !selected.reasoningEfforts().contains(effort)) {
            throw new IllegalArgumentException("该模型未声明所选推理强度，请重新选择或使用默认值");
        }
    }

    /** 真正执行一次探测。 */
    private Probe doProbe() {
        Instant now = Instant.now();

        if (!properties.isEnabled()) {
            return new Probe(descriptor(
                    HarnessDescriptor.Status.UNAVAILABLE,
                    null,
                    "引擎接入已在配置中关闭（fengmotion.harness.enabled=false）"), List.of(), now);
        }

        if (!launcher.isBinReachable()) {
            return new Probe(descriptor(
                    HarnessDescriptor.Status.UNAVAILABLE,
                    null,
                    "未找到 dsh，请检查安装和配置路径"), List.of(), now, "not_installed", false);
        }

        String version = launcher.probeVersion();
        if (version == null) {
            return new Probe(descriptor(
                    HarnessDescriptor.Status.UNAVAILABLE,
                    null,
                    "dsh 命令无法执行或返回非零退出码，请确认已安装并在 PATH 中"), List.of(), now, "launch_failed", false);
        }

        if (properties.patchPath() != null && !java.nio.file.Files.isRegularFile(properties.patchPath())) {
            return new Probe(descriptor(HarnessDescriptor.Status.MISCONFIGURED, version,
                    "找不到 DSH 配置补丁，请检查 FENGMOTION_DSH_PATCH"), List.of(), now, "patch_missing", false);
        }
        // 这里不做真实对话验证：那会消耗 token，且探测应是廉价、幂等的。
        if (properties.getProvider() == null || properties.getProvider().isBlank()
                || properties.getModel() == null || properties.getModel().isBlank()) {
            return new Probe(descriptor(
                    HarnessDescriptor.Status.MISCONFIGURED,
                    version,
                    "缺少默认路由，请检查 DSH 配置或指定 FENGMOTION_HARNESS_PROVIDER 和 FENGMOTION_HARNESS_MODEL"),
                    List.of(), now, "misconfigured", false);
        }

        var discovered = catalog.read(properties.getProvider());
        if (discovered.isEmpty()) {
            return new Probe(descriptor(HarnessDescriptor.Status.MISCONFIGURED, version,
                    "未读到模型目录，请检查 SDK profile 和 provider 配置"), List.of(), now, "catalog_unavailable", false);
        }
        var models = discovered.stream().map(e -> new ModelEntry(e.id(), e.label(),
                e.id().equals(properties.getModel()), e.contextWindow(), e.maxTokens(), e.reasoningEfforts())).toList();
        if (models.stream().noneMatch(ModelEntry::isDefault)) {
            return new Probe(descriptor(HarnessDescriptor.Status.MISCONFIGURED, version,
                    "默认模型不在 DSH 目录中，请检查 FENGMOTION_HARNESS_MODEL"), models, now, "misconfigured", false);
        }
        return new Probe(descriptor(HarnessDescriptor.Status.AVAILABLE, version, null), models, now);
    }

    /**
     * 构造引擎描述。
     *
     * <p>能力值全部如实填写：{@code streaming} 固定为 {@code commit}，
     * 因为 SDK 通道拿不到 token 级增量；{@code cancel} 固定为 {@code process}，
     * 因为协议没有取消方法。</p>
     */
    private HarnessDescriptor descriptor(HarnessDescriptor.Status status, String version, String note) {
        return new HarnessDescriptor(
                DSH_ID,
                "DeepSeek",
                "sdk",
                status,
                version,
                note,
                new HarnessCapabilities(
                        HarnessCapabilities.Streaming.COMMIT,
                        HarnessCapabilities.Cancel.PROCESS,
                        true,
                        true,
                        true));
    }
}
