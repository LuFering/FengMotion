package com.fengmotion.server.asset.api;

import com.fengmotion.server.asset.service.SpeechTranscriber;
import com.fengmotion.server.common.ApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;

/** 仅随包后端接受主进程的操作。令牌每次启动生成，网页与外接服务没有管理权。 */
@RestController
@RequestMapping("/api/desktop/asr")
public class AsrModelController {
    private final SpeechTranscriber speech;
    private final String token;

    public AsrModelController(SpeechTranscriber speech, @Value("${FENGMOTION_DESKTOP_CONTROL:}") String token) {
        this.speech = speech;
        this.token = token;
    }

    @PostMapping("/{action}")
    public SpeechTranscriber.ModelStatus manage(@PathVariable String action,
            @RequestHeader(value = "X-FengMotion-Desktop", defaultValue = "") String provided) {
        if (token.isBlank() || !token.equals(provided)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "forbidden", "仅桌面主进程可管理模型");
        }
        try {
            return speech.manageModels(action);
        } catch (IllegalStateException busy) {
            throw new ApiException(HttpStatus.CONFLICT, "asr_busy", "模型正在使用或下载，请稍后重试");
        } catch (IllegalArgumentException invalid) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "未知模型操作");
        } catch (IOException unavailable) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "capability_unavailable", "请检查本地转写工具和模型目录");
        }
    }
}
