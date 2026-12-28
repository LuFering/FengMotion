package com.fengmotion.server.creation.api;

import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import com.fengmotion.server.creation.service.StillsBudget;

/** 仅供当前工作区的截帧工具扣除一次额度。不接受上限、计数或待执行命令。 */
@RestController
public class StillsBudgetController {
    public record Request(String permit, String project) {}

    @PostMapping("/api/internal/stills-budget/consume")
    public StillsBudget.Usage consume(@RequestBody Request request) {
        return StillsBudget.consume(request.permit(), request.project());
    }
}
