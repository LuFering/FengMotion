package com.fengmotion.server.creation.api;
import java.util.List;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.HttpStatus;
import com.fengmotion.server.creation.service.CreationJobs;
import com.fengmotion.server.creation.domain.CreateRequest;
import lombok.RequiredArgsConstructor;
@RestController
@RequestMapping("/api/projects/{projectId}/creation-jobs")
@RequiredArgsConstructor
public class CreationJobController {
    private final CreationJobs jobs;
    @ModelAttribute public void noCache(jakarta.servlet.http.HttpServletResponse response){response.setHeader("Cache-Control","no-store");}
    @PostMapping @ResponseStatus(HttpStatus.ACCEPTED) public CreationJobs.Job submit(@PathVariable String projectId,@RequestBody CreateRequest body){return jobs.submit(projectId,body);}
    @GetMapping("/{id}") public CreationJobs.Job get(@PathVariable String projectId,@PathVariable String id){return jobs.get(projectId,id);}
    @GetMapping("/{id}/resources") public com.fasterxml.jackson.databind.JsonNode resources(@PathVariable String projectId,@PathVariable String id){return jobs.evidence(projectId,id);}
    @GetMapping public List<CreationJobs.Job> list(@PathVariable String projectId){return jobs.list(projectId);}
    @PostMapping("/{id}/cancel") public CreationJobs.Job cancel(@PathVariable String projectId,@PathVariable String id){return jobs.cancel(projectId,id);}
    /** 运行中插话：delivered=false 表示本轮不在执行（排队中或已结束），前端改为排队发送。 */
    @PostMapping("/{id}/steer") public java.util.Map<String,Object> steer(@PathVariable String projectId,@PathVariable String id,@RequestBody SteerRequest body){
        return java.util.Map.of("delivered", jobs.steer(projectId, id, body == null ? null : body.text()));
    }
    public record SteerRequest(String text) { }
    /**
     * 运行中任务过程画面（PNG，宽不超过 640）。默认返回最新一帧，传 {@code frame} 时按任务内安全 key 返回对应过程图。
     * 有帧 200（ETag / Last-Modified，If-None-Match 命中 304）；在跑但还没帧 204；任务已结束 404。
     */
    @GetMapping("/{id}/progress-frame")
    public org.springframework.http.ResponseEntity<byte[]> progressFrame(@PathVariable String projectId,@PathVariable String id,
            @RequestParam(value="frame",required=false) String frameKey,
            @RequestHeader(value="If-None-Match",required=false) String ifNoneMatch,jakarta.servlet.http.HttpServletResponse response){
        response.setHeader("Cache-Control","no-cache");
        var frame=jobs.progressFrame(projectId,id,frameKey);
        if(frame.isEmpty()){
            if((frameKey==null||frameKey.isBlank())&&jobs.get(projectId,id).queued()!=null) return org.springframework.http.ResponseEntity.noContent().build();
            throw new com.fengmotion.server.common.ApiException(HttpStatus.NOT_FOUND,"progress_frame_unavailable","没有可用的过程画面");
        }
        var meta=frame.get().meta();
        long modified=java.time.Instant.parse(meta.updatedAt()).toEpochMilli();
        if(ifNoneMatch!=null&&java.util.Arrays.stream(ifNoneMatch.split(",")).map(String::trim).anyMatch(tag->tag.equals(meta.etag())||tag.equals("W/"+meta.etag())))
            return org.springframework.http.ResponseEntity.status(HttpStatus.NOT_MODIFIED).eTag(meta.etag()).lastModified(modified).build();
        return org.springframework.http.ResponseEntity.ok().eTag(meta.etag()).lastModified(modified)
                .header("X-Progress-Pass",String.valueOf(meta.pass())).header("X-Progress-Frame",meta.frame())
                .contentType(org.springframework.http.MediaType.IMAGE_PNG).body(frame.get().png());
    }
    /**
     * 这一轮的方向样张（契约 skills.md §5）。样张 id 来自 result.sketches[].id，只认白名单字符；不存在 404。
     * 内容不可变（同一任务同一 id 只写一次），允许浏览器缓存。
     */
    @GetMapping("/{id}/sketches/{sketchId}")
    public org.springframework.http.ResponseEntity<byte[]> sketch(@PathVariable String projectId,@PathVariable String id,
            @PathVariable String sketchId,jakarta.servlet.http.HttpServletResponse response){
        var img=jobs.sketchImageData(projectId,id,sketchId).orElseThrow(()->new com.fengmotion.server.common.ApiException(
                HttpStatus.NOT_FOUND,"sketch_not_found","没有这张样张"));
        response.setHeader("Cache-Control","private, max-age=86400");
        response.setHeader("X-Content-Type-Options","nosniff");
        return org.springframework.http.ResponseEntity.ok()
                .contentType(org.springframework.http.MediaType.parseMediaType(img.mediaType()))
                .body(img.bytes());
    }
}
