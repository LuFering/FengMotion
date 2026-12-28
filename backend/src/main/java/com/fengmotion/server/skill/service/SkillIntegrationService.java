package com.fengmotion.server.skill.service;

import com.fengmotion.server.harness.client.NativeHarnesses.Selection;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.skill.domain.SkillIntegration;
import com.fengmotion.server.skill.domain.SkillIntegration.Check;
import com.fengmotion.server.skill.domain.SkillPackage;
import com.fengmotion.server.skill.store.SkillPackageRepository;

/** Source packages stay immutable. Connection notes and their revisions live outside those packages. */
@Service
public class SkillIntegrationService {
    private static final long MAX_BYTES=262144;
    private final SkillCatalog catalog;
    private final SkillPackageRepository packages;
    private final ObjectMapper json;
    private final Path packageRoot;
    private final Path storeRoot;
    private final Path nodeModules;
    private SkillIntegrationDraftModel draftModel;
    private com.fengmotion.server.common.InstalledToolProbe tools;
    private com.fengmotion.server.common.SkillRuntimeEnvironment runtime;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    public void setRuntime(com.fengmotion.server.common.SkillRuntimeEnvironment runtime){this.runtime=runtime;}
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    public void setTools(com.fengmotion.server.common.InstalledToolProbe tools){this.tools=tools;}
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    public void setDraftModel(SkillIntegrationDraftModel model){draftModel=model;}

    public SkillIntegrationService(SkillCatalog catalog, SkillPackageRepository packages, ObjectMapper json,
            @Value("${fengmotion.skill-packages.root:${fengmotion.data-dir}/skill-packages}") String packageRoot,
            @Value("${fengmotion.data-dir}/skill-integrations") String storeRoot,
            @Value("${fengmotion.remotion.node-modules:}") String nodeModules) {
        this.catalog=catalog;this.packages=packages;this.json=json;
        this.packageRoot=Path.of(packageRoot).toAbsolutePath().normalize();
        this.storeRoot=Path.of(storeRoot).toAbsolutePath().normalize();
        this.nodeModules=nodeModules==null||nodeModules.isBlank()?null:Path.of(nodeModules).toAbsolutePath().normalize();
    }
    public record Save(long expectedRevision, JsonNode spec) { }
    private record Context(SkillCatalog.AvailableSkill skill,SkillPackage pkg,Path root,SkillIntegration.Source source) { }

    public synchronized SkillIntegration read(String skillId) {
        Context context=context(skillId);
        Path file=file(skillId,"current.json");
        if(Files.exists(file,LinkOption.NOFOLLOW_LINKS)) {
            SkillIntegration saved=readFile(file);
            requireSource(context,saved);
            return saved;
        }
        List<Check> notices=new ArrayList<>();
        JsonNode spec=null;
        Path entry=SkillIntegrationValidator.relative(context.skill().skillPath());
        Path declaration=(entry.getParent()==null?Path.of(""):entry.getParent()).resolve("fengmotion.integration.json");
        if(Files.exists(context.root().resolve(declaration),LinkOption.NOFOLLOW_LINKS)) {
            try {spec=SkillIntegrationValidator.validate(readJson(safe(context.root(),declaration.toString())));}
            catch(ApiException failure){notices.add(new Check("declaration","随包接入说明","missing",failure.getMessage()));}
        }
        if(spec==null)spec=seed(context);
        notices.add(new Check("runtime","实际工程","unverified","导入时尚未生成工程；制作后须另外检查预览、出片和修改能力"));
        return new SkillIntegration(skillId,0,"draft",context.source(),spec,List.copyOf(notices),false,null);
    }
    public synchronized SkillIntegration save(String skillId,Save request) {
        if(request==null||request.expectedRevision()<0)throw invalid("缺少正确的接入修订号");
        JsonNode spec=SkillIntegrationValidator.validate(request.spec());
        if(spec.toString().getBytes(StandardCharsets.UTF_8).length>MAX_BYTES)throw invalid("接入说明超过256KiB");
        SkillIntegration current=read(skillId);
        if(current.revision()!=request.expectedRevision())throw conflict();
        var next=new SkillIntegration(skillId,current.revision()+1,"draft",current.source(),spec,
                List.of(new Check("runtime","实际工程","unverified","已保存说明，尚未检查运行条件，也未试运行工程")),false,null);
        write(next);return next;
    }
    /** Only the explicit generate action may propose a new spec. Never replace saved edits. */
    public SkillIntegration generate(String skillId, long expectedRevision) {
        return generate(skillId, expectedRevision, null);
    }
    public SkillIntegration generate(String skillId, long expectedRevision, Selection selection) {
        return generate(skillId, expectedRevision, selection, null);
    }

    public SkillIntegration generate(String skillId, long expectedRevision, Selection selection, String preferences) {
        if (preferences != null && preferences.length() > 4000) throw invalid("解读偏好请控制在4000字以内");
        SkillIntegration current = read(skillId);
        if (current.revision() != expectedRevision) throw conflict();
        Context context = context(skillId);
        if (!context.skill().enabled()) throw invalid("技能已停用，请先启用");
        if (!verifyFiles(context)) throw new ApiException(HttpStatus.CONFLICT, "integration_source_changed", "原始技能文件已变化，请重新导入");
        if (current.revision() > 0) {
            if (current.executionReady()) return requireExecutable(skillId, expectedRevision);
            return check(skillId, expectedRevision);
        }
        Path declaration = Path.of(context.skill().skillPath()).resolveSibling("fengmotion.integration.json");
        SkillIntegration draft;
        if (Files.exists(context.root().resolve(declaration), LinkOption.NOFOLLOW_LINKS)) {
            if (current.checks().stream().anyMatch(c -> c.id().equals("declaration")))
                throw invalid("随包接入说明无效，请在接入说明中核对后保存");
            draft = save(skillId, new Save(expectedRevision, current.spec()));
        } else {
            var guide = guide(context);
            var local = guide.remotion(json);
            draft = local != null ? save(skillId, new Save(expectedRevision, local))
                    : propose(context, expectedRevision, guide, selection, preferences);
        }
        return check(skillId, draft.revision());
    }

    private SkillSourceGuide guide(Context context) {
        try {
            if (Files.size(safe(context.root(),context.skill().skillPath())) > 120000)
                throw invalid("技能原文较长，请先按章节整理接入说明");
            var files = context.pkg().report().files().stream().map(file -> file.path()).collect(java.util.stream.Collectors.toSet());
            return new SkillSourceGuide(context.root(), context.skill().skillPath(), files);
        } catch (IOException failure) { throw io("技能原文读取失败"); }
    }

    public SkillIntegration propose(String skillId,long expectedRevision){
        return propose(skillId, expectedRevision, null, null);
    }
    public SkillIntegration propose(String skillId, long expectedRevision, Selection selection, String feedback) {
        if (feedback != null && feedback.length() > 4000) throw invalid("补充要求请控制在4000字以内");
        Context context=context(skillId);SkillIntegration current=read(skillId);
        if(current.revision()!=expectedRevision)throw conflict();
        if(!verifyFiles(context))throw invalid("原始技能文件已变化，请重新导入");
        if (!context.skill().enabled()) throw invalid("技能已停用");
        String guidance = feedback == null || feedback.isBlank() ? null :
                "上次审阅的草稿：" + current.spec() + "\n本轮创作者确认或追问：" + feedback;
        return propose(context, expectedRevision, guide(context), selection, guidance);
    }

    private SkillIntegration propose(Context context, long expectedRevision, SkillSourceGuide guide, Selection selection, String guidance) {
        String skillId = context.skill().id();
        if(draftModel==null)throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,"integration_model_unavailable","接入说明整理模型未配置");
        StringBuilder text = new StringBuilder(guide.numberedText());
        text.append("\n包文件清单（仅说明存在，不代表可执行）：\n");
        for(var file:context.pkg().report().files())if(text.length()<180000)text.append(file.path()).append('\n');
        if (guidance != null) text.append("\n原文结束。\n").append(guidance);
        String response = draftModel.propose(text.toString(), selection);
        if (response == null || response.isBlank()) throw invalid("模型未返回接入说明，原草稿未变");
        response = response.strip();
        if (response.startsWith("```") && response.endsWith("```")) {
            int line = response.indexOf('\n');
            if (line > 0 && line < response.length() - 3) response = response.substring(line + 1, response.length() - 3).strip();
        }
        try {
            JsonNode spec = SkillIntegrationValidator.validate(json.reader()
                    .with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                            com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
                    .readTree(response));
            for (String field : List.of("steps", "reviewChecks", "questions")) {
                for (var item : spec.path(field)) {
                    if (!guide.containsReference(item.path("sourceRef").asText())
                            || !"passed".equals(referenceCheck(context, item, "").status()))
                        throw invalid("模型给出的出处未在本次读取的原文中找到，原草稿未变");
                }
            }
            if (!verifyFiles(context)) throw invalid("分析期间原始文件有变化，请重新导入");
            return save(skillId, new Save(expectedRevision, spec));
        } catch (IOException invalid) {
            throw invalid("模型没有返回合法接入说明，原草稿未变");
        }
    }
    public synchronized SkillIntegration check(String skillId,long expectedRevision) {
        Context context=context(skillId);SkillIntegration current=read(skillId);
        if(current.revision()!=expectedRevision)throw conflict();
        if(current.revision()==0)throw invalid("请先保存接入说明，再检查");
        JsonNode spec=SkillIntegrationValidator.validate(current.spec());List<Check> checks=new ArrayList<>();
        boolean sourceOK=verifyFiles(context);
        checks.add(new Check("source","原始技能文件",sourceOK?"passed":"missing",sourceOK?"原始包文件与导入记录一致":"原始包文件缺失或已改变，请重新导入"));
        if (spec.path("questions").size() > 0) checks.add(new Check("questions", "分支选择", "missing", "请先确认制作选项"));
        boolean helper="helper".equals(spec.path("purpose").asText());
        boolean known=helper||!"unknown".equals(spec.path("purpose").asText())&&!"unknown".equals(spec.path("execution").asText());
        if(!helper&&"tool".equals(spec.path("execution").asText()))known=false;
        checks.add(new Check("execution","制作方式",known?"passed":"missing",known?"已明确制作方式；不代表作品效果已验证":!helper&&"tool".equals(spec.path("execution").asText())?"目前工具型技能可用于辅助步骤；作为视频主流程需接入网页或Remotion工程输出":"尚未明确用途和制作方式"));
        if("native-page".equals(spec.path("execution").asText())) {
            boolean driver=spec.hasNonNull("driver");checks.add(new Check("driver","页面时间控制",driver?"passed":"missing",driver?"已声明入口和时间单位，页面生成后再试运行":"需要声明页面如何跳到指定时间"));
        }
        boolean steps=!spec.path("steps").isEmpty();
        checks.add(new Check("steps","制作步骤",steps?"passed":"missing",steps?"已保留有来源的制作步骤":"尚无制作步骤"));
        for(var step:spec.path("steps"))checks.add(referenceCheck(context,step,"步骤 "+step.path("title").asText()));
        for(var review:spec.path("reviewChecks"))checks.add(referenceCheck(context,review,"检查 "+review.path("label").asText()));
        checks.add(new Check("review","审阅要求",!helper&&spec.path("reviewChecks").isEmpty()?"missing":"passed",spec.path("reviewChecks").isEmpty()?helper?"辅助资料按主流程要求审阅，不强加出片检查":"请列出技能原有的质量检查，不以出片成功替代审片":"已记录质量检查；实际看过、听过需在项目中单独记录"));
        checks.add(new Check("outputs","交付内容",spec.path("outputs").isEmpty()?"missing":"passed",spec.path("outputs").isEmpty()?"请明确这项技能交出什么":"已声明交付内容"));
        boolean ready=checks.stream().allMatch(c->c.status().equals("passed"));
        int index=0;for(var requirement:spec.path("requirements")){
            var checked=requirement(context,requirement,index++,spec.path("execution").asText());checks.add(checked);
            if(requirement.path("required").asBoolean()&&!requirement.hasNonNull("when")&&!checked.status().equals("passed"))ready=false;
        }
        if(spec.path("requirements").findValuesAsText("when").size()>0)checks.add(new Check("conditional","条件分支","unverified","基础接入检查不替代条件分支验证；选用真人、抠像、参考片或其他分支时必须核对对应条件"));
        checks.add(new Check("runtime","实际工程","unverified","未试运行：导入包不等于已生成页面，不能据此判断成片质量或完整编辑能力"));
        SkillIntegration next=new SkillIntegration(skillId,current.revision()+1,"checked",context.source(),spec,List.copyOf(checks),ready,Instant.now().toString());
        write(next);return next;
    }
    /** Frozen revision for a workflow. Editing the global description never silently changes an existing workflow. */
    public synchronized SkillIntegration revision(String skillId,long revision) {
        if(revision<1)throw invalid("接入修订号必须大于零");
        Context context=context(skillId);SkillIntegration saved=readFile(file(skillId,"revision-"+revision+".json"));requireSource(context,saved);return saved;
    }
    public synchronized SkillIntegration requireExecutable(String skillId,long revision) {
        var value=revision(skillId,revision);Context context=context(skillId);
        if(!"checked".equals(value.status())||!value.executionReady())throw new ApiException(HttpStatus.CONFLICT,"integration_not_ready","技能接入说明尚未通过运行条件检查，请在接入说明中处理缺项");
        if(!verifyFiles(context))throw new ApiException(HttpStatus.CONFLICT,"integration_source_changed","原始技能文件已变化，请重新导入并核对接入说明");
        for(int i=0;i<value.spec().path("requirements").size();i++) {
            Check check=requirement(context,value.spec().path("requirements").get(i),i,value.spec().path("execution").asText());
            var requirement=value.spec().path("requirements").get(i);
            if(requirement.path("required").asBoolean()&&!requirement.hasNonNull("when")&&!check.status().equals("passed"))throw new ApiException(HttpStatus.CONFLICT,"integration_environment_changed",check.message());
        }
        return value;
    }
    public synchronized void install(Path workspace,SkillIntegration description,SkillCatalog.AvailableSkill skill) {
        Path dir=workspace.resolve(".fengmotion/integrations");
        if(Files.isSymbolicLink(workspace.resolve(".fengmotion"))||Files.isSymbolicLink(dir))throw invalid("工作副本接入目录不安全");
        try {
            Files.createDirectories(dir);Path target=dir.resolve(skill.id()+".json");if(Files.isSymbolicLink(target))throw invalid("接入说明路径不安全");
            Files.writeString(target,json.writerWithDefaultPrettyPrinter().writeValueAsString(description));
            if(description.spec().hasNonNull("driver")){Path driver=dir.resolve(skill.id()+".driver.json");if(Files.isSymbolicLink(driver))throw invalid("驱动说明路径不安全");Files.writeString(driver,description.spec().path("driver").toPrettyString());}
            Path resourceRoot=workspace.resolve(".fengmotion/skill-resources");
            if(Files.isSymbolicLink(resourceRoot))throw invalid("配套资源目录不安全");
            for(var item:description.spec().path("requirements"))if(Set.of("resource-file","resource-dir").contains(item.path("kind").asText())){
                List<Path> sources=runtime==null?List.of():runtime.resourceFiles(item.path("name").asText(),"resource-dir".equals(item.path("kind").asText()));
                if(sources.isEmpty()&&item.path("required").asBoolean()&&!item.hasNonNull("when"))throw new ApiException(HttpStatus.CONFLICT,"integration_environment_changed","配套资源已缺失，未能写入工作副本："+item.path("name").asText());
                for(Path source:sources){
                    String relative=runtime.path("resources").relativize(source).toString().replace('\\','/');
                    Path destination=safe(resourceRoot,relative);Files.createDirectories(destination.getParent());
                    Files.copy(source,destination,StandardCopyOption.REPLACE_EXISTING);destination.toFile().setReadOnly();
                }
            }
        }catch(IOException failure){throw io("接入说明未能写入工作副本");}
    }
    private Check referenceCheck(Context context,JsonNode item,String label) {
        String ref=item.path("sourceRef").asText();boolean present=false;
        try {
            Path path=safe(context.root(),SkillIntegrationValidator.reference(ref));present=Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS);
            if(present&&ref.contains("#")) {
                long count=Files.readString(path).lines().count();String[] lines=ref.substring(ref.indexOf('#')+2).split("-L?");
                int start=Integer.parseInt(lines[0]),end=lines.length==1?start:Integer.parseInt(lines[1]);present=start<=end&&end<=count;
            }
        }catch(IOException|RuntimeException ignored){present=false;}
        return new Check("ref-"+item.path("id").asText(),label,present?"passed":"missing",present?"来源文件存在；执行时仍完整阅读原文":"找不到对应来源或行号："+ref);
    }
    private Check requirement(Context context,JsonNode item,int index,String execution) {
        String kind=item.path("kind").asText(),name=item.path("name").asText();boolean required=item.path("required").asBoolean();
        String when=item.path("when").asText("");
        boolean found=false;
        try {
            if(kind.equals("file"))found=Files.isRegularFile(safe(context.root(),name),LinkOption.NOFOLLOW_LINKS);
            if(Set.of("resource-file","resource-dir").contains(kind)&&runtime!=null)found=!runtime.resourceFiles(name,kind.equals("resource-dir")).isEmpty();
            if(kind.equals("command"))found=java.util.Arrays.stream(System.getenv().getOrDefault("PATH","").split(java.io.File.pathSeparator))
                    .filter(s->!s.isBlank()).map(s->Path.of(s).resolve(name)).anyMatch(Files::isExecutable);
            if(kind.equals("node-package")){
                Path modules=runtime!=null&&!"remotion".equals(execution)&&runtime.path("nodeModules")!=null?runtime.path("nodeModules"):nodeModules;
                found=modules!=null&&Files.isRegularFile(modules.resolve(name).resolve("package.json"));
            }
            if(kind.equals("command")&&!found&&runtime!=null&&runtime.path("python")!=null)found=Files.isExecutable(runtime.path("python").getParent().resolve(name));
            if(kind.equals("python-package")&&tools!=null)found=tools.pythonModule(name,storeRoot.getParent());
        }catch(IOException|RuntimeException ignored){found=false;}
        String status=found?"passed":!when.isBlank()||!required?"unverified":kind.equals("service")||kind.equals("python-package")?"unverified":"missing";
        return new Check("requirement-"+index,name,status,(when.isBlank()?"":"使用条件："+when+"。")+(found?"本机已找到；未执行包内脚本":!required?"可选条件尚未核实":"运行条件尚未满足或未核实："+name));
    }
    private Context context(String id) {
        var skill=catalog.find(id).orElseThrow(()->new ApiException(HttpStatus.NOT_FOUND,"not_found","技能不存在"));
        if(skill.builtin())throw invalid("内置技能使用随应用提供的接入方式");
        var pkg=packages.findById(skill.packageId()).orElseThrow(()->new ApiException(HttpStatus.NOT_FOUND,"not_found","技能包不存在"));
        Path root=Path.of(pkg.rootDir()).toAbsolutePath().normalize();
        try {
            if(!root.startsWith(packageRoot)||Files.isSymbolicLink(root)||!root.toRealPath().startsWith(packageRoot.toRealPath()))throw invalid("技能目录不安全");
            Path current=packageRoot;for(Path part:packageRoot.relativize(root)){current=current.resolve(part);if(Files.isSymbolicLink(current))throw invalid("技能目录包含符号链接");}
            safe(root,skill.skillPath());
        }catch(IOException failure){throw io("技能目录不可读");}
        String hash=hash(json.valueToTree(pkg.report().files()).toString().getBytes(StandardCharsets.UTF_8));
        return new Context(skill,pkg,root,new SkillIntegration.Source(pkg.id(),pkg.commitSha(),skill.skillPath(),hash));
    }
    private boolean verifyFiles(Context context) {
        try {for(var entry:context.pkg().report().files()) {Path path=safe(context.root(),entry.path());if(!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)||Files.size(path)!=entry.size()||!hash(Files.readAllBytes(path)).equals(entry.sha256()))return false;}return true;}
        catch(IOException|RuntimeException failed){return false;}
    }
    private JsonNode seed(Context context) {
        ObjectNode spec=json.createObjectNode().put("schemaVersion",1).put("purpose","unknown").put("execution","unknown").put("tracks","unknown");
        spec.putArray("inputs");spec.putArray("requirements");spec.putArray("reviewChecks");spec.putArray("outputs");var steps=spec.putArray("steps");
        try {
            List<String> lines=Files.readAllLines(safe(context.root(),context.skill().skillPath()));
            List<Integer> starts=new ArrayList<>();boolean fenced=false;
            for(int i=0;i<lines.size();i++){if(lines.get(i).stripLeading().startsWith("```"))fenced=!fenced;if(!fenced&&lines.get(i).matches("^##\\s+.+"))starts.add(i);}
            if(starts.isEmpty())starts.add(0);
            for(int j=0;j<starts.size()&&j<80;j++) {
                int start=starts.get(j),end=j+1<starts.size()?starts.get(j+1):lines.size();
                String content=String.join("\n",lines.subList(start,end)).strip();String title=lines.get(start).replaceFirst("^#+\\s*","").strip();
                if(title.isEmpty())title=context.skill().name();
                var step=steps.addObject().put("id","section-"+(j+1)).put("title",title.substring(0,Math.min(title.length(),200)))
                        .put("instruction",content.isEmpty()?"完整阅读技能原文，按原流程执行":content.substring(0,Math.min(content.length(),16000)))
                        .put("sourceRef",context.skill().skillPath()+"#L"+(start+1)+"-L"+Math.max(start+1,end));
                step.putArray("outputs");
            }
        }catch(IOException failure){throw io("无法读取技能原文");}
        return SkillIntegrationValidator.validate(spec);
    }
    private Path file(String skillId,String name) {
        if(!SkillCatalog.validId(skillId))throw invalid("技能标识无效");
        Path dir=storeRoot.resolve(skillId);if(Files.isSymbolicLink(storeRoot)||Files.isSymbolicLink(dir)||Files.isSymbolicLink(dir.resolve(name)))throw invalid("接入存储路径不安全");return dir.resolve(name);
    }
    private SkillIntegration readFile(Path path) {
        try {if(!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)||Files.size(path)>MAX_BYTES*2)throw invalid("接入修订不存在或损坏");
            var saved=json.treeToValue(json.reader().with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS,com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(Files.readString(path)),SkillIntegration.class);
            if(saved==null||saved.revision()<1||saved.source()==null||saved.checks()==null||!Set.of("draft","checked").contains(saved.status()))throw invalid("接入修订损坏");
            SkillIntegrationValidator.validate(saved.spec());return saved;}
        catch(IOException failure){throw io("接入说明读取失败");}
    }
    private JsonNode readJson(Path path) {
        try {if(Files.size(path)>MAX_BYTES)throw invalid("接入说明过大");return json.reader().with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS,com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(Files.readString(path));}
        catch(IOException failure){throw invalid("接入说明JSON无效");}
    }
    private void write(SkillIntegration value) {
        Path current=file(value.skillId(),"current.json"),history=file(value.skillId(),"revision-"+value.revision()+".json"),temporary=null;
        try {
            Files.createDirectories(current.getParent());byte[] bytes=json.writerWithDefaultPrettyPrinter().writeValueAsBytes(value);
            if(Files.exists(history))throw conflict();Files.write(history,bytes,java.nio.file.StandardOpenOption.CREATE_NEW);
            temporary=Files.createTempFile(current.getParent(),".integration-",".tmp");Files.write(temporary,bytes);
            Files.move(temporary,current,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
        }catch(IOException failure){try{Files.deleteIfExists(history);}catch(IOException ignored){}throw io("接入说明保存失败");}
        finally{if(temporary!=null)try{Files.deleteIfExists(temporary);}catch(IOException ignored){}}
    }
    static Path safe(Path root,String relative) {
        Path rel=SkillIntegrationValidator.relative(relative);Path result=root;
        for(Path part:rel){result=result.resolve(part);if(Files.isSymbolicLink(result))throw invalid("来源路径包含符号链接");}
        return result;
    }
    private static void requireSource(Context context,SkillIntegration saved){if(!Objects.equals(context.source(),saved.source())||!context.skill().id().equals(saved.skillId()))throw new ApiException(HttpStatus.CONFLICT,"integration_source_changed","技能版本或原文件清单已变化，不能沿用旧接入说明");}
    private static String hash(byte[] bytes){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));}catch(Exception impossible){throw new IllegalStateException(impossible);}}
    private static ApiException invalid(String message){return new ApiException(HttpStatus.BAD_REQUEST,"integration_invalid",message);}
    private static ApiException conflict(){return new ApiException(HttpStatus.CONFLICT,"integration_revision_conflict","接入说明已更新，请重新读取后核对");}
    private static ApiException io(String message){return new ApiException(HttpStatus.INTERNAL_SERVER_ERROR,"integration_io_failed",message);}
}
