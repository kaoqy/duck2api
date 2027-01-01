'use strict';

/**
 * 代理订阅管理接口（/admin/api/proxy-subscriptions）。
 *
 *   GET    /                    列表（含每个订阅当前节点数、是否正在同步）
 *   POST   /                    新建（enabled 时立即同步一次）
 *   PATCH  /:id                 修改（URL / 间隔 / 启停；URL 变化时立即同步）
 *   DELETE /:id                 删除订阅及其节点
 *   POST   /:id/sync            立即同步
 *   POST   /sync-all            同步全部已启用订阅
 */

const { sendError, badRequest, notFound, wrap, bodyOf, idParam, toBoolOrNull } = require('./helpers');

const NAME_MAX = 64;
const URL_MAX = 2048;
const UA_MAX = 256;

function validateSubscription(body, { partial = false } = {}) {
  const out = {};
  const has = (key) => body[key] !== undefined;

  if (!partial || has('name')) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) return { ok: false, error: '订阅名称不能为空' };
    if (name.length > NAME_MAX) return { ok: false, error: `订阅名称最长 ${NAME_MAX} 个字符` };
    out.name = name;
  }
  if (!partial || has('url')) {
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    if (!url) return { ok: false, error: '订阅 URL 不能为空' };
    if (url.length > URL_MAX) return { ok: false, error: `订阅 URL 最长 ${URL_MAX} 个字符` };
    let parsed;
    try {
      parsed = new URL(url);
    } catch (error) {
      return { ok: false, error: '订阅 URL 格式无效' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: '订阅 URL 只支持 http/https' };
    }
    out.url = parsed.href;
  }
  if (has('interval_sec')) {
    const interval = Number(body.interval_sec);
    if (!Number.isInteger(interval) || interval < 60 || interval > 7 * 24 * 3600) {
      return { ok: false, error: '自动更新间隔需为 60 秒到 7 天之间的整数（秒）' };
    }
    out.interval_sec = interval;
  }
  if (has('enabled')) {
    const enabled = toBoolOrNull(body.enabled);
    if (enabled === null) return { ok: false, error: 'enabled 需为布尔值' };
    out.enabled = enabled;
  }
  if (has('user_agent')) {
    if (body.user_agent !== null && typeof body.user_agent !== 'string') {
      return { ok: false, error: 'user_agent 需为字符串' };
    }
    const ua = typeof body.user_agent === 'string' ? body.user_agent.trim() : '';
    if (ua.length > UA_MAX) return { ok: false, error: `user_agent 最长 ${UA_MAX} 个字符` };
    out.user_agent = ua || null;
  }
  return { ok: true, value: out };
}

function createProxySubscriptionsRoutes(ctx) {
  const express = require('express');
  const router = express.Router();
  const { repo, services } = ctx;

  function service() {
    return services && services.subscriptions ? services.subscriptions : null;
  }

  function notifyChange() {
    try {
      const proxy = services && services.proxy;
      if (proxy && typeof proxy.applyConfig === 'function') proxy.applyConfig();
    } catch (error) {
      // 热生效失败不影响 DB 结果
    }
  }

  function listWithCounts() {
    const subscriptions = repo.subscriptions.list();
    const syncing = service() && typeof service().status === 'function' ? service().status().syncing || [] : [];
    return subscriptions.map((item) => ({
      ...item,
      proxy_count: repo.proxies.listBySubscription(item.id).length,
      syncing: syncing.includes(item.id),
    }));
  }

  router.get(
    '/proxy-subscriptions',
    wrap((req, res) => {
      res.json({ items: listWithCounts() });
    }),
  );

  router.post(
    '/proxy-subscriptions',
    wrap(async (req, res) => {
      const checked = validateSubscription(bodyOf(req), { partial: false });
      if (!checked.ok) return badRequest(res, checked.error);
      const item = repo.subscriptions.create(checked.value);
      notifyChange();
      const runner = service();
      if (runner && item.enabled) {
        const sync = await runner.sync(item.id);
        return res.status(201).json({ item: repo.subscriptions.getPublic(item.id), sync });
      }
      return res.status(201).json({ item });
    }),
  );

  router.patch(
    '/proxy-subscriptions/:id',
    wrap(async (req, res) => {
      const id = idParam(req.params.id);
      if (!id) return badRequest(res, 'id 不合法');
      if (!repo.subscriptions.get(id)) return notFound(res, '订阅不存在');
      const body = bodyOf(req);
      const checked = validateSubscription(body, { partial: true });
      if (!checked.ok) return badRequest(res, checked.error);
      const item = repo.subscriptions.update(id, checked.value);
      notifyChange();
      const runner = service();
      if (runner && item.enabled && (checked.value.url !== undefined || checked.value.enabled === true)) {
        const sync = await runner.sync(id);
        return res.json({ item: repo.subscriptions.getPublic(id), sync });
      }
      return res.json({ item });
    }),
  );

  router.delete(
    '/proxy-subscriptions/:id',
    wrap((req, res) => {
      const id = idParam(req.params.id);
      if (!id) return badRequest(res, 'id 不合法');
      if (!repo.subscriptions.get(id)) return notFound(res, '订阅不存在');
      repo.proxies.removeBySubscription(id);
      repo.subscriptions.remove(id);
      notifyChange();
      return res.json({ ok: true });
    }),
  );

  router.post(
    '/proxy-subscriptions/:id/sync',
    wrap(async (req, res) => {
      const id = idParam(req.params.id);
      if (!id) return badRequest(res, 'id 不合法');
      if (!repo.subscriptions.get(id)) return notFound(res, '订阅不存在');
      const runner = service();
      if (!runner) return sendError(res, 503, 'ERR_NOT_READY', '订阅同步服务未就绪');
      const result = await runner.sync(id);
      return res.json({ ...result, item: repo.subscriptions.getPublic(id) });
    }),
  );

  router.post(
    '/proxy-subscriptions/sync-all',
    wrap(async (req, res) => {
      const runner = service();
      if (!runner) return sendError(res, 503, 'ERR_NOT_READY', '订阅同步服务未就绪');
      const results = await runner.syncAll();
      return res.json({ results, items: listWithCounts() });
    }),
  );

  return router;
}

module.exports = { createProxySubscriptionsRoutes, validateSubscription };
