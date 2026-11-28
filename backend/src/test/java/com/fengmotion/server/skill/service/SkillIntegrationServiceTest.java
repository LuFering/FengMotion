package com.fengmotion.server.skill.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.skill.domain.SkillPackage;
import com.fengmotion.server.skill.store.SkillPackageRepository;

class SkillIntegrationServiceTest {
    @TempDir Path temp;
    final ObjectMapper json=new ObjectMapper();
    SkillIntegrationService service;SkillCatalog catalog;SkillPackageRepository packages;
    Path root;String id;
    @BeforeEach void setup() throws Exception {
        root=Files.createDirectories(temp.resolve("packages/new-studio/rev"));Files.createDirectories(root.resolve("skills/design"));
        Files.writeString(root.resolve("skills/design/SKILL.md"),"---\nname: unfamiliar-atelier\n---\n## 先选方向\n展示样图后确认。\n## 制作\n保留原画法。\n## 审阅\n检查画面与声音。\n");
        var report=new SkillInventoryScanner().scan(root);String pkgId="12345678-1234-4123-8123-123456789abc";
        var pkg=new SkillPackage(pkgId,"unknown-owner","new-studio",null,"a".repeat(40),"",root.toString(),report.files().size(),1,report,Instant.now());
        packages=mock(SkillPackageRepository.class);when(packages.findAll()).thenReturn(List.of(pkg));when(packages.findById(pkgId)).thenReturn(Optional.of(pkg));
        catalog=new SkillCatalog(packages,json,temp.resolve("packages").toString());id=catalog.list().getFirst().id();
        service=new SkillIntegrationService(catalog,packages,json,temp.resolve("packages").toString(),temp.resolve("connections").toString(),"");
    }
    ObjectNode spec(String purpose,String execution) throws Exception {
        var node=(ObjectNode)service.read(id).spec();node.put("purpose",purpose).put("execution",execution).put("tracks","none");
        node.putArray("roles").add(purpose.equals("helper")?"style":"workflow");
        node.withArray("reviewChecks").addObject().put("id","review").put("label","按原文审阅").put("sourceRef","skills/design/SKILL.md#L8-L9");
        node.withArray("outputs").addObject().put("kind",purpose.equals("helper")?"report":"video").put("label","实际产物");return node;
    }
    @Test void unknownImportNeedsNoExistingMovieAndOriginalFilesRemainUntouched() throws Exception {
        String original=Files.readString(root.resolve("skills/design/SKILL.md"));var draft=service.read(id);
        assertEquals(0,draft.revision());assertEquals("draft",draft.status());assertFalse(draft.executionReady());assertEquals(3,draft.spec().path("steps").size());
        assertFalse(Files.exists(temp.resolve("connections")));
        var saved=service.save(id,new SkillIntegrationService.Save(0,spec("video","remotion")));
        var checked=service.check(id,saved.revision());assertTrue(checked.executionReady());assertTrue(checked.checks().stream().anyMatch(c->c.id().equals("runtime")&&c.status().equals("unverified")));
        assertEquals(original,Files.readString(root.resolve("skills/design/SKILL.md")));
    }
    @Test void frozenRevisionSurvivesLaterDraftAndLostResponseCannotOverwrite() throws Exception {
        var saved=service.save(id,new SkillIntegrationService.Save(0,spec("helper","tool")));var checked=service.check(id,saved.revision());
        assertTrue(checked.executionReady());
        assertEquals("integration_revision_conflict",assertThrows(ApiException.class,()->service.save(id,new SkillIntegrationService.Save(1,checked.spec()))).getCode());
        service.save(id,new SkillIntegrationService.Save(checked.revision(),checked.spec()));
        assertTrue(service.revision(id,checked.revision()).executionReady());assertFalse(service.read(id).executionReady());
    }
    @Test void arbitraryPageNamesAndMissingRequirementsDoNotNeedRepositoryRules() throws Exception {
        var spec=spec("video","native-page");spec.set("driver",json.readTree("{\"schemaVersion\":1,\"seek\":{\"path\":\"nebula.drawAt\",\"timeUnit\":\"seconds\"},\"ready\":{\"path\":\"nebula.start\",\"kind\":\"function\"}}"));
        spec.withArray("requirements").addObject().put("kind","command").put("name","missing-unfamiliar-binary-987").put("required",true);
        var result=service.check(id,service.save(id,new SkillIntegrationService.Save(0,spec)).revision());
        assertFalse(result.executionReady());assertTrue(result.checks().stream().anyMatch(c->c.status().equals("missing")));
        assertThrows(ApiException.class,()->service.requireExecutable(id,result.revision()));
    }
    @Test void changedPackageAndUnsafePathsAreRejected() throws Exception {
        var result=service.check(id,service.save(id,new SkillIntegrationService.Save(0,spec("video","remotion"))).revision());
        Files.writeString(root.resolve("skills/design/SKILL.md"),"changed");
        assertEquals("integration_source_changed",assertThrows(ApiException.class,()->service.requireExecutable(id,result.revision())).getCode());
        var value=(ObjectNode)result.spec().deepCopy();((ObjectNode)value.path("steps").get(0)).put("sourceRef","../../outside.md");
        assertThrows(ApiException.class,()->SkillIntegrationValidator.validate(value));
    }
    @Test void modelDraftNeverChecksOrRunsAndInvalidSourceKeepsPreviousRevision() throws Exception {
        var proposed=spec("helper","tool");service.setDraftModel(text->{assertTrue(text.contains("L4:"));return proposed.toString();});
        var draft=service.propose(id,0);assertEquals("draft",draft.status());assertFalse(draft.executionReady());
        ((ObjectNode)proposed.path("steps").get(0)).put("sourceRef","missing.md");
        service.setDraftModel(text->proposed.toString());assertThrows(ApiException.class,()->service.propose(id,draft.revision()));assertEquals(draft.revision(),service.read(id).revision());
    }
    @Test void toolMayBeAuxiliaryButNotPretendToBeAConnectedVideoRenderer() throws Exception {
        var result=service.check(id,service.save(id,new SkillIntegrationService.Save(0,spec("video","tool"))).revision());
        assertFalse(result.executionReady());
        var helper=spec("helper","unknown");helper.putArray("reviewChecks");
        result=service.check(id,service.save(id,new SkillIntegrationService.Save(result.revision(),helper)).revision());
        assertTrue(result.executionReady());
    }
}
