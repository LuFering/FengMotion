package com.fengmotion.server.creation.service;

import java.nio.file.*;
import java.util.*;
import java.security.MessageDigest;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.service.ProjectSourceLayout;
import org.springframework.http.HttpStatus;

/** Enforces declared writes before candidate promotion. Layout/notes cannot silently rewrite a film. */
public final class StepWriteGuard {
    private StepWriteGuard(){}
    public static Map<String,String> capture(Path root){
        try{
            Set<Path> files=new HashSet<>(ProjectSourceLayout.files(root));
            try(var entries=Files.list(root)){entries.filter(p->Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS)&&p.getFileName().toString().endsWith(".md")
                    &&!Set.of("retrieval-agent-log.md","reference-usage.md","resources-in-use.md","retrieval-log.md").contains(p.getFileName().toString())).forEach(files::add);}
            Map<String,String> hashes=new HashMap<>();for(Path file:files){
                var digest=MessageDigest.getInstance("SHA-256");try(var in=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)){byte[] bytes=new byte[65536];int read;while((read=in.read(bytes))!=-1)digest.update(bytes,0,read);}
                hashes.put(root.relativize(file).toString().replace('\\','/'),HexFormat.of().formatHex(digest.digest()));
            }return Map.copyOf(hashes);
        }catch(Exception failure){throw new ApiException(HttpStatus.CONFLICT,"skill_step_scope_unverifiable","无法核对本步文件范围，未写回工程");}
    }
    public static void verify(Path root,Map<String,String> before,List<String> allowed){
        Map<String,String> after=capture(root);Set<String> files=new TreeSet<>(before.keySet());files.addAll(after.keySet());
        var rejected=files.stream().filter(p->!Objects.equals(before.get(p),after.get(p)))
                .filter(p->!allowed.stream().anyMatch(a->a.equals("*")||a.endsWith("/")&&p.startsWith(a)||p.equals(a))).limit(8).toList();
        if(!rejected.isEmpty())throw new ApiException(HttpStatus.CONFLICT,"skill_step_scope_violation","本步修改了范围之外的文件，原工程未改："+String.join("、",rejected));
    }
}
