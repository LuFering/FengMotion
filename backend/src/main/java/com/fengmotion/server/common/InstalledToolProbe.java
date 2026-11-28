package com.fengmotion.server.common;

import java.nio.file.Path;
import org.springframework.stereotype.Component;

/** Controlled environment probes only. Never executes a command supplied by an imported skill. */
@Component
public class InstalledToolProbe {
    public boolean pythonModule(String name,Path directory){
        if(name==null||!name.matches("[A-Za-z_][A-Za-z0-9_]*"))return false;
        Process process=null;
        try{
            process=new ProcessBuilder("python3","-c","import importlib.util,sys;sys.exit(0 if importlib.util.find_spec(sys.argv[1]) else 1)",name)
                    .directory(directory.toFile()).redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            return process.waitFor(4,java.util.concurrent.TimeUnit.SECONDS)&&process.exitValue()==0;
        }catch(java.io.IOException failed){return false;}
        catch(InterruptedException interrupted){Thread.currentThread().interrupt();return false;}
        finally{ProcessOutput.terminate(process);}
    }
}
