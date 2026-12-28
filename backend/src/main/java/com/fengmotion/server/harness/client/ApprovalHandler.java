package com.fengmotion.server.harness.client;

import java.util.List;

@FunctionalInterface
public interface ApprovalHandler {
    record Operation(String kind, String toolName, String detail, List<String> paths, String command,
                     String sessionKey) {}
    record Decision(String decision, String reason) {
        public boolean allowed() { return "allow_once".equals(decision) || "allow_session".equals(decision); }
        public static Decision allow() { return new Decision("allow_once", null); }
        public static Decision deny(String reason) { return new Decision("deny", reason); }
    }
    Decision await(Operation operation);
}
