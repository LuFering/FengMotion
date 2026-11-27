package com.fengmotion.server.fx.service;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.fengmotion.server.fx.domain.FxStates;
import com.fengmotion.server.fx.domain.FxTechnique;
import com.fengmotion.server.fx.service.capability.CapabilitySource;
import com.fengmotion.server.fx.service.capability.SourceProfile;
import com.fengmotion.server.fx.service.capability.SourceProfileLoader;
import com.fengmotion.server.fx.store.FxTechniqueRepository;

/**
 * 把技能库目录导入特效库。
 *
 * <p><strong>从「三条写死路径」改成「格式驱动的通用导入」</strong>：
 * 导入器不再认识 lemo / shotcraft 的具体布局，只做三件事 ——
 * 遍历目录、问每个 {@link CapabilitySource} 认不认、把结果落成特效条目。
 * 新增一种格式只需多写一个解析器实现，这里不用改。</p>
 *
 * <p><strong>三条不妥协的规则</strong>：</p>
 * <ol>
 *   <li>来源如实：解析器给了什么就存什么，没给就留空，不猜、不补「latest」。</li>
 *   <li>不谎报可执行：一律 {@code not-implemented}。有源码 ≠ 能一键跑。</li>
 *   <li>重复导入不丢用户数据：按 ID upsert，保留已有 {@code executionStatus}；
 *       收藏在独立表，不受影响。</li>
 * </ol>
 */
@Service
public class FxCapabilityImporter {

    private static final Logger log = LoggerFactory.getLogger(FxCapabilityImporter.class);

    private final FxTechniqueRepository repository;
    private final List<CapabilitySource> sources;
    private final SourceProfileLoader profileLoader;

    @Value("${fengmotion.retrieval.capabilities-dir:}")
    private String capabilitiesDir;

    public FxCapabilityImporter(FxTechniqueRepository repository, List<CapabilitySource> sources,
            SourceProfileLoader profileLoader) {
        this.repository = repository;
        this.sources = sources;
        this.profileLoader = profileLoader;
    }

    /**
     * 导入结果。
     *
     * @param imported 写入条目数
     * @param skipped  认得出格式但无内容、或解析失败的文件数
     * @param note     未执行时的说明；正常执行时为 null
     */
    public record ImportResult(int imported, int skipped, String note) {
    }

    /** 单批事务写入，失败时交由调用方报告，不将部分失败称为成功。 */
    @Transactional
    public int importItems(List<CapabilitySource.ParsedItem> items) {
        return importItems(items, java.util.Map.of());
    }

    /**
     * 单批写入，并允许逐条指定条目类型（GitHub 导入时用户在对话框里选的「导入为」）。
     * 没有指定的条目按来源配置定类型；来源没有配置时为组件特效。
     */
    @Transactional
    public int importItems(List<CapabilitySource.ParsedItem> items, java.util.Map<String, FxStates.Kind> kindById) {
        Instant now = Instant.now();
        List<CapabilitySource.ParsedItem> unique = dedupe(items);
        for (var item : unique) repository.upsert(toTechnique(item, now, kindById == null ? null : kindById.get(item.id())));
        return unique.size();
    }

    /** 导入配置目录下的全部技能库。 */
    @Transactional
    public ImportResult importAll() {
        if (capabilitiesDir == null || capabilitiesDir.isBlank()) {
            return new ImportResult(0, 0, "未配置 capabilities 目录（fengmotion.retrieval.capabilities-dir）");
        }
        Path root = Path.of(capabilitiesDir);
        if (!Files.isDirectory(root)) {
            return new ImportResult(0, 0, "capabilities 目录不存在：" + root);
        }
        return importFrom(root);
    }

    /**
     * 从任意目录导入。
     *
     * <p>根目录下每个子目录视为一个「来源库」，各自用全部解析器扫一遍。
     * 这样用户新增一个技能库时，只需要把目录放进来，不用改代码、不用改配置。</p>
     *
     * @param root 扫描根
     * @return 导入结果
     */
    @Transactional
    public ImportResult importFrom(Path root) {
        List<CapabilitySource.ParsedItem> collected = new ArrayList<>();
        int skipped = 0;

        /* 按来源配置逐库扫描：每个来源声明自己的 include/exclude glob，
           规则不再是代码里的 if。没有配置的库不会被扫 ——
           这比「扫到什么都收」安全：多收一条噪音，用户就要在列表里翻。
           但必须如实报告「有几个目录没有配置」，否则新放进来的库静默不生效。 */
        List<SourceProfile> profiles = profileLoader.load();
        List<String> unconfigured = new ArrayList<>();

        for (SourceProfile profile : profiles) {
            Path libraryRoot = profile.resolveRoot(root);
            if (!Files.isDirectory(libraryRoot)) {
                log.info("来源 {} 的目录不存在，跳过：{}", profile.name(), libraryRoot);
                continue;
            }
            for (CapabilitySource source : sourcesFor(profile)) {
                skipped += scanWithProfile(source, libraryRoot, profile, collected);
            }
        }

        /* 没被任何来源配置覆盖的子目录：明确报告，便于补配置。 */
        try (Stream<Path> children = Files.list(root)) {
            for (Path child : children.toList()) {
                if (!Files.isDirectory(child) || isIgnoredDirectory(child)) {
                    continue;
                }
                boolean covered = profiles.stream()
                        .anyMatch(p -> p.resolveRoot(root).equals(child));
                if (!covered) {
                    unconfigured.add(child.getFileName().toString());
                }
            }
        } catch (Exception ignored) {
            // 只是补充信息，读不到不影响导入
        }

        /* 同一 ID 可能被两个解析器同时产出（例如带 front matter 的 md 同时被
           FrontMatterSource 与 GenericMarkdownSource 认到）。GenericMarkdownSource
           已经在 supports 里排除了这类文件，但这里再按 ID 去一次重更稳妥：
           后出现的会覆盖先出现的，等于「更专用的解析器优先」（按 @Order 排序）。 */
        List<CapabilitySource.ParsedItem> unique = dedupe(collected);

        int imported = write(unique);
        if (!unconfigured.isEmpty()) {
            log.warn("以下目录没有来源配置，本次未导入：{}（在 fx/sources.yml 里补一段即可）",
                    String.join("、", unconfigured));
        }
        log.info("能力库导入：{} 个来源配置，解析 {} 条，去重后 {} 条，跳过 {}",
                profiles.size(), collected.size(), unique.size(), skipped);
        return new ImportResult(imported, skipped, null);
    }

    private static List<CapabilitySource.ParsedItem> dedupe(List<CapabilitySource.ParsedItem> items) {
        java.util.LinkedHashMap<String, CapabilitySource.ParsedItem> byId = new java.util.LinkedHashMap<>();
        for (CapabilitySource.ParsedItem item : items) {
            if (item.id() == null || item.id().isBlank()) {
                continue;
            }
            byId.put(item.id(), item);
        }
        return List.copyOf(byId.values());
    }

    /**
     * 按来源配置挑出要用的解析器。
     *
     * <p>配置里 {@code parsers} 是解析器的 {@link CapabilitySource#kind()}。
     * 留空表示用全部 —— 但源码型解析器不该在没配置时也跑，
     * 否则每个库都会顺带扫一遍 .tsx，产出没人要的条目。</p>
     */
    private List<CapabilitySource> sourcesFor(SourceProfile profile) {
        if (profile.parsers() == null || profile.parsers().isEmpty()) {
            return sources.stream()
                    .filter(s -> !"tsx-component".equals(s.kind()))
                    .toList();
        }
        List<CapabilitySource> chosen = new ArrayList<>();
        for (String kind : profile.parsers()) {
            boolean found = false;
            for (CapabilitySource source : sources) {
                if (source.kind().equals(kind)) {
                    chosen.add(source);
                    found = true;
                }
            }
            if (!found) {
                /* 配置里写了不存在的解析器名：必须报出来。
                   实测踩过：配置写 style-directory、代码返回 style，
                   名称对不上导致整库一条都导不进来，而日志只说「导入 0 条」。 */
                log.warn("来源 {} 配置了不存在的解析器 \"{}\"，可用：{}",
                        profile.name(), kind,
                        sources.stream().map(CapabilitySource::kind).toList());
            }
        }
        return chosen;
    }

    /**
     * 用来源配置的 glob 扫描一个库。
     *
     * <p>不复用 {@link CapabilitySource#scan}：那个方法只做「逐文件问 supports」，
     * 不应用 include/exclude。规则放在配置里之后，过滤必须在这一层先做，
     * 否则解析器还是会把没配置的文件收进来。</p>
     */
    private int scanWithProfile(CapabilitySource source, Path libraryRoot,
            SourceProfile profile, List<CapabilitySource.ParsedItem> out) {
        int skipped = 0;
        try (Stream<Path> walk = Files.walk(libraryRoot, 8)) {
            for (Path file : walk.filter(Files::isRegularFile).toList()) {
                String relative = libraryRoot.relativize(file).toString().replace('\\', '/');
                if (!profile.accepts(relative)) {
                    continue;
                }
                if (CapabilitySource.isNoise(file)) {
                    continue;
                }
                if (!source.supports(file)) {
                    continue;
                }
                try {
                    List<CapabilitySource.ParsedItem> items = source.parse(file, libraryRoot);
                    if (items.isEmpty()) {
                        skipped++;
                    } else {
                        out.addAll(items);
                    }
                } catch (Exception failed) {
                    /* 单文件失败不该让整批泡汤，但必须计入跳过数。 */
                    skipped++;
                }
            }
        } catch (Exception unreadable) {
            return skipped + 1;
        }
        return skipped;
    }

    /** 把解析结果落成特效条目；重复 ID 会覆盖（upsert），因此幂等。 */
    private int write(List<CapabilitySource.ParsedItem> items) {
        Instant now = Instant.now();
        int imported = 0;
        for (CapabilitySource.ParsedItem item : items) {
            try {
                repository.upsert(toTechnique(item, now, null));
                imported++;
            } catch (RuntimeException failed) {
                /* 单条失败不该让整批泡汤，但必须留痕：
                   静默跳过会让「页面上少了几条」变成查不出来的问题。 */
                log.warn("写入能力库条目失败（id={}）：{}", item.id(), failed.getMessage());
            }
        }
        return imported;
    }

    private static boolean isTsx(String sourcePath) {
        return sourcePath != null && sourcePath.toLowerCase(java.util.Locale.ROOT).endsWith(".tsx");
    }

    private FxTechnique toTechnique(CapabilitySource.ParsedItem item, Instant importedAt, FxStates.Kind kindOverride) {
        /* 保留已存在的执行状态：那是「这台机器能不能跑」的本机事实，
           目录刷新把它重置回默认值，会让用户验证过的状态凭空消失。 */
        FxStates.ExecutionStatus status = repository.findById(item.id())
                .map(FxTechnique::executionStatus)
                .orElse(FxStates.ExecutionStatus.NOT_IMPLEMENTED);

        String categoryLabel = item.categoryHint() == null || item.categoryHint().isBlank()
                ? "参考" : item.categoryHint();
        /* 类型、强制分类、细分类中文名都来自来源配置；没有配置的来源（如 GitHub 导入）按组件特效处理 */
        SourceProfile profile = profileFor(item.sourceProject());
        FxStates.Kind kind = kindOverride != null ? kindOverride
                : profile == null ? FxStates.Kind.COMPONENT : FxStates.Kind.fromWire(profile.kind());
        FxStates.Category category = forcedCategory(profile);
        /* 导入为创作风格的条目整体是风格化，不按目录名猜成合成 —— 与 lemo 同一口径 */
        if (category == null && kind == FxStates.Kind.STYLE) category = FxStates.Category.STYLIZE;
        if (category == null) category = mapCategory(item.categoryHint());
        String subcategoryLabel = profile == null ? nullToEmpty(item.categoryHint()) : profile.labelFor(item.categoryHint());

        return new FxTechnique(
                item.id(),
                item.name(),
                nullToEmpty(item.nameEn()),
                List.of(),
                item.keywords() == null ? List.of() : item.keywords(),
                nullToEmpty(item.intent()),
                category,
                categoryLabel,
                item.scenes() == null ? List.of() : item.scenes(),
                List.of(),
                /* 能力库条目都是「说明 + 源码」，没有可调用的执行适配器。 */
                FxStates.ExecType.REFERENCE,
                "仅参考",
                status,
                /* 第九轮 N-FE-C：导入的是源码或说明，不是 AI 生成的；按落盘文件如实写（.tsx 是 Remotion 离线渲染源码） */
                isTsx(item.sourcePath()) ? FxStates.Impl.OFFLINE : FxStates.Impl.COMPOSITE,
                isTsx(item.sourcePath()) ? "Remotion 源码（离线渲染）" : "说明文档",
                3,
                List.of(),
                List.of(),
                "",
                "说明与源码参考",
                List.of(),
                item.steps() == null ? List.of() : item.steps(),
                List.of(),
                List.of(),
                List.of(),
                List.of(),
                item.previewImage() == null ? "" : item.previewImage(),
                null,
                "",
                List.of(),
                List.of(),
                false,
                "1.0.0",
                importedAt,
                false,
                /* source_kind 用来源项目名：它至少说明「这条来自哪个库」，
                   比一个统一叫 capability 的值更有用，也让界面能按库筛选。 */
                item.sourceProject() == null || item.sourceProject().isBlank()
                        ? "capability" : item.sourceProject(),
                nullToEmpty(item.sourceProject()),
                nullToEmpty(item.sourceUrl()),
                nullToEmpty(item.sourceVersion()),
                nullToEmpty(item.licenseCode()),
                nullToEmpty(item.licensePreview()),
                nullToEmpty(item.attribution()),
                nullToEmpty(item.sourcePath()),
                importedAt,
                kind,
                subcategoryLabel);
    }

    /* sources.yml 在 classpath 里，运行期不变：读一次缓存 */
    private volatile java.util.Map<String, SourceProfile> profileCache;

    private SourceProfile profileFor(String sourceProject) {
        if (sourceProject == null || sourceProject.isBlank()) return null;
        java.util.Map<String, SourceProfile> cache = profileCache;
        if (cache == null) {
            cache = profileLoader.loadByName();
            profileCache = cache;
        }
        return cache.get(sourceProject);
    }

    /** 来源配置里写死的分类；写错时记日志并回落到推断，不让整库导入失败。 */
    private static FxStates.Category forcedCategory(SourceProfile profile) {
        if (profile == null || profile.category() == null || profile.category().isBlank()) return null;
        try {
            return FxStates.Category.fromWire(profile.category());
        } catch (RuntimeException invalid) {
            log.warn("来源 {} 的 category 取值无效：{}，改用推断", profile.name(), profile.category());
            return null;
        }
    }

    /**
     * 把源给的分类提示映射到特效库的分类枚举。
     *
     * <p>匹配不到时归到「合成」。不挑一个看起来接近的：
     * 分类错了用户会按错误的入口去找，而「合成」是一个可解释的兜底。</p>
     */
    static FxStates.Category mapCategory(String hint) {
        if (hint == null || hint.isBlank()) {
            return FxStates.Category.COMPOSITING;
        }
        String h = hint.toLowerCase(java.util.Locale.ROOT);
        /* 先判「风格」再判「排版」：lemo 的分类叫「图形与排版」，
           它描述的是整片视觉风格，不是文字动画。
           先匹配「排版」会把 52 个风格全归成文字动画 —— 测试抓到过。 */
        if (containsAny(h, "风格", "styl", "graphic", "图形")) return FxStates.Category.STYLIZE;
        if (containsAny(h, "运镜", "镜头", "camera")) return FxStates.Category.CAMERA;
        if (containsAny(h, "转场", "transition")) return FxStates.Category.TRANSITION;
        if (containsAny(h, "光", "light")) return FxStates.Category.LIGHTING;
        if (containsAny(h, "粒子", "particle")) return FxStates.Category.PARTICLES;
        if (containsAny(h, "文字", "排版", "type", "typography", "text")) return FxStates.Category.TYPOGRAPHY;
        return FxStates.Category.COMPOSITING;
    }

    private static boolean containsAny(String haystack, String... needles) {
        for (String needle : needles) {
            if (haystack.contains(needle)) {
                return true;
            }
        }
        return false;
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }

    /**
     * 是否是导入时该整体跳过的目录。
     *
     * <p>这些目录里放的是资产而不是条目：videos 是样片、assets 是素材、
     * demo/template 是实现工程。把它们当库扫，会把几百个文件当条目收进来。</p>
     */
    private static boolean isIgnoredDirectory(Path dir) {
        if (dir.getFileName() == null) {
            return true;
        }
        String name = dir.getFileName().toString().toLowerCase(java.util.Locale.ROOT);
        return name.startsWith(".")
                || name.equals("node_modules")
                || name.equals("dist")
                || name.equals("build")
                || name.equals("assets")
                || name.equals("videos")
                || name.equals("template")
                || name.equals("demos");
    }
}
