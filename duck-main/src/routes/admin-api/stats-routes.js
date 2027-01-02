'use strict';

/**
 * 统计与请求列表端点（契约 §5、提示词 §4.3）。
 * 数字口径见 db/repo/stats.js 顶部注释；scheduler 快照由 services.scheduler 注入。
 */

const { wrap, badRequest, intParam } = require('./helpers');

function schedulerSnapshot(ctx) {
  try {
    const scheduler = ctx.services && ctx.services.scheduler;
    if (scheduler && typeof scheduler.snapshot === 'function') return scheduler.snapshot();
  } catch (error) {
    // 调度器异常不能把统计接口拖垮
  }
  return null;
}

function createStatsRoutes(ctx) {
  const express = require('express');
  const router = express.Router();
  const { repo } = ctx;

  router.get(
    '/stats',
    wrap((req, res) => {
      const windowParam = req.query && typeof req.query.window === 'string' ? req.query.window : undefined;
      try {
        const stats = repo.stats.query({ window: windowParam, snapshot: schedulerSnapshot(ctx) });
        res.json(stats);
      } catch (error) {
        if (error && error.status === 400) return badRequest(res, error.message);
        throw error;
      }
    }),
  );

  router.get(
    '/requests',
    wrap((req, res) => {
      const query = req.query || {};
      const limit = intParam(query.limit, { min: 1, max: 500, fallback: 50 });
      const offset = intParam(query.offset, { min: 0, max: 1000000, fallback: 0 });
      const status = query.status === undefined ? undefined : String(query.status);
      const kind = query.kind === undefined ? undefined : String(query.kind);
      const filters = { status, kind };
      for (const name of ['error_code', 'q', 'model']) {
        if (query[name] !== undefined && String(query[name]).trim() !== '') filters[name] = String(query[name]);
      }
      for (const name of ['proxy_id', 'key_id', 'since', 'until']) {
        if (query[name] === undefined || query[name] === '') continue;
        const numeric = Number(query[name]);
        if (Number.isFinite(numeric)) filters[name] = numeric;
      }
      const page = repo.requestLog.list({ ...filters, limit, offset });
      const summary =
        typeof repo.requestLog.summary === 'function' ? repo.requestLog.summary(filters) : undefined;
      res.json({ ...page, summary });
    }),
  );

  return router;
}

module.exports = { createStatsRoutes, schedulerSnapshot };
