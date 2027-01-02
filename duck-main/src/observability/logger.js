'use strict';

/**
 * 结构化日志 + 内存环形缓冲。
 *
 * - 进程日志：默认人读格式；LOG_FORMAT=json 时输出单行 JSON（适合 docker json-file）。
 * - 环形缓冲：最近 LOG_BUFFER_SIZE(默认 1000) 条保存在内存里，供后台日志页读取，
 *   不做磁盘写入，不会阻塞事件循环。
 * - 级别：debug < info < warn < error，由 config.log.level 控制（运行时可改）。
 */

const config = require('../config');

const LEVEL_WEIGHT = { debug: 10, info: 20, warn: 30, error: 40 };
const configuredBufferSize = Number(process.env.LOG_BUFFER_SIZE || 1000);
const BUFFER_SIZE = Number.isFinite(configuredBufferSize)
  ? Math.max(100, Math.ceil(configuredBufferSize))
  : 1000;

const buffer = [];
let bufferHead = 0;
let bufferCount = 0;
let seq = 0;
const MAX_FIELD_LEN = 600;

function currentSettings() {
  try {
    // get() 返回当前快照；一次读取保留热更新，又避免两个点路径拆分。
    return config.get().log || {};
  } catch (error) {
    return null;
  }
}

function safeFields(fields) {
  if (!fields || typeof fields !== 'object') return undefined;
  const output = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (typeof value === 'string') {
      output[key] = value.length > MAX_FIELD_LEN ? `${value.slice(0, MAX_FIELD_LEN)}...` : value;
      continue;
    }
    if (value instanceof Error) {
      output[key] = value.message;
      continue;
    }
    if (value === null || typeof value === 'number' || typeof value === 'boolean') {
      output[key] = value;
      continue;
    }
    try {
      const text = JSON.stringify(value);
      output[key] = text && text.length > MAX_FIELD_LEN ? `${text.slice(0, MAX_FIELD_LEN)}...` : JSON.parse(text);
    } catch (error) {
      output[key] = String(value);
    }
  }
  return Object.keys(output).length ? output : undefined;
}

function emit(level, message, fields) {
  const weight = LEVEL_WEIGHT[level] || LEVEL_WEIGHT.info;
  const settings = currentSettings();
  const threshold = LEVEL_WEIGHT[settings && settings.level] || LEVEL_WEIGHT.info;
  const cleanFields = safeFields(fields);
  const ts = Date.now();
  const msg = String(message);

  // 环形缓冲不按级别过滤（后台日志页自己过滤），但要限长
  seq += 1;
  buffer[(bufferHead + bufferCount) % BUFFER_SIZE] = { id: seq, ts, level, msg, fields: cleanFields };
  if (bufferCount < BUFFER_SIZE) bufferCount += 1;
  else bufferHead = (bufferHead + 1) % BUFFER_SIZE;

  if (weight < threshold) return;

  const json = settings
    ? settings.format === 'json'
    : String(process.env.LOG_FORMAT || '').toLowerCase() === 'json';
  if (json) {
    const line = JSON.stringify({ ts, level, msg, ...(cleanFields || {}) });
    // eslint-disable-next-line no-console
    console.log(line);
    return;
  }
  const suffix = cleanFields
    ? ` ${Object.entries(cleanFields)
        .map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
        .join(' ')}`
    : '';
  const out = `[${new Date(ts).toISOString()}] ${level.toUpperCase()} ${msg}${suffix}`;
  if (level === 'error' || level === 'warn') {
    // eslint-disable-next-line no-console
    console.error(out);
  } else {
    // eslint-disable-next-line no-console
    console.log(out);
  }
}

const logger = {
  debug(message, fields) {
    emit('debug', message, fields);
  },
  info(message, fields) {
    emit('info', message, fields);
  },
  warn(message, fields) {
    emit('warn', message, fields);
  },
  error(message, fields) {
    emit('error', message, fields);
  },
  /** 读取最近的日志（后台 /admin/api/logs 用）。since 为 epoch ms。 */
  query({ level, limit = 200, since } = {}) {
    const threshold = LEVEL_WEIGHT[level] || 0;
    const max = Math.trunc(Math.min(2000, Math.max(1, Number(limit) || 200)));
    const items = [];
    // 从尾部找最近的匹配项，避免先复制/过滤整个缓冲；返回顺序仍是旧到新。
    for (let index = bufferCount - 1; index >= 0 && items.length < max; index -= 1) {
      const item = buffer[(bufferHead + index) % BUFFER_SIZE];
      if (level && threshold && (LEVEL_WEIGHT[item.level] || 0) < threshold) continue;
      if (since && !(item.ts >= since)) continue;
      items.push(item);
    }
    return items.reverse();
  },
  bufferSize() {
    return bufferCount;
  },
};

module.exports = logger;
module.exports.logger = logger;
