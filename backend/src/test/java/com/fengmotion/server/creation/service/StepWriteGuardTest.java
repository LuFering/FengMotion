package com.fengmotion.server.creation.service;
import static org.junit.jupiter.api.Assertions.*;
import java.nio.file.*;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import com.fengmotion.server.common.ApiException;
class StepWriteGuardTest {
 @TempDir Path root;
 @Test void planningCannotChangeFilmOrAudioButCanWriteItsDeclaredPlan()throws Exception{
  Files.createDirectories(root.resolve("src"));Files.createDirectories(root.resolve("public"));
  Files.writeString(root.resolve("src/film.ts"),"45 seconds");Files.writeString(root.resolve("public/music.wav"),"original");
  var before=StepWriteGuard.capture(root);Files.writeString(root.resolve("plan.json"),"new brief");
  StepWriteGuard.verify(root,before,List.of("plan.json"));
  Files.writeString(root.resolve("src/film.ts"),"30 seconds");
  assertEquals("skill_step_scope_violation",assertThrows(ApiException.class,()->StepWriteGuard.verify(root,before,List.of("plan.json"))).getCode());
  StepWriteGuard.verify(root,before,List.of("*"));
 }
 @Test void deletionsAndPrefixLookalikesAreChecked()throws Exception{
  Files.createDirectories(root.resolve("public/audio"));Files.writeString(root.resolve("public/audio/a.wav"),"a");
  var before=StepWriteGuard.capture(root);Files.delete(root.resolve("public/audio/a.wav"));
  assertThrows(ApiException.class,()->StepWriteGuard.verify(root,before,List.of("public/audio-other/")));
  StepWriteGuard.verify(root,before,List.of("public/audio/"));
 }
 @Test void rootMarkdownNotesAreNeverOutOfScope()throws Exception{
  Files.createDirectories(root.resolve("styles"));
  var before=StepWriteGuard.capture(root);
  Files.writeString(root.resolve("decisions.md"),"选定纸艺立体书");Files.writeString(root.resolve("styles/diorama.html"),"x");
  StepWriteGuard.verify(root,before,List.of("song.md","style.md","styles/","public/samples/"));
  Files.createDirectories(root.resolve("src"));Files.writeString(root.resolve("src/x.md"),"nested md still checked");
  assertThrows(ApiException.class,()->StepWriteGuard.verify(root,before,List.of("styles/")));
 }
}
