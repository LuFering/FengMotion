package com.fengmotion.server.creation.service;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.harness.client.NativeHarnesses;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.Semaphore;

/** 只接受样本和配置，没有项目路径、工具、派单或工程写入权限。 */
@Service
@RequiredArgsConstructor
public class BotTrial {
    private final BotTextEditor editor;
    private final Semaphore slots = new Semaphore(2);
    public record Sample(String name, String instruction, String text, String harness, String model, String reasoningEffort) {}
    public record Result(String text, long elapsedMs, String engine, String model) {}

    public Result run(Sample body) {
        if (body == null || body.text == null || body.text.isBlank() || body.text.length() > 1200
                || body.name == null || body.name.length() > 80 || body.instruction == null || body.instruction.length() > 16384
                || body.harness == null || !BotRegistry.validEngine(new BotRegistry.Definition(null, null, null, null,
                body.harness, body.model, body.reasoningEffort)))
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_arguments", "请核对试跑样本与成员模型。");
        if (!slots.tryAcquire()) throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "trial_busy", "试跑中，请稍后再试。");
        var engine = new NativeHarnesses.Selection(body.harness, body.model, body.reasoningEffort);
        long start = System.nanoTime();
        try {
            String answer = editor.generate(engine, "这是独立的只读样本试跑，不使用工具，不访问项目。仅输出一段简短示例。\n成员："
                    + body.name + "\n指令（缺少的变量以样本为准）：\n" + body.instruction + "\n样本：\n" + body.text, "trial-" + UUID.randomUUID());
            if (answer == null || answer.isBlank() || answer.length() > 16384) throw new IOException();
            return new Result(answer, (System.nanoTime() - start) / 1_000_000L, body.harness, editor.model(engine));
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "trial_failed", "试跑未收到有效结果，请核对模型配置。");
        } finally { slots.release(); }
    }
}
