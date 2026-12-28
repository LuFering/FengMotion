package com.fengmotion.server.common;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.List;
import java.util.ArrayList;
import java.io.IOException;
import java.nio.file.LinkOption;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Host-side shared tools, outside immutable skill packages and project snapshots. */
@Component
public class SkillRuntimeEnvironment {
    @Value("${fengmotion.skill-runtime.config:${user.home}/.local/share/FengMotion/skill-runtime/runtime.json}")
    private String config;
    public Path path(String key){
        if(config==null||config.isBlank())return null;
        try {Path file=Path.of(config);if(!Files.isRegularFile(file)||Files.size(file)>16384)return null;
            JsonNode node=new ObjectMapper().readTree(Files.readString(file));String value=node.path(key).asText("");
            if(value.isBlank())return null;Path path=Path.of(value);return path.isAbsolute()&&Files.exists(path)?path.normalize():null;
        }catch(Exception unavailable){return null;}
    }
    public void applyTo(Map<String,String> environment){
        Path python=path("python"),modules=path("nodeModules"),browser=path("browser"),resources=path("resources");
        if(python!=null&&Files.isExecutable(python)){environment.put("FENGMOTION_SKILL_PYTHON",python.toString());environment.put("PATH",python.getParent()+java.io.File.pathSeparator+environment.getOrDefault("PATH",""));}
        if(modules!=null&&Files.isDirectory(modules)){environment.put("FENGMOTION_SKILL_NODE_MODULES",modules.toString());environment.put("NODE_PATH",modules+java.io.File.pathSeparator+environment.getOrDefault("NODE_PATH",""));environment.put("PLAYWRIGHT_FROM",modules.resolve("../package.json").normalize().toString());}
        if(browser!=null&&Files.isExecutable(browser))environment.put("CHROME_PATH",browser.toString());
        if(resources!=null&&Files.isDirectory(resources))environment.put("FENGMOTION_SKILL_RESOURCES",resources.toString());
    }
    public Path resource(String name){
        Path result=resourcePath(name);
        return result!=null&&Files.isRegularFile(result,LinkOption.NOFOLLOW_LINKS)?result:null;
    }
    private Path resourcePath(String name){
        Path root=path("resources");if(root==null)return null;
        try {Path relative=Path.of(name);if(relative.isAbsolute()||!relative.normalize().equals(relative)||name.contains("\\")||name.contains(":"))return null;
            Path current=root;for(Path part:relative){if(part.toString().equals("..")||part.toString().equals("."))return null;current=current.resolve(part);if(Files.isSymbolicLink(current))return null;}
            return !current.equals(root)&&current.toRealPath().startsWith(root.toRealPath())?current:null;
        }catch(Exception ignored){return null;}
    }
    /** The same bounded inventory is used by the check and candidate installation. */
    public List<Path> resourceFiles(String name,boolean directory) throws IOException {
        Path source=resourcePath(name);
        if(source==null)return List.of();
        if(!directory)return Files.isRegularFile(source,LinkOption.NOFOLLOW_LINKS)&&Files.size(source)<=10L*1024*1024?List.of(source):List.of();
        if(!Files.isDirectory(source,LinkOption.NOFOLLOW_LINKS))return List.of();
        var files=new ArrayList<Path>();long total=0;
        try(var walk=Files.walk(source)){
            for(var iterator=walk.iterator();iterator.hasNext();){
                Path file=iterator.next();
                if(Files.isSymbolicLink(file))throw new IOException("配套资源包含符号链接");
                if(Files.isDirectory(file,LinkOption.NOFOLLOW_LINKS))continue;
                if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS))throw new IOException("配套资源包含特殊文件");
                long size=Files.size(file);total+=size;
                if(size>10L*1024*1024||total>128L*1024*1024||files.size()>=5000)throw new IOException("配套资源超过复制上限");
                if(!file.toRealPath().startsWith(source.toRealPath()))throw new IOException("配套资源路径越界");
                files.add(file);
            }
        }
        return List.copyOf(files);
    }
}
