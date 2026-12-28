package com.fengmotion.server.asset.service;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.fengmotion.server.asset.domain.Asset;
import com.fengmotion.server.asset.store.AssetLibraryReader;
import com.fengmotion.server.asset.store.mapper.ResourceRefMapper.RefRow;

/** 计数、选页、详情与引用共用一次 SQLite 读事务，避免并发导入时页内缺项。 */
@Service
public class AssetLibraryService {
    private final AssetLibraryReader reader;
    private final AssetService assets;
    private final ResourceRefService refs;

    public AssetLibraryService(AssetLibraryReader reader, AssetService assets, ResourceRefService refs) {
        this.reader = reader;
        this.assets = assets;
        this.refs = refs;
    }

    public record Page(AssetLibraryReader.Page info, List<Asset> items, Map<String, List<RefRow>> references) {}

    @Transactional(readOnly = true)
    public Page browse(String scope, String term, String type, String order, int page, int limit) {
        var info = reader.page(scope, term, type, order, page, limit);
        return new Page(info, assets.lookup(info.ids()), refs.forAssets(info.ids()));
    }

    @Transactional(readOnly = true)
    public AssetLibraryReader.Organization organization() {
        return reader.organization();
    }

    public Map<String, List<RefRow>> references(List<Asset> items) {
        return refs.forAssets(items.stream().map(Asset::id).toList());
    }
}
