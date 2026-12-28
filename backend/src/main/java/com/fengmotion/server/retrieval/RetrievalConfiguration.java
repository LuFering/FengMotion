package com.fengmotion.server.retrieval;

import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.Optional;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import com.fengmotion.server.skill.service.SkillPackageService;

/**
 * 检索层装配：技能包根解析器。
 *
 * <p>为什么单独一个工厂：{@link ImportedSkillCorpus} 与 {@link RetrievalSourceService}
 * 都需要「技能包 id → 落盘目录」，而这个校验（目录存在、非符号链接、位于技能包根之下）
 * 只能有一份实现。别处各写一套，迟早出现「索引能读、source 接口读不到」的分叉。</p>
 */
@Configuration
public class RetrievalConfiguration {

    /**
     * 用技能包登记表解析包根，并限制在技能包根目录之内。
     *
     * @param packages   技能包登记
     * @param packagesRoot 技能包根目录
     * @return 解析器
     */
    @Bean
    public ImportedSkillCorpus.SkillPackageLocator skillPackageLocator(
            SkillPackageService packages,
            @Value("${fengmotion.skill-packages.root:${fengmotion.data-dir}/skill-packages}") String packagesRoot) {
        Path root = Path.of(packagesRoot).toAbsolutePath().normalize();
        return packageId -> {
            var pkg = packages.list().stream().filter(p -> p.id().equals(packageId)).findFirst();
            if (pkg.isEmpty()) return Optional.empty();
            Path dir = Path.of(pkg.get().rootDir()).toAbsolutePath().normalize();
            if (!dir.startsWith(root)) return Optional.empty();
            if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return Optional.empty();
            Path current=root;
            for(Path part:root.relativize(dir)){current=current.resolve(part);if(Files.isSymbolicLink(current))return Optional.empty();}
            try {if(!dir.toRealPath().startsWith(root.toRealPath()))return Optional.empty();}
            catch(java.io.IOException unreadable){return Optional.empty();}
            return Optional.of(dir);
        };
    }
}
