package com.fengmotion.server.creation.service;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

import com.fengmotion.server.creation.store.CreationTaskStore;

/**
 * 「先对齐方向」的多轮上下文：把同一会话里、紧挨着本轮之前的那几轮「只提问」（awaiting_info）
 * 连同最初的需求原话一起拼进本轮指令。
 *
 * <p><strong>为什么不只看上一轮</strong>：原来的续接只拼「上一轮要求 + 上一轮回复 + 本轮补充」。
 * 用户先说「用这首歌做个视频」，Agent 发了提问表单，用户又追问一句，Agent 再答 ——
 * 到第三轮时最初那句需求已经不在指令里了。这里沿任务记录往回走，直到遇到一轮真正改过工程的为止。</p>
 *
 * <p><strong>只取任务记录里的事实</strong>：每轮的用户原话（intent）和 Agent 回复（reply）都已落库，
 * 不依赖前端再传一遍历史。回复可能很长（含提问表单 JSON），每轮截断，总轮数也有上限。</p>
 */
public final class DirectionContext {

    /** 段落标题：指引「先对齐方向」一节据此判断「此前已经问过」。 */
    public static final String HEADING = "本会话此前的方向沟通";
    /** 最多带几轮问答：再多说明方向已经聊散了，留给用户自己收束。 */
    static final int MAX_ROUNDS = 6;
    /** 每轮回复最多保留的字数（提问表单 JSON 通常 600–1200 字）。 */
    static final int MAX_REPLY_CHARS = 2400;
    static final int MAX_INTENT_CHARS = 2000;

    private DirectionContext() { }

    /**
     * 本轮之前、同一会话里连续的只提问轮次（按时间正序）。
     *
     * @param sessionTasks     本会话的全部创作任务（任意顺序；不在本会话的会被忽略）
     * @param sessionId        本会话
     * @param currentRequestId 本轮任务（排除在外）
     * @return 连续的 awaiting_info 轮次；最近一轮不是只提问时为空
     */
    static List<CreationTaskStore.Record> pendingRounds(List<CreationTaskStore.Record> sessionTasks, String sessionId,
                                                        String currentRequestId) {
        if (sessionTasks == null || sessionId == null) return List.of();
        List<CreationTaskStore.Record> sorted = sessionTasks.stream()
                .filter(t -> Objects.equals(sessionId, t.sessionId()))
                .filter(t -> currentRequestId == null || !currentRequestId.equals(t.requestId()))
                .filter(t -> t.createdAt() != null)
                .sorted(java.util.Comparator.comparing(CreationTaskStore.Record::createdAt))
                .toList();
        List<CreationTaskStore.Record> chain = new ArrayList<>();
        for (int i = sorted.size() - 1; i >= 0; i--) {
            var task = sorted.get(i);
            String status = task.status();
            /* 失败 / 取消的轮次不算「问过」，但也不打断链条：用户重发时上下文照样接得上。 */
            if ("failed".equals(status) || "cancelled".equals(status) || "interrupted".equals(status)) continue;
            if (!ProjectCreationService.CreateOutcome.AWAITING_INFO.equals(status)) break;
            chain.add(0, task);
        }
        return chain.size() > MAX_ROUNDS ? chain.subList(chain.size() - MAX_ROUNDS, chain.size()) : chain;
    }

    /**
     * 拼本轮指令。没有待续的问答时原样返回本轮意图。
     *
     * @param rounds 之前连续的只提问轮次（正序）
     * @param intent 用户本轮原话；可能为 null
     * @return 指令
     */
    static String instruction(List<CreationTaskStore.Record> rounds, String intent) {
        return instruction(rounds, intent, -1, 0);
    }

    /**
     * @param uploads 本轮实际带上的附件数（含续带的）；-1 表示调用方不知道（旧调用，不写附件说明）
     * @param carried 其中从上一轮续带过来的个数
     */
    static String instruction(List<CreationTaskStore.Record> rounds, String intent, int uploads, int carried) {
        if (rounds == null || rounds.isEmpty()) return intent;
        StringBuilder out = new StringBuilder();
        out.append("## ").append(HEADING).append("\n\n");
        out.append("下面是这部片在本会话里此前的几轮沟通（最早一条就是用户最初的需求原话）：\n\n");
        if (uploads >= 0) out.append(uploadNote(uploads, carried)).append("\n\n");
        int n = 1;
        for (var round : rounds) {
            out.append("### 第 ").append(n++).append(" 轮\n");
            out.append("用户：").append(clip(round.intent(), MAX_INTENT_CHARS, "（没有文字，只带了附件）")).append("\n");
            out.append("你的回复：").append(clip(round.reply(), MAX_REPLY_CHARS, "（没有回复）")).append("\n\n");
        }
        String now = intent == null || intent.isBlank() ? "按已有要求继续" : intent;
        out.append("## 用户本轮的回答\n\n").append(now).append("\n\n");
        if (answered(now)) {
            out.append("用户已经回答了方向（提交了表单、选了样张或说了「直接做」）：**这一轮必须开始制作，不要再提问**。")
                    .append("没答到的项按你上一轮推荐的方案定，并在 decisions.md 记下选了哪个方向。\n");
        } else {
            out.append("把本轮回答和最初需求合起来理解。方向已经够清楚就开始制作；")
                    .append("只有用户明显换了方向、或答案自相矛盾时才再问一次，不要重复问已经答过的问题。\n");
        }
        return out.toString();
    }

    /**
     * 附件说明按实际情况写（RC1）：原来一律说「附件仍在 resources-in-use.md 里」，附件其实丢了 Agent 也照常出片。
     *
     * @param uploads 本轮工作副本里会有的附件数（含续带）
     * @param carried 其中从此前提问轮续带过来的个数
     */
    static String uploadNote(int uploads, int carried) {
        if (uploads <= 0) {
            return "附件：本轮**没有**任何上传附件（此前几轮也没有带上）。如果用户的需求或回答里提到了他上传的歌 / 图 / 视频，"
                    + "而 resources-in-use.md 里没有，就在回复里如实说「没收到文件，请重新上传」，不要假装用上了，也不要出一部缺素材的片子。";
        }
        if (carried > 0) {
            return "附件：此前提问轮里用户上传的 " + carried + " 个文件已随本轮带上（本轮共 " + uploads
                    + " 个），已放进工程，见 resources-in-use.md，照常使用；用作画面 / 音频的必须真的用进成片。";
        }
        return "附件：本轮带了 " + uploads + " 个上传文件，见 resources-in-use.md；用作画面 / 音频的必须真的用进成片。";
    }

    /** 用户本轮是不是已经给了方向：表单答案、样张选择或「直接做」。 */
    static boolean answered(String text) {
        if (text == null) return false;
        String t = text.strip();
        String lower = t.toLowerCase(java.util.Locale.ROOT);
        return lower.startsWith("[form answers") || lower.startsWith("[sketch")
                || t.startsWith("直接做") || t.contains("按推荐") || t.contains("直接开始");
    }

    private static String clip(String text, int max, String empty) {
        if (text == null || text.isBlank()) return empty;
        String t = text.strip();
        return t.length() <= max ? t : t.substring(0, max) + "…（后略）";
    }
}
