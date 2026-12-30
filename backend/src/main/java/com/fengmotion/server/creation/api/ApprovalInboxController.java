package com.fengmotion.server.creation.api;

import com.fengmotion.server.creation.store.CreationProgressStore;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Cross-project indicator needs identities only. Details stay in session snapshots. */
@RestController
@RequiredArgsConstructor
public class ApprovalInboxController {
    private final CreationProgressStore progress;

    @GetMapping("/api/creation-approvals")
    public List<CreationProgressStore.WaitingTurn> waiting() { return progress.waitingTurns(); }
}
