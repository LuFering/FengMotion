package com.fengmotion.server.harness.client;

import static com.fengmotion.server.harness.client.WorkspacePermissions.inside;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Claude、ACP 共用的命令授权。逐条检查工作目录、参数与重定向，不要求命令照抄指引。
 * 这里只能核对引擎上报的操作，脚本执行期间的系统调用仍由宿主沙箱负责。
 */
final class WorkspaceCommand {
    private static final Set<String> DANGEROUS = Set.of(
            "sudo", "su", "doas", "runas", "pkexec", "chroot", "mount", "umount", "mkfs", "fdisk", "diskpart",
            "shutdown", "reboot", "poweroff", "systemctl", "launchctl", "kill", "killall", "pkill", "taskkill",
            "chown", "chgrp", "dd", "shred", "ln", "mklink", "mkfifo", "mknod", "install",
            "eval", "exec", "source", ".", "command", "builtin", "xargs", "env", "printenv", "set", "export",
            "nohup", "timeout", "watch", "nice", "time", "whoami", "history", "crontab", "at",
            "ssh", "scp", "sftp", "ftp", "wget", "nc", "ncat", "netcat", "socat", "rsync",
            "npx", "bunx", "pip", "pip3", "pipx", "uv", "conda", "apt", "apt-get", "yum", "dnf", "brew",
            "cmd", "powershell", "pwsh", "wsl", "osascript", "docker", "podman");
    private static final Set<String> READERS = Set.of("pwd", "ls", "dir", "du", "stat", "file", "wc", "diff", "cmp",
            "cat", "head", "tail", "cut", "grep", "rg", "find", "tree", "ffprobe", "sha256sum", "md5sum");
    private static final Set<String> RUNTIMES = Set.of("node", "nodejs", "python", "python3", "bash", "sh", "zsh",
            "ruby", "perl", "php", "deno", "bun", "$fengmotion_node", "$fengmotion_skill_python");
    private static final Set<String> INPUT_FLAGS = Set.of("-i", "--source", "--entry", "--input", "--driver-file",
            "--props", "--config", "--project");
    private static final Set<String> UNSAFE_FLAGS = Set.of("-exec", "-execdir", "-ok", "-okdir", "-delete", "--exec",
            "--pre", "--upload-file", "-fprint", "-fprintf", "--files0-from", "--no-preserve-root",
            "--follow", "-follow", "--dereference", "--dereference-recursive");
    private static final String REMOTION = "$FENGMOTION_REMOTION_DIR/";
    private static final String WORKFLOW = "$FENGMOTION_WORKFLOW_DIR/prompt-first/tools/";
    private static final String API = "$FENGMOTION_API_URL/";
    private final Path root;
    private Path cwd;

    private WorkspaceCommand(Path root) {
        this.root = root.toAbsolutePath().normalize();
        this.cwd = this.root;
    }

    /** Automatic approval is narrower than the outer workspace policy. */
    static boolean selfCheck(Path root, JsonNode input) {
        String command = input.path("command").asText("").strip();
        if (command.isEmpty() || command.matches("(?s).*[;&|<>\\x60()\\\\\r\n].*")) return false;
        String name = command.split("\\s+", 2)[0];
        boolean stills = command.matches("(?:node|\\$FENGMOTION_NODE) +\\$FENGMOTION_REMOTION_DIR/render-project\\.mjs +.*")
                && command.contains("--stills");
        // Some readers also expose output or subprocess flags. Keep ambiguous forms interactive.
        if (Set.of("find", "tree", "ffprobe", "diff").contains(name)
                && command.contains("-")) return false;
        if (!stills && (command.contains("$") || !(READERS.contains(name)
                || command.equals("tsc --noEmit")))) return false;
        return permitted(root, input);
    }

    static boolean permitted(Path root, JsonNode input) {
        String command = input.path("command").textValue();
        if (root == null || command == null || command.isBlank() || command.length() > 32768
                || input.path("dangerouslyDisableSandbox").asBoolean()) return false;
        try {
            var policy = new WorkspaceCommand(root);
            if (input.hasNonNull("env") || input.hasNonNull("shell")) return false;
            for (String field : List.of("cwd", "workdir", "working_directory", "workingDirectory")) {
                if (input.hasNonNull(field) && (!policy.cwd.equals(policy.root) || !policy.directory(input.get(field).textValue()))) return false;
            }
            return policy.parse(command);
        } catch (IOException | IllegalArgumentException invalid) {
            return false;
        }
    }

    private boolean directory(String value) {
        if (value == null || !inside(root, cwd.resolve(value).toString(), false)) return false;
        cwd = cwd.resolve(value).normalize();
        return true;
    }

    /** 支持引号、转义、管道、串联和文件重定向。拒绝无法静态确认目标的二次求值。 */
    private boolean parse(String command) throws IOException {
        var words = new ArrayList<String>();
        var word = new StringBuilder();
        char quote = 0;
        char redirect = 0;
        boolean checked = false;
        for (int i = 0; i <= command.length(); i++) {
            char c = i == command.length() ? '\n' : command.charAt(i);
            char next = i + 1 < command.length() ? command.charAt(i + 1) : 0;
            if (c == 0 || c == '\r' || c == 96 || (c == '$' && next == '(')) return false;
            if (c == '\\' && quote != '\'') {
                if (next == 0 || next == '\\' || next == '$') return false;
                if (next != '\n') word.append(next);
                i++;
            } else if (quote != 0) {
                if (c == quote) quote = 0;
                else word.append(c);
            } else if (c == '"' || c == '\'') {
                quote = c;
            } else if ("()".indexOf(c) >= 0) {
                return false;
            } else if (Character.isWhitespace(c) || ";|&<>".indexOf(c) >= 0) {
                if (!word.isEmpty()) {
                    String value = word.toString().replaceAll("\\$\\{([A-Z_]+)\\}", "\\$$1");
                    word.setLength(0);
                    if (redirect != 0) {
                        if (!path(value, redirect == '>', false)) return false;
                        redirect = 0;
                    } else if (!(c == '>' && Set.of("1", "2").contains(value))) words.add(value);
                }
                if (c == '>' || c == '<') {
                    if (redirect != 0 || (c == '<' && next == '<')) return false;
                    if (c == '>' && command.startsWith(">&1", i)) { i += 2; continue; }
                    redirect = c;
                    if (c == next) i++;
                } else if (";|&\n".indexOf(c) >= 0) {
                    if (redirect != 0 || (c == '&' && next != '&')) return false;
                    if (!words.isEmpty()) {
                        if (!operation(words, c == '&')) return false;
                        checked = true;
                        words.clear();
                    }
                    if ((c == '&' || c == '|') && c == next) i++;
                }
            } else word.append(c);
        }
        return checked && quote == 0 && redirect == 0;
    }

    private boolean operation(List<String> words, boolean andThen) throws IOException {
        String executable = words.getFirst();
        if (executable.contains("=") || executable.startsWith("~") || executable.contains("\\")
                || (executable.contains("$") && !Set.of("$FENGMOTION_NODE", "$FENGMOTION_SKILL_PYTHON").contains(executable))) return false;
        if (executable.contains("/") && !path(executable, false, false)) return false;
        String name = Path.of(executable).getFileName().toString().toLowerCase(Locale.ROOT).replaceFirst("\\.exe$", "");
        List<String> args = words.subList(1, words.size());
        if (DANGEROUS.contains(name) || name.startsWith("mkfs.") || name.startsWith("pip3.")) return false;
        if ("cd".equals(name)) return andThen && args.size() == 1 && directory(args.getFirst());
        if ("curl".equals(name)) return localQuery(args);
        if ("chmod".equals(name) && (args.size() < 2 || !Set.of("+x", "u+x").contains(args.getFirst()))) return false;
        if (Set.of("npm", "pnpm", "yarn", "corepack").contains(name)
                && (args.isEmpty() || !Set.of("list", "ls", "run", "test", "--version").contains(args.getFirst()))) return false;
        if ("bun".equals(name) && !args.isEmpty() && Set.of("add", "i", "install", "x").contains(args.getFirst())) return false;
        if ("git".equals(name) && (args.isEmpty() || !Set.of("status", "diff", "log", "show", "ls-files").contains(args.getFirst()))) return false;
        boolean runtime = RUNTIMES.contains(name) || name.matches("python3\\.\\d+");
        boolean remove = Set.of("rm", "rmdir", "unlink").contains(name);
        boolean read = READERS.contains(name);
        int start = 0;
        if (runtime) {
            while (start < args.size() && Set.of("-u", "-B", "-I", "--no-warnings", "--enable-source-maps").contains(args.get(start))) start++;
            if (start >= args.size()) return false;
            String script = args.get(start++);
            if ("--version".equals(script) || "-V".equals(script)) return start == args.size();
            if (script.startsWith("-") || !script(script, args.subList(start, args.size()))) return false;
        }
        for (int i = start; i < args.size(); i++) {
            String arg = args.get(i);
            if (UNSAFE_FLAGS.contains(arg) || arg.startsWith("--pre=") || arg.contains("://")) return false;
            if (Set.of("find", "ls", "cp", "rg", "tree", "du", "stat").contains(name) && arg.matches("-[a-zA-Z]*L[a-zA-Z]*")) return false;
            if ("grep".equals(name) && arg.matches("-[a-zA-Z]*R[a-zA-Z]*")) return false;
            if (arg.startsWith(REMOTION + "kit/") && read && platformPath(arg)) continue;
            String flag = i == 0 ? "" : args.get(i - 1);
            String value = arg;
            // 只有选项的等号分隔键和值。普通文件名中的等号不能截断路径。
            if (arg.startsWith("--") && arg.contains("=")) {
                flag = arg.substring(0, arg.indexOf('='));
                value = arg.substring(flag.length() + 1);
            } else if (arg.startsWith("-") && arg.length() > 2 && arg.charAt(1) != '-') {
                value = arg.substring(2);
            }
            if (value.startsWith("@")) value = value.substring(1);
            if (value.isBlank()) continue;
            if (value.startsWith("file:") || value.startsWith("concat:") || value.startsWith("subfile:")) return false;
            if (("ffmpeg".equals(name) || "ffprobe".equals(name)) && value.contains("=")) {
                for (String field : value.split("[,;:]")) {
                    if (field.contains("=") && !path(field.substring(field.indexOf('=') + 1), false, false)) return false;
                }
            }
            boolean input = read || "cp".equals(name) && i < args.size() - 1 || runtime && INPUT_FLAGS.contains(flag);
            if (value.equals(".") && !remove && !Set.of("mv", "chmod").contains(name)) input = true;
            if (!path(value, !input, remove && !arg.startsWith("-"))) return false;
        }
        return true;
    }

    private boolean script(String script, List<String> args) throws IOException {
        if (script.startsWith(REMOTION) || script.startsWith(WORKFLOW)) {
            if (!platformPath(script)) return false;
            String project = option(args, "--project");
            if (project != null && !cwd.resolve(project).normalize().equals(root)) return false;
            if (script.equals(REMOTION + "render-project.mjs")) {
                return args.contains("--stills") && !args.contains("--out") && cwd.equals(root);
            }
            if (script.equals(REMOTION + "kit/v2/native-adapter.mjs")) {
                String name = option(args, "--name");
                String audio = option(args, "--audio");
                if (name == null || name.contains("/") || name.contains("\\") || name.contains("..")
                        || (audio != null && !inside(root, "public/" + audio, false))) return false;
                for (String file : List.of("source", "NativeScene.tsx", "native-film.json", "adapter.ts")) {
                    if (!inside(root, "src/native/" + name + "/" + file, true)) return false;
                }
                return inside(root, "public/native/" + name, true);
            }
            return true;
        }
        if (!path(script, false, false)) return false;
        Path file = cwd.resolve(script).normalize();
        if (file.equals(root.resolve(WorkspacePermissions.LIBRARY))) return WorkspacePermissions.installedLibrary(root);
        return !file.startsWith(root.resolve(".fengmotion")) || file.startsWith(root.resolve(".fengmotion/skills"));
    }

    private static String option(List<String> args, String key) {
        int pos = args.indexOf(key);
        return pos < 0 || pos + 1 >= args.size() ? null : args.get(pos + 1);
    }

    private static boolean platformPath(String value) {
        if (value.contains("..") || value.contains("\\") || value.indexOf('$', 1) >= 0 || glob(value)) return false;
        if (value.startsWith(WORKFLOW) || value.startsWith(REMOTION + "kit/")) return true;
        return value.startsWith(REMOTION) && !value.substring(REMOTION.length()).contains("/") && value.endsWith(".mjs");
    }

    /** 只允许读本机资料，不开放任意主机、上传、从文件取请求体或跟随重定向。 */
    private boolean localQuery(List<String> args) throws IOException {
        boolean get = false, data = false, url = false;
        for (int i = 0; i < args.size(); i++) {
            String arg = args.get(i);
            if (arg.startsWith(API)) {
                String route = arg.substring(API.length()).split("\\?", 2)[0];
                if (url || arg.indexOf('$', 1) >= 0 || !Set.of("assets", "reference-videos", "fx-techniques", "retrieval/search", "retrieval/source").contains(route)) return false;
                url = true;
            } else if ("--get".equals(arg) || arg.matches("-[sfSGg]+")) {
                get |= arg.equals("--get") || arg.contains("G");
            } else if (Set.of("--silent", "--show-error", "--fail", "--url", "--globoff").contains(arg)) {
                continue;
            } else if (Set.of("--data-urlencode", "--data", "-d", "--data-raw", "--url-query").contains(arg)) {
                if (++i == args.size() || args.get(i).contains("@") || args.get(i).contains("$")) return false;
                data |= !"--url-query".equals(arg);
            } else if ("-o".equals(arg) || "--output".equals(arg)) {
                if (++i == args.size() || !path(args.get(i), true, false)) return false;
            } else if ("-X".equals(arg) || "--request".equals(arg)) {
                if (++i == args.size() || !"GET".equals(args.get(i))) return false;
            } else if (Set.of("--max-time", "--connect-timeout", "-m").contains(arg)) {
                if (++i == args.size() || !args.get(i).matches("[0-9.]+")) return false;
            } else return false;
        }
        return url && (!data || get);
    }

    private boolean path(String value, boolean write, boolean remove) throws IOException {
        if (value.startsWith("$PWD/")) value = value.substring(5);
        if (value.contains("$") || value.startsWith("~") || value.contains("\\")
                || value.contains("{") || value.contains("}") || value.matches("^[a-zA-Z]:/.*")) return false;
        Path file = cwd.resolve(value);
        String leaf = file.getFileName() == null ? "" : file.getFileName().toString();
        Path parent = file.getParent();
        if (parent == null || glob(parent.toString())) return false;
        if (glob(leaf)) {
            if (!inside(root, parent.toString(), false) || (remove && parent.normalize().equals(root))) return false;
            if (Files.isDirectory(parent)) {
                try (var paths = Files.newDirectoryStream(parent, leaf)) {
                    for (Path item : paths) {
                        if (item.getFileName().toString().startsWith("-") || !check(item, write, remove)) return false;
                    }
                }
            }
            return true;
        }
        return check(file, write, remove);
    }

    private boolean check(Path path, boolean write, boolean remove) {
        return remove ? WorkspacePermissions.removable(root, path.toString()) : inside(root, path.toString(), write);
    }

    private static boolean glob(String value) {
        return value.contains("*") || value.contains("?") || value.contains("[");
    }
}
