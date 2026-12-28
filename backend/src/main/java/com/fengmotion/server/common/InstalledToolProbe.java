package com.fengmotion.server.common;

import java.nio.file.Path;
import org.springframework.stereotype.Component;

/** Controlled environment probes only. Never executes a command supplied by an imported skill. */
@Component
public class InstalledToolProbe {
    private SkillRuntimeEnvironment runtime;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    public void setRuntime(SkillRuntimeEnvironment runtime){this.runtime=runtime;}
    public boolean pythonModule(String name,Path directory){
        if(name==null||!name.matches("[A-Za-z_][A-Za-z0-9_]*"))return false;
        Process process=null;
        try{
            Path python=runtime==null?null:runtime.path("python");
            process=new ProcessBuilder(python==null?"python3":python.toString(),"-c","import importlib.util,sys;sys.exit(0 if importlib.util.find_spec(sys.argv[1]) else 1)",name)
                    .directory(directory.toFile()).redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            return process.waitFor(4,java.util.concurrent.TimeUnit.SECONDS)&&process.exitValue()==0;
        }catch(java.io.IOException failed){return false;}
        catch(InterruptedException interrupted){Thread.currentThread().interrupt();return false;}
        finally{ProcessOutput.terminate(process);}
    }
}
