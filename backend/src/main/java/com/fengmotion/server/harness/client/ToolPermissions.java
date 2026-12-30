package com.fengmotion.server.harness.client;

import com.fasterxml.jackson.databind.JsonNode;
import com.fengmotion.server.common.ProcessOutput;
import com.fengmotion.server.harness.client.ApprovalHandler.Decision;
import com.fengmotion.server.harness.client.ApprovalHandler.Operation;
import com.fengmotion.server.harness.domain.PermissionMode;
import java.nio.file.Path;
import java.util.*;

/** Authorize structured inputs first. Display text is never used as a grant key. */
public final class ToolPermissions {
    public enum Level { READ, EFFECT, WRITE }

    /** Only after the registered schema and project binding have been validated. No ambient session grants. */
    public static Decision registeredTool(ApprovalHandler handler, String name, Level level, String detail,
                                          boolean green, boolean unattended) {
        if (level == Level.READ || green) return Decision.allow();
        if (unattended || handler == null) return Decision.deny("未获得当前工具的授权");
        return handler.await(new Operation(level == Level.EFFECT ? "L1" : "L2", name, detail, List.of(), null, null));
    }

    private final Path root;
    private final PermissionMode mode;
    private final ApprovalHandler handler;

    ToolPermissions(Path root, PermissionMode mode, ApprovalHandler handler) {
        this.root = root.toAbsolutePath().normalize();
        this.mode = mode;
        this.handler = handler;
    }

    Decision codex(String method, JsonNode params, JsonNode item) {
        if (!params.isObject()) return Decision.deny("无法核实操作参数");
        boolean edit = method.contains("fileChange") || method.equals("applyPatchApproval");
        var paths = paths(params);
        boolean deletion = false;
        for (var node : List.of(params, item)) {
            node.path("changes").fieldNames().forEachRemaining(paths::add);
            for (var change : node.path("changes")) {
                addPaths(paths, change);
                addPaths(paths, change.path("kind"));
                deletion |= change.path("kind").path("type").asText().equals("delete") || change.has("delete");
            }
            var changes = node.path("fileChanges");
            changes.fieldNames().forEachRemaining(paths::add);
            for (var change : changes) {
                addPaths(paths, change);
                deletion |= change.path("type").asText().equals("delete") || change.has("delete");
            }
        }
        String grant = params.path("grantRoot").textValue();
        if (grant != null) paths.add(grant);
        boolean local = !paths.isEmpty() && paths.stream().allMatch(path -> WorkspacePermissions.inside(root, path, true));
        boolean safe = edit ? local && !deletion && grant == null
                : !params.hasNonNull("networkApprovalContext") && !params.hasNonNull("additionalPermissions")
                  && WorkspaceCommand.selfCheck(root, params);
        com.fasterxml.jackson.databind.node.ObjectNode args = params.deepCopy();
        args.remove(List.of("itemId", "callId", "approvalId", "startedAtMs", "reason"));
        return decide(edit ? "file_change" : "command", method, args, paths, safe, false,
                params.path("reason").asText(""));
    }

    Decision dynamicTool(String name) {
        if (mode == PermissionMode.FULL_ACCESS) return Decision.allow();
        if (!mode.interactive() || handler == null) return Decision.deny("当前会话不允许此操作");
        // 委派正文不进入进度快照。只对已注册并核验过身份的工具按名称授权。
        return handler.await(new Operation("tool", display(name), "调用本轮注册的工作台工具",
                List.of(), null, "dynamic:" + name));
    }

    Decision claude(String name, JsonNode input) {
        String kind = switch (name) {
            case "Edit", "Write", "MultiEdit" -> "file_change";
            case "Bash", "PowerShell" -> "command";
            default -> "tool";
        };
        boolean read = Set.of("Read", "Grep", "Glob").contains(name);
        boolean safe = "Bash".equals(name) ? WorkspaceCommand.selfCheck(root, input)
                : WorkspacePermissions.claude(root, name, input);
        return decide(kind, name, input, paths(input), safe, read, input.path("description").asText(""));
    }

    Decision acp(JsonNode tool) {
        var input = tool.path("rawInput");
        String name = tool.path("kind").asText("other");
        String kind = switch (name) {
            case "edit", "write", "delete" -> "file_change";
            case "execute" -> "command";
            default -> "tool";
        };
        var paths = paths(input);
        for (var item : tool.path("locations")) addPaths(paths, item);
        for (var item : tool.path("content")) addPaths(paths, item);
        boolean workspace = WorkspacePermissions.acp(root, tool);
        if (mode == PermissionMode.FULL_ACCESS) {
            boolean inside = paths.stream().allMatch(path -> WorkspacePermissions.inside(root, path, !"read".equals(name)));
            return inside && ("command".equals(kind) ? workspace : !"file_change".equals(kind) || workspace)
                    ? Decision.allow() : Decision.deny("操作超出工作区或目标无法核实");
        }
        boolean safe = workspace && !"delete".equals(name)
                && (!"command".equals(kind) || WorkspaceCommand.selfCheck(root, input));
        return decide(kind, name, input, paths, safe, Set.of("read", "search").contains(name), tool.path("title").asText(""));
    }

    private Decision decide(String kind, String name, JsonNode input, Set<String> paths,
                            boolean safe, boolean read, String detail) {
        if (mode == PermissionMode.FULL_ACCESS) return Decision.allow();
        if (mode == PermissionMode.PLAN) return read && safe ? Decision.allow() : Decision.deny("规划模式只允许只读调查");
        if (safe && (mode == PermissionMode.AUTO || mode == PermissionMode.AUTO_ACCEPT_EDITS && "file_change".equals(kind)))
            return Decision.allow();
        if (handler == null) return Decision.deny("当前会话无法审批");
        JsonNode command = input.path("command");
        String cmd = command.isArray() ? command.toString() : command.textValue();
        String cwd = input.path("cwd").asText(input.path("workdir").asText(""));
        if (!cwd.isEmpty()) detail += "\n工作目录 " + cwd;
        // Only ordinary local edits can share a grant across targets. Risky operations match exact inputs.
        String key = kind + ":" + name + ":" + (safe && "file_change".equals(kind) ? "local"
                : List.of(input, paths).toString());
        if (("command".equals(kind) && cmd == null) || ("file_change".equals(kind) && paths.isEmpty())
                || ("tool".equals(kind) && input.isEmpty())) key = null;
        if ("tool".equals(kind) || ("command".equals(kind) && cmd == null)) detail += "\n" + input;
        return handler.await(new Operation(kind, display(name), display(detail.strip()),
                paths.stream().map(this::display).toList(), display(cmd), key));
    }

    String display(String value) { return display(root, value); }

    // Use the same mask on approval details and the parallel tool-call progress trace.
    static String display(Path root, String value) {
        if (value == null) return null;
        String masked = ProcessOutput.redact(value);
        if (root != null) masked = maskPath(masked, root.toAbsolutePath().normalize().toString(), ".");
        String home = System.getProperty("user.home");
        if (home != null && !home.isBlank()) masked = maskPath(masked, home, "~");
        return masked.replaceAll("(?i)(?:[a-z]:)?[/\\\\]+(?:users|home)[/\\\\]+[^/\\\\\\s\\\"']+", "~")
                .replaceAll("(?i)(--(?:token|password|api-key)(?:[=\\s]+|\\\"\\s*,\\s*\\\")[\\\"']?)[^\\s\\\"']+", "$1[REDACTED]")
                .replaceAll("(?i)(\\\"(?:token|password|api[_-]?key|secret)\\\"\\s*:\\s*\\\")[^\\\"]+", "$1[REDACTED]");
    }

    private static String maskPath(String value, String path, String replacement) {
        return value.replace(path.replace("\\", "\\\\"), replacement).replace(path, replacement);
    }

    private static Set<String> paths(JsonNode node) {
        Set<String> paths = new LinkedHashSet<>();
        addPaths(paths, node);
        return paths;
    }
    private static void addPaths(Set<String> paths, JsonNode node) {
        for (String key : List.of("path", "filePath", "file_path", "movePath", "move_path"))
            if (node.path(key).isTextual()) paths.add(node.get(key).textValue());
        for (var path : node.path("paths")) if (path.isTextual()) paths.add(path.textValue());
    }
}
