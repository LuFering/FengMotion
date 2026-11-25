package com.fengmotion.server.fx.service.capability;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fengmotion.server.fx.domain.FxStates;

/**
 * 条目类型与细分类配置（fx/sources.yml 的 kind / category / labels）。
 *
 * <p>守的风险：三种东西（组件特效 / 镜头 / 创作风格）混在一个「分类」里，
 * 导致 lemo 的 51 条风格全落进「合成」。类型必须来自来源配置，不能靠名字猜。</p>
 */
@DisplayName("来源类型与细分类")
class SourceKindConfigTest {

    private final Map<String, SourceProfile> profiles = new SourceProfileLoader().loadByName();

    @Test
    @DisplayName("三个来源各自声明类型")
    void eachSourceDeclaresKind() {
        assertEquals(FxStates.Kind.STYLE, FxStates.Kind.fromWire(require("lemo-opuscar").kind()));
        assertEquals(FxStates.Kind.SHOT, FxStates.Kind.fromWire(require("video-shotcraft").kind()));
        assertEquals(FxStates.Kind.COMPONENT, FxStates.Kind.fromWire(require("remotion-scenes").kind()));
    }

    @Test
    @DisplayName("创作风格整库强制为风格化，不再按「游戏」「卡通」等子类名猜成合成")
    void lemoForcedToStylize() {
        assertEquals(FxStates.Category.STYLIZE, FxStates.Category.fromWire(require("lemo-opuscar").category()));
    }

    @Test
    @DisplayName("来源子类映射为中文细分类，没映射的原样返回")
    void labelsMapToChinese() {
        SourceProfile shots = require("video-shotcraft");
        assertEquals("界面入场", shots.labelFor("ui-entrance"));
        assertEquals("节奏卡点", shots.labelFor("rhythm"));
        assertEquals("brand-new-dir", shots.labelFor("brand-new-dir"));
        assertEquals("", shots.labelFor(""));

        SourceProfile scenes = require("remotion-scenes");
        assertEquals("主题动画", scenes.labelFor("ThemeAnimations"));
        assertEquals("数据可视化", scenes.labelFor("DataAnimations"));

        /* lemo 的子类在 style.json 里已经是中文，不配 labels，原样显示 */
        assertEquals("游戏", require("lemo-opuscar").labelFor("游戏"));
    }

    @Test
    @DisplayName("未知或空的类型值回落到组件特效，读老数据不报错")
    void unknownKindFallsBack() {
        assertEquals(FxStates.Kind.COMPONENT, FxStates.Kind.fromWire(null));
        assertEquals(FxStates.Kind.COMPONENT, FxStates.Kind.fromWire(""));
        assertEquals(FxStates.Kind.COMPONENT, FxStates.Kind.fromWire("whatever"));
    }

    @Test
    @DisplayName("旧签名构造的来源没有类型与映射")
    void legacyConstructorHasNoKind() {
        SourceProfile p = new SourceProfile("t", "t", List.of(), List.of(), "parent", List.of(), false);
        assertEquals("", p.kind());
        assertEquals("Foo", p.labelFor("Foo"));
    }

    private SourceProfile require(String name) {
        SourceProfile p = profiles.get(name);
        assertNotNull(p, "sources.yml 缺少来源 " + name);
        return p;
    }
}
