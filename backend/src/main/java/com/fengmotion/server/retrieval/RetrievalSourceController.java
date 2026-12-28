package com.fengmotion.server.retrieval;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import lombok.RequiredArgsConstructor;

/**
 * 检索来源原文接口。
 *
 * <p>给 agent 用：检索命中只带摘要与 {@code kind:id}，照着做之前必须先读原文
 * （SKILL.md、风格说明、组件源码、技法完整说明）。</p>
 *
 * <p><strong>与 /search 不同，这个接口用 HTTP 状态码表达失败</strong>：读不到一个
 * <em>点名要的</em>来源不是「正常业务结果」，而是调用方需要改参数或放弃的错误。
 * 404 不存在、409 已停用或 id 不唯一、400 路径不安全 / offset 非法、
 * 415 二进制不可按文本读、413 文件过大。</p>
 */
@RestController
@RequestMapping("/api/retrieval")
@RequiredArgsConstructor
public class RetrievalSourceController {

    private final RetrievalSourceService sources;

    /**
     * 读取一个来源：只给 kind + id 时返回文件清单与入口正文；再给 path 时读取该文件正文。
     *
     * @param kind   capability / skill / technique
     * @param id     来源 id（就是检索命中里的 id）
     * @param path   可选，来源目录内的相对文件路径
     * @param offset 正文起始字符偏移，用于分页续读
     * @return 来源视图
     */
    @GetMapping("/source")
    public Map<String, Object> source(@RequestParam String kind,
                                      @RequestParam String id,
                                      @RequestParam(required = false) String path,
                                      @RequestParam(defaultValue = "0") int offset) {
        RetrievalSourceService.SourceView view = sources.read(kind, id, path, offset);
        List<Map<String, Object>> files = new ArrayList<>();
        for (RetrievalSourceService.FileItem file : view.files()) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("path", file.path());
            item.put("sizeBytes", file.sizeBytes());
            files.add(item);
        }
        /* 用 LinkedHashMap 而不是 Map.of：Map.of 不接受 null，而「只列清单」
           与「最后一页」必须显式给 null，不能让字段消失后调用方猜。 */
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("kind", view.kind());
        body.put("id", view.id());
        body.put("sourceVersion", view.sourceVersion());
        body.put("entryPath", view.entryPath());
        body.put("files", files);
        body.put("path", view.path());
        body.put("content", view.content());
        body.put("nextOffset", view.nextOffset());
        body.put("truncated", view.truncated());
        return body;
    }
}
