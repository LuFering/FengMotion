package com.fengmotion.server.creation.domain;

import java.math.BigDecimal;
import java.util.Locale;
import java.util.Set;

import org.springframework.http.HttpStatus;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fengmotion.server.common.ApiException;

/**
 * 创作请求的结构化修改范围（契约 frontend-cross-module §12.2）。
 *
 * <p>与元素目标 {@code target} 并存：target 指认一段 JSX，scope 指认用户在画面上圈定的时间段 / 区域 / 帧。
 * 范围以结构化段落写进 Agent 提示，而不是只存在于界面标签或混在用户原话里。
 * 结果原样回显为 {@code result.scope}，前端据此核对实际执行范围。</p>
 *
 * @param kind        timeRange / region / frame
 * @param baseVersion 圈定范围时看的工程版本；必须与请求 baseVersion、当前版本一致
 * @param timeRange   时间段（毫秒），kind=timeRange 必填
 * @param atMs        截帧所在的播放头时间（毫秒），region / frame 必填；previewImage 就是这一帧
 * @param region      画面区域，视频像素坐标，左上角为原点；kind=region 必填
 * @param frameWidth  画面宽（视频像素），region / frame 必填
 * @param frameHeight 画面高（视频像素），region / frame 必填
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record CreationScope(String kind, Long baseVersion, TimeRange timeRange, Long atMs, Region region,
                            Integer frameWidth, Integer frameHeight) {

    public static final String TIME_RANGE = "timeRange";
    public static final String REGION = "region";
    public static final String FRAME = "frame";
    private static final Set<String> KINDS = Set.of(TIME_RANGE, REGION, FRAME);

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record TimeRange(Long startMs, Long endMs) { }

    /** 区域坐标允许小数（按真实可见矩形换算后可能不是整数）；用 BigDecimal 保证回显与请求一致。 */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Region(BigDecimal x, BigDecimal y, BigDecimal width, BigDecimal height) { }

    /**
     * 当前版本的可校验规格。片长、尺寸、帧率读不到时为 null：对应的上限不校验（不拿默认值冒充真实片长）。
     */
    public record VersionSpec(long version, Long durationMs, Integer width, Integer height, Double fps) {
        public static VersionSpec unknown(long version) { return new VersionSpec(version, null, null, null, null); }
    }

    /** 不依赖项目数据的形状校验；不合法返回 400 validation_error。 */
    public void validateShape(Long requestBaseVersion) {
        if (kind == null || !KINDS.contains(kind)) throw invalid("scope.kind 只能是 timeRange、region 或 frame");
        if (baseVersion == null || baseVersion < 0) throw invalid("scope.baseVersion 缺失或无效");
        if (requestBaseVersion == null || !requestBaseVersion.equals(baseVersion)) {
            throw invalid("scope.baseVersion 必须与请求的 baseVersion 一致");
        }
        if (TIME_RANGE.equals(kind) && timeRange == null) throw invalid("kind=timeRange 时 scope.timeRange 必填");
        if (REGION.equals(kind) && region == null) throw invalid("kind=region 时 scope.region 必填");
        boolean needsFrame = REGION.equals(kind) || FRAME.equals(kind) || region != null;
        if (needsFrame && atMs == null) throw invalid("框选区域或截帧时 scope.atMs 必填");
        if (needsFrame && (frameWidth == null || frameHeight == null)) {
            throw invalid("框选区域或截帧时 scope.frameWidth、frameHeight 必填");
        }
        if (timeRange != null) {
            if (timeRange.startMs() == null || timeRange.endMs() == null) throw invalid("scope.timeRange 需要 startMs 和 endMs");
            if (timeRange.startMs() < 0 || timeRange.startMs() >= timeRange.endMs()) {
                throw invalid("scope.timeRange 需满足 0 ≤ startMs < endMs");
            }
        }
        if (atMs != null && atMs < 0) throw invalid("scope.atMs 不能为负");
        if (frameWidth != null && frameWidth <= 0 || frameHeight != null && frameHeight <= 0) {
            throw invalid("scope.frameWidth、frameHeight 必须大于 0");
        }
        if (region != null) {
            if (region.x() == null || region.y() == null || region.width() == null || region.height() == null) {
                throw invalid("scope.region 需要 x、y、width、height");
            }
            if (region.x().signum() < 0 || region.y().signum() < 0) throw invalid("scope.region 起点不能在画面外");
            if (region.width().signum() <= 0 || region.height().signum() <= 0) throw invalid("scope.region 宽高必须大于 0");
            if (region.x().add(region.width()).compareTo(BigDecimal.valueOf(frameWidth)) > 0
                    || region.y().add(region.height()).compareTo(BigDecimal.valueOf(frameHeight)) > 0) {
                throw invalid("scope.region 超出画面范围");
            }
        }
    }

    /** 按当前版本校验：版本一致（409 version_conflict，沿用现有口径）、不超过片长（允许 1 帧误差）、画面尺寸一致。 */
    public void validateAgainst(VersionSpec spec) {
        if (spec.version() != baseVersion) {
            throw new ApiException(HttpStatus.CONFLICT, "version_conflict", "项目版本已变化，请刷新预览并重新选择修改范围");
        }
        if (spec.durationMs() != null && spec.durationMs() > 0) {
            long tolerance = spec.fps() == null || spec.fps() <= 0 ? 0 : (long) Math.ceil(1000 / spec.fps());
            long limit = spec.durationMs() + tolerance;
            if (timeRange != null && timeRange.endMs() > limit) {
                throw invalid("scope.timeRange 超出该版本片长（" + seconds(spec.durationMs()) + " 秒）");
            }
            if (atMs != null && atMs > limit) throw invalid("scope.atMs 超出该版本片长（" + seconds(spec.durationMs()) + " 秒）");
        }
        if (frameWidth != null && spec.width() != null && spec.height() != null
                && (!frameWidth.equals(spec.width()) || !frameHeight.equals(spec.height()))) {
            throw invalid("scope 画面尺寸与该版本不一致（应为 " + spec.width() + "×" + spec.height() + " 视频像素）");
        }
    }

    /**
     * 写进 Agent 提示的结构化段落。
     *
     * @param spec            当前版本规格（用于换算帧号）；可为 null
     * @param hasPreviewImage 本轮是否附带了截图
     */
    public String promptBlock(VersionSpec spec, boolean hasPreviewImage) {
        Double fps = spec == null ? null : spec.fps();
        StringBuilder sb = new StringBuilder("## 本轮修改范围（结构化参数，后端已校验）\n");
        sb.append("- 范围类型：").append(switch (kind) {
            case TIME_RANGE -> "时间段";
            case REGION -> "画面区域";
            default -> "单帧画面";
        }).append('\n');
        sb.append("- 基准版本：v").append(baseVersion).append('\n');
        if (timeRange != null) {
            sb.append("- 时间段：").append(seconds(timeRange.startMs())).append(" 秒 – ").append(seconds(timeRange.endMs()))
                    .append(" 秒（").append(timeRange.startMs()).append("–").append(timeRange.endMs()).append(" 毫秒");
            if (fps != null && fps > 0) {
                long first = (long) Math.floor(timeRange.startMs() * fps / 1000);
                long last = Math.max(first, (long) Math.ceil(timeRange.endMs() * fps / 1000) - 1);
                sb.append("；约第 ").append(first).append("–").append(last).append(" 帧，").append(trim(fps)).append(" fps");
            }
            sb.append("）\n");
        }
        if (atMs != null) {
            sb.append("- 截帧时间：").append(seconds(atMs)).append(" 秒");
            if (fps != null && fps > 0) sb.append("（约第 ").append((long) Math.floor(atMs * fps / 1000)).append(" 帧）");
            sb.append(hasPreviewImage ? "；随请求附带的截图就是这一帧" : "").append('\n');
        } else if (hasPreviewImage) {
            sb.append("- 随请求附带了一张截图，未给出截帧时间\n");
        }
        if (region != null) {
            sb.append("- 画面区域：x ").append(region.x().toPlainString()).append("、y ").append(region.y().toPlainString())
                    .append("、宽 ").append(region.width().toPlainString()).append("、高 ").append(region.height().toPlainString())
                    .append("（视频像素，画面 ").append(frameWidth).append("×").append(frameHeight).append("，左上角为原点）\n");
        } else if (frameWidth != null) {
            sb.append("- 画面尺寸：").append(frameWidth).append("×").append(frameHeight).append(" 视频像素\n");
        }
        sb.append("范围规则：\n")
          .append("1. 只改范围内看得到的内容；范围外的画面尽量保持不变（这是目标，不是逐帧保证）。\n")
          .append("2. 不要改会影响范围外画面的共享常量、全局样式、主题色或通用组件；确需改动时先不要动手，说明会波及哪些画面并追问。\n")
          .append("3. 在范围内找不到用户说的对象时不要猜，也不要改别处；说明范围内实际看到了什么并追问。\n")
          .append("4. 最终回复用一句画面语言说明改动范围，例如「只改了 1.0–2.1 秒中间方块的动作，其余画面没动」。\n");
        return sb.toString();
    }

    private static String seconds(long ms) { return String.format(Locale.ROOT, "%.3f", ms / 1000.0); }

    private static String trim(double value) {
        return value == Math.rint(value) ? Long.toString((long) value) : String.format(Locale.ROOT, "%.3f", value);
    }

    private static ApiException invalid(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "validation_error", message);
    }
}
