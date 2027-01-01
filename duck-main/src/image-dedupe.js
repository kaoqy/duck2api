'use strict';

/**
 * 旧版画廊重复图清理。
 *
 * 旧版 collectSse 会把上游的 partial 预览图和 final 最终图都保存下来，导致画廊里
 * 每次图片生成都出现成对（偶发 n>1 时成四张）的重复项。新版本已经只保存最终图；
 * 这里是给升级前的历史数据用的一次性、手动确认清理。
 *
 * 判定依据：同一 prompt + model + key 下，相邻图片的 created_at 差距不超过
 * gapMs（默认 250ms）。旧版在同一轮生成里几乎同时写入 partial 和 final，
 * 成对出现，保留每组中较晚的那张（final），删除较早的那张（partial）。
 * 簇大小为偶数才会处理；奇数簇直接跳过，避免误删没有配对的图片。
 *
 * 只在“首次启动带清理能力的新版本”之前生成的图片上生效，避免误删升级后
 * 正常生成的多图结果。cutoff 时间持久化在 setting 表。
 */

const CUTOFF_KEY = '_internal.legacyImageCutoffAt';
const KEPT_KEY = '_internal.legacyImageDedupeKept';
const DEFAULT_GAP_MS = 250;

function validTimestamp(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

/** 读取或记录“历史数据截止时间”：只清理这个时刻之前写入的旧图。 */
function ensureLegacyImageCutoff(repo, now = Date.now()) {
  try {
    const existing = repo && repo.settings && repo.settings.get(CUTOFF_KEY);
    const value = existing ? validTimestamp(existing.value) : null;
    if (value) return value;
    const stamp = validTimestamp(now) || Date.now();
    if (repo && repo.settings) repo.settings.set(CUTOFF_KEY, stamp);
    return stamp;
  } catch (error) {
    return validTimestamp(now) || Date.now();
  }
}

function legacyImageCutoff(repo) {
  try {
    const existing = repo && repo.settings && repo.settings.get(CUTOFF_KEY);
    return existing ? validTimestamp(existing.value) : null;
  } catch (error) {
    return null;
  }
}

function normalizeIds(ids) {
  const out = [];
  const seen = new Set();
  for (const raw of ids || []) {
    const id = Number(raw);
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** 已经作为 final 保留下来的图片 id：重复点击清理时不再参与配对。 */
function legacyKeptIds(repo) {
  try {
    const existing = repo && repo.settings && repo.settings.get(KEPT_KEY);
    const value = existing ? existing.value : null;
    return new Set(normalizeIds(Array.isArray(value) ? value : []));
  } catch (error) {
    return new Set();
  }
}

function recordLegacyKeptIds(repo, ids) {
  const merged = normalizeIds([...legacyKeptIds(repo), ...(ids || [])]);
  try {
    if (repo && repo.settings) repo.settings.set(KEPT_KEY, merged);
  } catch (error) {
    // 记录失败只影响幂等性，不影响本次清理结果
  }
  return merged;
}

/**
 * @param {Array<object>} rows  image_asset 原始行
 * @param {{gapMs?: number, cutoffAt?: number, skipIds?: Set<number>|Array<number>}} [options]
 * @returns {{scanned:number,candidates:number,groups:number,skippedGroups:number,removeRows:Array<object>,keepRows:Array<object>,cutoffAt:number|null}}
 */
function planLegacyImageDedupe(rows, options = {}) {
  const gapMs = Number.isFinite(Number(options.gapMs)) && Number(options.gapMs) >= 0
    ? Number(options.gapMs)
    : DEFAULT_GAP_MS;
  const cutoffAt = validTimestamp(options.cutoffAt);
  const skipIds = options.skipIds instanceof Set
    ? options.skipIds
    : new Set(normalizeIds(options.skipIds));
  const allRows = Array.isArray(rows) ? rows : [];
  const removeRows = [];
  const keepRows = [];
  const buckets = new Map();
  let candidates = 0;
  let groups = 0;
  let skippedGroups = 0;

  for (const row of allRows) {
    if (!row || row.id === null || row.id === undefined || !row.file) continue;
    if (skipIds.has(Number(row.id))) continue;
    const created = validTimestamp(row.created_at);
    if (!created) continue;
    if (cutoffAt && created >= cutoffAt) continue;
    const prompt = typeof row.prompt === 'string' ? row.prompt.trim() : '';
    if (!prompt || prompt === '未知') continue;
    candidates += 1;
    const key = JSON.stringify([prompt, row.model || '', row.key_id == null ? '' : String(row.key_id)]);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ row, created });
  }

  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => a.created - b.created || Number(a.row.id) - Number(b.row.id));
    let cluster = [];
    const flush = () => {
      if (cluster.length >= 2) {
        if (cluster.length % 2 === 0) {
          groups += 1;
          cluster.forEach((item, index) => {
            if (index % 2 === 0) removeRows.push(item.row);
            else keepRows.push(item.row);
          });
        } else {
          skippedGroups += 1;
        }
      }
      cluster = [];
    };
    for (const item of bucket) {
      if (cluster.length && item.created - cluster[cluster.length - 1].created > gapMs) flush();
      cluster.push(item);
    }
    flush();
  }

  return {
    scanned: allRows.length,
    candidates,
    groups,
    skippedGroups,
    removeRows,
    keepRows,
    cutoffAt: cutoffAt || null,
  };
}

module.exports = {
  CUTOFF_KEY,
  KEPT_KEY,
  DEFAULT_GAP_MS,
  ensureLegacyImageCutoff,
  legacyImageCutoff,
  legacyKeptIds,
  recordLegacyKeptIds,
  planLegacyImageDedupe,
};
