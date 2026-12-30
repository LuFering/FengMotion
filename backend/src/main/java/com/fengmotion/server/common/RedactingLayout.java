package com.fengmotion.server.common;

import ch.qos.logback.classic.PatternLayout;
import ch.qos.logback.classic.spi.ILoggingEvent;
import java.util.regex.Pattern;

/** 桌面直接接收控制台输出，在格式化异常栈之后统一过滤。 */
public final class RedactingLayout extends PatternLayout {
    private static final Pattern USER = Pattern.compile("(?<![\\w-])"
            + Pattern.quote(System.getProperty("user.name")) + "(?![\\w-])");
    private static final Pattern ABSOLUTE = Pattern.compile(
            "(?i)(?:[a-z]:[\\\\/]|/(?:private|tmp|var|opt|usr|etc|mnt|volumes|srv|workspace|data|applications)/)[^\\s\"'<>]+");

    @Override public String doLayout(ILoggingEvent event) {
        String message = ProcessOutput.redact(super.doLayout(event));
        return USER.matcher(ABSOLUTE.matcher(message).replaceAll("~")).replaceAll("~");
    }
}
