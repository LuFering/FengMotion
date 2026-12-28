package com.fengmotion.server.common;
import static org.junit.jupiter.api.Assertions.*;
import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.util.ReflectionTestUtils;
import com.fasterxml.jackson.databind.ObjectMapper;
class SkillRuntimeEnvironmentTest {
 @TempDir Path root;
 @Test void declaredHostToolsAndResourcesAreSharedWithChecksAndAgent()throws Exception{
  Path bin=Files.createDirectories(root.resolve("python/bin")),modules=Files.createDirectories(root.resolve("node/node_modules")),resources=Files.createDirectories(root.resolve("resources/fonts"));
  Path python=Files.writeString(bin.resolve("python3"),"#!/bin/sh\nexit 0\n");python.toFile().setExecutable(true);Path font=Files.writeString(resources.resolve("type.ttf"),"font");
  Path config=root.resolve("runtime.json");Files.writeString(config,new ObjectMapper().writeValueAsString(Map.of("python",python.toString(),"nodeModules",modules.toString(),"resources",resources.getParent().toString())));
  var runtime=new SkillRuntimeEnvironment();ReflectionTestUtils.setField(runtime,"config",config.toString());Map<String,String> env=new HashMap<>(Map.of("PATH","/bin"));runtime.applyTo(env);
  assertEquals(python.toString(),env.get("FENGMOTION_SKILL_PYTHON"));assertTrue(env.get("PATH").startsWith(bin.toString()));assertTrue(env.get("NODE_PATH").startsWith(modules.toString()));assertEquals(font,runtime.resource("fonts/type.ttf"));
  assertNull(runtime.resource("../runtime.json"));Files.createSymbolicLink(resources.resolve("outside.ttf"),config);assertNull(runtime.resource("fonts/outside.ttf"));
 }
}
