package com.fengmotion.server.common;
import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
class InstalledToolProbeTest {
 @TempDir Path root;
 @Test void probesInstalledModuleWithoutExecutingImportedPackageCommands(){
  var probe=new InstalledToolProbe();assertTrue(probe.pythonModule("json",root));assertFalse(probe.pythonModule("missing_module_987_fm",root));assertFalse(probe.pythonModule("os; touch injected",root));
 }
}
