package com.fengmotion.server.skill.service;

import java.nio.file.Path;
import java.util.HashSet;
import java.util.Set;
import com.fasterxml.jackson.databind.JsonNode;
import com.fengmotion.server.common.ApiException;
import org.springframework.http.HttpStatus;

/** Only validates data. Never interprets a command or imports package code. */
public final class SkillIntegrationValidator {
    private SkillIntegrationValidator() { }
    public static JsonNode validate(JsonNode spec) {
        object(spec, Set.of("schemaVersion", "purpose", "execution", "driver", "inputs", "steps", "requirements", "reviewChecks", "outputs", "tracks", "roles", "overview", "questions"));
        if (spec.has("overview")) text(spec, "overview", 500);
        if (spec.has("questions")) for (var question : array(spec, "questions", 6)) {
            object(question, Set.of("id", "label", "options", "sourceRef"));
            id(question); text(question, "label", 200); text(question, "sourceRef", 600);
            reference(question.path("sourceRef").asText());
            var options = array(question, "options", 8);
            if (options.size() < 2) fail("分支需要至少两个选项");
            for (var option : options) if (!option.isTextual() || option.asText().isBlank() || option.asText().length() > 120) fail("分支选项无效");
        }
        if (!spec.path("schemaVersion").isIntegralNumber() || spec.path("schemaVersion").intValue() != 1) fail("接入说明版本应为 1");
        choice(spec, "purpose", "video", "helper", "unknown");
        choice(spec, "execution", "native-page", "remotion", "tool", "unknown");
        choice(spec, "tracks", "runtime", "declared", "none", "unknown");
        if(spec.has("roles")) for(var role:array(spec,"roles",6)) if(!Set.of("workflow","component","motion","style","audio","analysis").contains(role.asText()))fail("辅助用途不受支持");
        if (spec.hasNonNull("driver")) driver(spec.get("driver"));
        for (var item : array(spec, "inputs", 40)) {
            object(item, Set.of("id", "label", "kind", "required")); id(item); text(item,"label",200);
            choice(item,"kind","text","audio","video","image","file"); bool(item,"required");
        }
        for (var step : array(spec, "steps", 80)) {
            object(step,Set.of("id","title","instruction","sourceRef","outputs","checkpoint","allowedWrites","recommendedBot")); id(step);
            if (step.has("recommendedBot")) choice(step,"recommendedBot","script","polish","visual","subtitle","review","director");
            text(step,"title",200); text(step,"instruction",16000); text(step,"sourceRef",600); reference(step.path("sourceRef").asText());
            if (step.has("checkpoint")) bool(step,"checkpoint"); // 兼容旧接入说明，不参与执行
            for (var output : array(step,"outputs",30)) if (!output.isTextual() || output.asText().isBlank() || output.asText().length()>300) fail("步骤产物说明无效");
            if(step.has("allowedWrites"))for(var write:array(step,"allowedWrites",80)){
                if(!write.isTextual()||write.asText().isBlank())fail("可修改范围必须是路径列表");
                String name=write.asText();if(name.equals("*"))continue;
                relative(name.endsWith("/")?name.substring(0,name.length()-1):name);
            }
        }
        for (var requirement : array(spec,"requirements",100)) {
            object(requirement,Set.of("kind","name","required","when"));
            choice(requirement,"kind","command","node-package","python-package","file","service","resource-file","resource-dir");
            if(requirement.has("when"))text(requirement,"when",500);
            text(requirement,"name",300); bool(requirement,"required");
            String kind=requirement.path("kind").asText(), name=requirement.path("name").asText();
            if (kind.equals("command") && !name.matches("[A-Za-z0-9][A-Za-z0-9._+-]{0,80}")) fail("工具名只填写名称，不填写执行命令");
            if (kind.equals("node-package") && !name.matches("(@[A-Za-z0-9_.-]+/)?[A-Za-z0-9][A-Za-z0-9_.-]*")) fail("Node依赖应填写包名");
            if (kind.equals("python-package") && !name.matches("[A-Za-z_][A-Za-z0-9_]*")) fail("Python依赖应填写模块名");
            if (kind.equals("file")||kind.equals("resource-file")||kind.equals("resource-dir")) relative(name);
        }
        for (var review : array(spec,"reviewChecks",60)) {
            object(review,Set.of("id","label","sourceRef"));id(review);text(review,"label",500);text(review,"sourceRef",600);reference(review.path("sourceRef").asText());
        }
        for (var output : array(spec,"outputs",30)) {
            object(output,Set.of("kind","label"));choice(output,"kind","video","audio","captions","report","image","project");text(output,"label",200);
        }
        for (String field : new String[]{"inputs","steps","reviewChecks","questions"}) {
            Set<String> ids=new HashSet<>();for(var item:spec.path(field)) if(!ids.add(item.path("id").asText())) fail(field+" 中有重复标识");
        }
        return spec.deepCopy();
    }
    public static void driver(JsonNode value) {
        object(value,Set.of("schemaVersion","seek","ready"));
        if(!value.path("schemaVersion").isIntegralNumber() || value.path("schemaVersion").asInt()!=1) fail("页面驱动版本应为 1");
        object(value.path("seek"),Set.of("path","timeUnit"));functionPath(value.path("seek").path("path").asText());
        choice(value.path("seek"),"timeUnit","seconds","milliseconds");
        if(value.hasNonNull("ready")) {object(value.get("ready"),Set.of("path","kind"));functionPath(value.path("ready").path("path").asText());choice(value.path("ready"),"kind","promise","function");}
    }
    public static void functionPath(String value) {
        if(value.length()>200 || !value.matches("[A-Za-z_$][A-Za-z0-9_$]*(\\.[A-Za-z_$][A-Za-z0-9_$]*){0,7}")) fail("页面入口应为函数名称或点分路径");
        for(String part:value.split("\\.")) if(Set.of("__proto__","prototype","constructor").contains(part)) fail("页面入口路径不安全");
    }
    public static String reference(String value) {
        String[] parts=value.split("#",2);relative(parts[0]);
        if(parts.length==2 && !parts[1].matches("L[1-9][0-9]*(?:-L?[1-9][0-9]*)?")) fail("来源位置使用文件路径或 #L起始-L结束");
        return parts[0];
    }
    public static Path relative(String value) {
        try {
            Path path=Path.of(value);
            if(value.isBlank()||value.length()>500||value.contains("\\")||value.contains(":")||path.isAbsolute()||!path.normalize().equals(path)) fail("文件路径必须位于技能包内");
            for(Path part:path) if(part.toString().equals(".")||part.toString().equals(".."))fail("文件路径不能越界");
            return path;
        } catch(java.nio.file.InvalidPathException error) {throw new ApiException(HttpStatus.BAD_REQUEST,"integration_invalid","文件路径无效");}
    }
    private static JsonNode array(JsonNode value,String field,int max) {
        var result=value.path(field);if(!result.isArray()||result.size()>max)fail(field+" 必须是有数量上限的列表");return result;
    }
    private static void object(JsonNode value,Set<String> allowed) {
        if(value==null||!value.isObject())fail("接入说明对象无效");
        value.fieldNames().forEachRemaining(key->{if(!allowed.contains(key))fail("无法识别的接入字段："+key);});
    }
    private static void id(JsonNode value){text(value,"id",80);if(!value.path("id").asText().matches("[a-zA-Z0-9][a-zA-Z0-9_.-]*"))fail("标识只能含字母、数字、点、横线和下划线");}
    private static void text(JsonNode value,String field,int max){if(!value.path(field).isTextual()||value.path(field).asText().isBlank()||value.path(field).asText().length()>max)fail(field+" 为空或过长");}
    private static void bool(JsonNode value,String field){if(!value.path(field).isBoolean())fail(field+" 应为是或否");}
    private static void choice(JsonNode value,String field,String... options){if(!Set.of(options).contains(value.path(field).asText()))fail(field+" 不受支持");}
    private static void fail(String message){throw new ApiException(HttpStatus.BAD_REQUEST,"integration_invalid",message);}
}
